/* Passphrase-sealed private journal (WebCrypto, browser-only).
 *
 * Threat model: the reporter may use a shared or employer-managed device, so
 * anyone who can read this browser's storage must not be able to read the
 * journal. The previous design stored the AES key in localStorage next to the
 * ciphertext, which protected nothing against that reader. Here:
 *
 *  - A random RSA-OAEP-3072 key pair is created once. Its private key is
 *    wrapped with AES-256-GCM under a key derived from the reporter's
 *    passphrase (PBKDF2-SHA-256, 600 000 iterations, random 16-byte salt).
 *    The passphrase and the derived key are never stored.
 *  - Every entry is sealed with a fresh AES-256-GCM key, which is wrapped with
 *    the vault *public* key. Any page can therefore deposit into the journal
 *    (e.g. "keep a copy of my report") without the passphrase, but only the
 *    passphrase holder can read anything, including entry titles.
 *  - The unlocked private key is a non-extractable CryptoKey held in memory
 *    only; locking or navigating away drops it.
 *
 * Forgetting the passphrase makes the journal unrecoverable by design.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

export const VAULT_META_KEY = 'wpc:journal:vault';
export const VAULT_ENTRIES_KEY = 'wpc:journal';
const LEGACY_KEY = 'wpc:vault:key:journal';
export const PBKDF2_ITERATIONS = 600_000;
export const MIN_PASSPHRASE_LENGTH = 10;
const FORMAT = 'v2';

export interface VaultMeta {
  version: 2;
  salt: string;
  iterations: number;
  publicKey: string; // spki, base64
  wrappedPrivateKey: string; // iv.ciphertext of pkcs8, base64
  created_at: string;
}

export interface SealedEntry {
  id: string;
  sealed: string; // v2.<wrappedKey>.<iv>.<ciphertext>
  created_at: string;
  updated_at?: string;
  source?: 'journal' | 'report';
}

export interface EntryContent {
  title: string;
  body: string;
}

export interface UnlockedVault {
  privateKey: CryptoKey;
  publicKey: CryptoKey;
}

/* Storage is injectable so the module can be tested outside a browser. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function store(custom?: KeyValueStore): KeyValueStore {
  return custom ?? globalThis.localStorage;
}

function b64(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i++) binary += String.fromCharCode(view[i]);
  return btoa(binary);
}

function unb64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' } as const;

async function passphraseKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function wrapPrivate(pkcs8: ArrayBuffer, passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<string> {
  const key = await passphraseKey(passphrase, salt, iterations);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pkcs8);
  return `${b64(iv)}.${b64(ct)}`;
}

export function readMeta(custom?: KeyValueStore): VaultMeta | null {
  try {
    const raw = store(custom).getItem(VAULT_META_KEY);
    const meta = raw ? (JSON.parse(raw) as VaultMeta) : null;
    return meta && meta.version === 2 ? meta : null;
  } catch {
    return null;
  }
}

export function vaultExists(custom?: KeyValueStore): boolean {
  return readMeta(custom) !== null;
}

export function readEntries(custom?: KeyValueStore): SealedEntry[] {
  try {
    return JSON.parse(store(custom).getItem(VAULT_ENTRIES_KEY) ?? '[]') as SealedEntry[];
  } catch {
    return [];
  }
}

function writeEntries(entries: SealedEntry[], custom?: KeyValueStore): void {
  store(custom).setItem(VAULT_ENTRIES_KEY, JSON.stringify(entries));
}

export async function createVault(passphrase: string, custom?: KeyValueStore, iterations = PBKDF2_ITERATIONS): Promise<UnlockedVault> {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) throw new Error(`Use at least ${MIN_PASSPHRASE_LENGTH} characters.`);
  if (vaultExists(custom)) throw new Error('A journal already exists on this device.');
  const pair = await crypto.subtle.generateKey(
    { ...RSA, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ['encrypt', 'decrypt'],
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  const meta: VaultMeta = {
    version: 2,
    salt: b64(salt),
    iterations,
    publicKey: b64(await crypto.subtle.exportKey('spki', pair.publicKey)),
    wrappedPrivateKey: await wrapPrivate(pkcs8, passphrase, salt, iterations),
    created_at: new Date().toISOString(),
  };
  store(custom).setItem(VAULT_META_KEY, JSON.stringify(meta));
  return unlockVault(passphrase, custom);
}

export async function unlockVault(passphrase: string, custom?: KeyValueStore): Promise<UnlockedVault> {
  const meta = readMeta(custom);
  if (!meta) throw new Error('No journal exists on this device.');
  const key = await passphraseKey(passphrase, unb64(meta.salt), meta.iterations);
  const [iv, ct] = meta.wrappedPrivateKey.split('.');
  let pkcs8: ArrayBuffer;
  try {
    pkcs8 = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
  } catch {
    throw new Error('That passphrase did not unlock the journal.');
  }
  const privateKey = await crypto.subtle.importKey('pkcs8', pkcs8, RSA, false, ['decrypt']);
  const publicKey = await importPublic(meta);
  await migrateLegacy(publicKey, custom);
  return { privateKey, publicKey };
}

export async function changePassphrase(current: string, next: string, custom?: KeyValueStore): Promise<void> {
  if (next.length < MIN_PASSPHRASE_LENGTH) throw new Error(`Use at least ${MIN_PASSPHRASE_LENGTH} characters.`);
  const meta = readMeta(custom);
  if (!meta) throw new Error('No journal exists on this device.');
  const key = await passphraseKey(current, unb64(meta.salt), meta.iterations);
  const [iv, ct] = meta.wrappedPrivateKey.split('.');
  let pkcs8: ArrayBuffer;
  try {
    pkcs8 = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
  } catch {
    throw new Error('The current passphrase is not correct.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const updated: VaultMeta = { ...meta, salt: b64(salt), wrappedPrivateKey: await wrapPrivate(pkcs8, next, salt, meta.iterations) };
  store(custom).setItem(VAULT_META_KEY, JSON.stringify(updated));
}

async function importPublic(meta: VaultMeta): Promise<CryptoKey> {
  return crypto.subtle.importKey('spki', unb64(meta.publicKey), RSA, false, ['encrypt']);
}

export async function seal(publicKey: CryptoKey, content: EntryContent): Promise<string> {
  const dataKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, dataKey, enc.encode(JSON.stringify(content)));
  const wrapped = await crypto.subtle.encrypt(RSA, publicKey, await crypto.subtle.exportKey('raw', dataKey));
  return [FORMAT, b64(wrapped), b64(iv), b64(ct)].join('.');
}

export async function open(vault: UnlockedVault, sealed: string): Promise<EntryContent> {
  const [format, wrapped, iv, ct] = sealed.split('.');
  if (format !== FORMAT || !wrapped || !iv || !ct) throw new Error('Unsupported entry format');
  const raw = await crypto.subtle.decrypt(RSA, vault.privateKey, unb64(wrapped));
  const dataKey = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, dataKey, unb64(ct));
  return JSON.parse(dec.decode(plain)) as EntryContent;
}

/** Deposit an entry without unlocking. Returns false when no journal exists yet. */
export async function deposit(content: EntryContent, source: SealedEntry['source'] = 'journal', custom?: KeyValueStore): Promise<boolean> {
  const meta = readMeta(custom);
  if (!meta) return false;
  const sealed = await seal(await importPublic(meta), content);
  const entries = readEntries(custom);
  entries.push({ id: crypto.randomUUID(), sealed, created_at: new Date().toISOString(), source });
  writeEntries(entries, custom);
  return true;
}

export async function saveEntry(vault: UnlockedVault, content: EntryContent, id?: string, custom?: KeyValueStore): Promise<SealedEntry> {
  const sealed = await seal(vault.publicKey, content);
  const entries = readEntries(custom);
  const now = new Date().toISOString();
  const existing = id ? entries.find((entry) => entry.id === id) : undefined;
  if (existing) {
    existing.sealed = sealed;
    existing.updated_at = now;
    writeEntries(entries, custom);
    return existing;
  }
  const entry: SealedEntry = { id: crypto.randomUUID(), sealed, created_at: now, source: 'journal' };
  entries.push(entry);
  writeEntries(entries, custom);
  return entry;
}

export function deleteEntry(id: string, custom?: KeyValueStore): void {
  writeEntries(readEntries(custom).filter((entry) => entry.id !== id), custom);
}

/** Erase the journal and its keys from this device. Irreversible. */
export function destroyVault(custom?: KeyValueStore): void {
  const s = store(custom);
  s.removeItem(VAULT_ENTRIES_KEY);
  s.removeItem(VAULT_META_KEY);
  s.removeItem(LEGACY_KEY);
}

/* Entries written before v2 were AES-GCM "iv.ct" under a key kept in
 * localStorage (the shared vault key, or a per-entry key). Re-seal them under
 * the vault public key and delete the plaintext keys. */
interface LegacyEntry { id: string; sealed: string; created_at: string; updated_at?: string; title?: string; key?: string }

async function migrateLegacy(publicKey: CryptoKey, custom?: KeyValueStore): Promise<void> {
  const s = store(custom);
  const entries = readEntries(custom) as (SealedEntry & LegacyEntry)[];
  const legacy = entries.filter((entry) => !entry.sealed.startsWith(`${FORMAT}.`));
  if (!legacy.length) {
    s.removeItem(LEGACY_KEY);
    return;
  }
  const shared = s.getItem(LEGACY_KEY);
  const migrated: SealedEntry[] = [];
  for (const entry of entries) {
    if (entry.sealed.startsWith(`${FORMAT}.`)) {
      migrated.push(entry);
      continue;
    }
    const rawKey = entry.key ?? shared;
    if (!rawKey) continue; // unreadable without its key; drop rather than keep a dead entry
    try {
      const key = await crypto.subtle.importKey('raw', unb64(rawKey), 'AES-GCM', false, ['decrypt']);
      const [iv, ct] = entry.sealed.split('.');
      const body = dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct)));
      migrated.push({
        id: entry.id,
        sealed: await seal(publicKey, { title: entry.title ?? 'Saved report copy', body }),
        created_at: entry.created_at,
        updated_at: entry.updated_at,
        source: entry.key ? 'report' : 'journal',
      });
    } catch {
      /* corrupt legacy entry: skip */
    }
  }
  writeEntries(migrated, custom);
  s.removeItem(LEGACY_KEY);
}

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, EmptyState, Field, Input, Modal, PageHeader, Panel, Pagination, Textarea } from '@safelytold/ui/components';
import {
  MIN_PASSPHRASE_LENGTH, changePassphrase, createVault, deleteEntry, destroyVault, open, readEntries,
  saveEntry, unlockVault, vaultExists, type EntryContent, type SealedEntry, type UnlockedVault,
} from '@safelytold/ui/journal-vault';
import { useI18n, useToast } from '@safelytold/ui/context';
import { formatDate, usePagination } from '@safelytold/ui/hooks';
import { inWorkplaceContext } from '../../lib/reporter';

const IDLE_LOCK_MS = 5 * 60 * 1000;

interface OpenedEntry extends SealedEntry {
  content: EntryContent | null;
}

export default function JournalPage() {
  const { t } = useI18n();
  const { push } = useToast();
  const [ready, setReady] = useState(false);
  const [workplace, setWorkplace] = useState(false);
  const [exists, setExists] = useState(false);
  const [vault, setVault] = useState<UnlockedVault | null>(null);
  const [entries, setEntries] = useState<OpenedEntry[]>([]);
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [working, setWorking] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [viewing, setViewing] = useState<OpenedEntry | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [nextPassphrase, setNextPassphrase] = useState('');
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { setExists(vaultExists()); setWorkplace(inWorkplaceContext()); setReady(true); }, []);

  const lock = useCallback(() => {
    setVault(null); setEntries([]); setViewing(null); setTitle(''); setBody(''); setEditing(null); setPassphrase('');
  }, []);

  const decryptAll = useCallback(async (unlocked: UnlockedVault) => {
    const sealed = readEntries().sort((a, b) => b.created_at.localeCompare(a.created_at));
    setEntries(await Promise.all(sealed.map(async (entry) => {
      try { return { ...entry, content: await open(unlocked, entry.sealed) }; }
      catch { return { ...entry, content: null }; }
    })));
  }, []);

  // Auto-lock after inactivity so an unattended screen does not stay open.
  useEffect(() => {
    if (!vault) return;
    const reset = () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(() => { lock(); push(t('cr_auto_locked'), 'info'); }, IDLE_LOCK_MS);
    };
    reset();
    const events = ['pointerdown', 'keydown', 'scroll'] as const;
    events.forEach((name) => window.addEventListener(name, reset, { passive: true }));
    const hidden = () => { if (document.visibilityState === 'hidden') lock(); };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
      events.forEach((name) => window.removeEventListener(name, reset));
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [vault, lock, push, t]);

  async function setup() {
    if (passphrase.length < MIN_PASSPHRASE_LENGTH) { push(t('cr_pass_too_short', { count: MIN_PASSPHRASE_LENGTH }), 'warn'); return; }
    if (passphrase !== confirm) { push(t('cr_pass_mismatch'), 'warn'); return; }
    setWorking(true);
    try {
      const unlocked = await createVault(passphrase);
      setExists(true); setVault(unlocked); setPassphrase(''); setConfirm('');
      await decryptAll(unlocked);
      push(t('cr_vault_created'), 'ok');
    } catch (error) { push(error instanceof Error ? error.message : t('cr_toast_save_failed'), 'danger'); }
    finally { setWorking(false); }
  }

  async function unlock() {
    setWorking(true);
    try {
      const unlocked = await unlockVault(passphrase);
      setVault(unlocked); setPassphrase('');
      await decryptAll(unlocked);
    } catch { push(t('cr_unlock_failed'), 'danger'); }
    finally { setWorking(false); }
  }

  async function save() {
    if (!vault) return;
    if (!title.trim() || !body.trim()) { push(t('cr_toast_add_notes'), 'warn'); return; }
    setWorking(true);
    try {
      await saveEntry(vault, { title: title.trim(), body }, editing ?? undefined);
      push(editing ? t('cr_toast_entry_updated') : t('cr_toast_entry_saved'), 'ok');
      setTitle(''); setBody(''); setEditing(null);
      await decryptAll(vault);
    } catch (error) { push(error instanceof Error ? error.message : t('cr_toast_save_failed'), 'danger'); }
    finally { setWorking(false); }
  }

  function remove(id: string) {
    if (!window.confirm(t('cr_delete_confirm'))) return;
    deleteEntry(id);
    setEntries((current) => current.filter((entry) => entry.id !== id));
    setViewing(null);
    push(t('cr_toast_entry_removed'), 'info');
  }

  async function rotate() {
    setWorking(true);
    try {
      await changePassphrase(passphrase, nextPassphrase);
      setPassphrase(''); setNextPassphrase(''); setSettingsOpen(false);
      push(t('cr_pass_changed'), 'ok');
    } catch (error) { push(error instanceof Error ? error.message : t('cr_unlock_failed'), 'danger'); }
    finally { setWorking(false); }
  }

  function erase() {
    if (!window.confirm(t('cr_erase_confirm'))) return;
    destroyVault(); lock(); setExists(false); setSettingsOpen(false);
    push(t('cr_erased'), 'info');
  }

  // Lock, then replace this history entry so Back does not return here.
  const quickExit = () => { lock(); window.location.replace('https://weather.com/'); };

  const { pageItems, ...pagination } = usePagination<OpenedEntry>(entries);

  const header = (
    <PageHeader
      eyebrow={t('cr_eyebrow')}
      title={t('cr_title')}
      subtitle={t('cr_subtitle_v2')}
      actions={(
        <div className="row" style={{ gap: 8 }}>
          {vault && <Button variant="secondary" size="sm" onClick={lock}>{t('cr_lock')}</Button>}
          {vault && <Button variant="ghost" size="sm" onClick={() => setSettingsOpen(true)}>{t('cr_settings')}</Button>}
          <Button variant="danger" size="sm" onClick={quickExit}>{t('cr_quick_exit')}</Button>
        </div>
      )}
    />
  );

  if (!ready) return <main className="shell">{header}</main>;

  if (!vault) {
    return (
      <main className="shell">
        {header}
        <div className="split">
          <Panel title={exists ? t('cr_unlock_title') : t('cr_setup_title')} subtitle={exists ? t('cr_unlock_subtitle') : t('cr_setup_subtitle')}>
            <form className="stack" onSubmit={(event) => { event.preventDefault(); void (exists ? unlock() : setup()); }}>
              <Field label={t('cr_passphrase')} required hint={exists ? undefined : t('cr_pass_hint', { count: MIN_PASSPHRASE_LENGTH })}>
                <Input type="password" autoComplete={exists ? 'current-password' : 'new-password'} value={passphrase} onChange={(event) => setPassphrase(event.target.value)} autoFocus />
              </Field>
              {!exists && (
                <Field label={t('cr_passphrase_confirm')} required>
                  <Input type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} />
                </Field>
              )}
              {!exists && <Alert tone="warn" title={t('cr_no_recovery_title')}>{t('cr_no_recovery_body')}</Alert>}
              <div><Button type="submit" loading={working} disabled={!passphrase}>{exists ? t('cr_unlock') : t('cr_create')}</Button></div>
            </form>
          </Panel>
          <div className="stack">
            {workplace && <Alert tone="warn" title={t('cr_alert_company_device')}><p>{t('cr_alert_company_device_body')}</p></Alert>}
            <Panel title={t('cr_safety_tips')}>
              <ul className="tip-list">
                <li>{t('cr_tip_1')}</li>
                <li>{t('cr_tip_2')}</li>
                <li>{t('cr_tip_3')}</li>
                <li>{t('cr_tip_4')}</li>
              </ul>
            </Panel>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="shell">
      {header}
      <div className="split">
        <Panel title={editing ? t('cr_edit_entry') : t('cr_new_entry')} subtitle={t('cr_sealed_note')}>
          <Field label={t('cr_field_title')} required>
            <Input value={title} onChange={(event) => setTitle(event.target.value)} autoComplete="off" />
          </Field>
          <Field label={t('cr_field_notes')} required>
            <Textarea rows={12} value={body} onChange={(event) => setBody(event.target.value)} placeholder={t('cr_notes_placeholder')} />
          </Field>
          <div className="row">
            <Button onClick={() => void save()} loading={working}>{editing ? t('cr_save_changes') : t('cr_save_encrypted')}</Button>
            {(title || body || editing) && <Button variant="ghost" onClick={() => { setTitle(''); setBody(''); setEditing(null); }}>{t('cr_clear')}</Button>}
          </div>
        </Panel>

        <div className="stack">
          {entries.length === 0 ? (
            <EmptyState title={t('cr_empty_title')} description={t('cr_empty_description')} />
          ) : (
            <>
              {pageItems.map((entry) => (
                <Panel key={entry.id} title={entry.content?.title ?? t('cr_unreadable')}>
                  <p className="muted" style={{ margin: 0 }}>
                    {t('cr_created', { date: formatDate(entry.created_at) })}
                    {entry.updated_at ? t('cr_updated', { date: formatDate(entry.updated_at) }) : ''}
                    {entry.source === 'report' && <> {' '}<Badge tone="info">{t('cr_from_report')}</Badge></>}
                  </p>
                  {entry.content && (
                    <div className="row" style={{ marginTop: 10 }}>
                      <Button variant="secondary" size="sm" onClick={() => setViewing(entry)}>{t('cr_view')}</Button>
                      <Button variant="ghost" size="sm" onClick={() => { setTitle(entry.content!.title); setBody(entry.content!.body); setEditing(entry.id); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>{t('cr_edit')}</Button>
                    </div>
                  )}
                </Panel>
              ))}
              <Pagination {...pagination} />
            </>
          )}
        </div>
      </div>

      <Modal
        open={viewing !== null}
        onClose={() => setViewing(null)}
        title={viewing?.content?.title ?? t('cr_entry')}
        footer={(
          <div className="row">
            <Button variant="secondary" size="sm" onClick={() => viewing && remove(viewing.id)}>{t('cr_delete_entry')}</Button>
            <Button variant="ghost" size="sm" onClick={() => setViewing(null)}>{t('cr_close')}</Button>
          </div>
        )}
      >
        <p style={{ whiteSpace: 'pre-wrap' }}>{viewing?.content?.body}</p>
      </Modal>

      <Modal open={settingsOpen} onClose={() => setSettingsOpen(false)} title={t('cr_settings')}>
        <div className="stack">
          <Field label={t('cr_passphrase_current')}><Input type="password" autoComplete="current-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} /></Field>
          <Field label={t('cr_passphrase_new')} hint={t('cr_pass_hint', { count: MIN_PASSPHRASE_LENGTH })}><Input type="password" autoComplete="new-password" value={nextPassphrase} onChange={(event) => setNextPassphrase(event.target.value)} /></Field>
          <div><Button onClick={() => void rotate()} loading={working} disabled={!passphrase || nextPassphrase.length < MIN_PASSPHRASE_LENGTH}>{t('cr_change_pass')}</Button></div>
          <Alert tone="danger" title={t('cr_erase_title')}>
            <p>{t('cr_erase_body')}</p>
            <Button variant="danger" size="sm" onClick={erase}>{t('cr_erase')}</Button>
          </Alert>
        </div>
      </Modal>
    </main>
  );
}

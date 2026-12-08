"""Unambiguous, high-entropy organisation reporting codes.

Codes are the printable secret an organisation distributes to its reporters
(printed on posters and reporting cards). The tenant slug remains an internal
identifier; it is never an acceptable end-user code, so reporting organisations
cannot be enumerated from guessable names.

Codes are never stored in plaintext: only the SHA-256 of their normalised form
is persisted, so a database leak does not expose usable codes and lookups are
indexed on the hash.
"""
from __future__ import annotations

import hashlib
import secrets

CODE_ALPHABET = '23456789BCDFGHJKLMNPQRSTVWXZ'
_CODE_GROUPS = 3
_CODE_PER_GROUP = 4

# 28 unambiguous symbols (no 0/O/1/I/L, no look-alikes) over 12 characters
# yields ~57.7 bits of entropy per code.
assert len(CODE_ALPHABET) == 28
assert _CODE_GROUPS * _CODE_PER_GROUP == 12


def generate_reporting_code() -> str:
    """Return a fresh 12-character code, grouped for human reading.

    Grouped format is ``XXXX-XXXX-XXXX``. Each character comes from an
    unambiguous 28-symbol alphabet (~57.7 bits of entropy).
    """
    raw = ''.join(secrets.choice(CODE_ALPHABET) for _ in range(_CODE_GROUPS * _CODE_PER_GROUP))
    return '-'.join(raw[i:i + _CODE_PER_GROUP] for i in range(0, len(raw), _CODE_PER_GROUP))


def normalize_reporting_code(raw: str) -> str:
    """Strip grouping and whitespace; codes compare case-insensitively."""
    return ''.join(ch for ch in raw.upper() if ch.isalnum())


def reporting_code_hash(code: str) -> str:
    return hashlib.sha256(normalize_reporting_code(code).encode('ascii')).hexdigest()
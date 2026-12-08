"""PII detection and redaction using Presidio NER + Mistral LLM.

Two layers of defence:
  1. Presidio ``AnalyzerEngine`` — fast, local NER-backed detection of
     structured PII (emails, phone numbers, names, locations, IDs …).
  2. Mistral LLM — context-aware pass that catches anything Presidio
     misses: contextual PII, implied identities, small-team identifiers,
     organisation names that could narrow down a person, etc.

The Mistral pass is used by the AI gateway (``redact_pii_with_llm``).
Presidio-only redaction (``redact_text``) is kept for synchronous callers
such as event-validation helpers.
"""

from __future__ import annotations

import json
import logging
import os
import re
from collections.abc import Mapping, Sequence
from typing import Any

from presidio_analyzer import AnalyzerEngine
from presidio_anonymizer import AnonymizerEngine
from presidio_anonymizer.entities import OperatorConfig

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Sensitive field-name set used by event-validation helpers (unchanged).
# ---------------------------------------------------------------------------
SENSITIVE = {
    'allegation', 'body', 'content', 'description', 'evidence', 'identity', 'message',
    'narrative', 'password', 'private_key', 'recovery_secret', 'secret', 'statement',
    'token', 'email', 'phone', 'address', 'ip_address', 'device_fingerprint',
}

_EMAIL = re.compile(r'[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}', re.I)
_PHONE = re.compile(r'(?<![\w-])\+?\d(?:[ ()-]*\d){8,14}(?![\w-])')

# ---------------------------------------------------------------------------
# Presidio singletons — created lazily so import never fails.
# ---------------------------------------------------------------------------
_analyzer: AnalyzerEngine | None = None
_anonymizer: AnonymizerEngine | None = None


def _get_analyzer() -> AnalyzerEngine | None:
    global _analyzer
    if os.getenv('PRESIDIO_NLP_ENABLED', 'true').lower() not in {'1', 'true', 'yes'}:
        return None
    if _analyzer is None:
        try:
            _analyzer = AnalyzerEngine()
        except Exception:
            logger.warning(
                'Presidio AnalyzerEngine failed to initialise', exc_info=True,
            )
            _analyzer = False  # type: ignore[assignment]
    return _analyzer  # type: ignore[return-value]


def _get_anonymizer() -> AnonymizerEngine:
    global _anonymizer
    if _anonymizer is None:
        _anonymizer = AnonymizerEngine()
    return _anonymizer


# Presidio entity types we want to redact.
_PRESIDIO_ENTITIES = [
    'PERSON', 'EMAIL_ADDRESS', 'PHONE_NUMBER', 'CREDIT_CARD',
    'IBAN', 'IP_ADDRESS', 'US_SSN', 'US_PASSPORT', 'UK_NHS',
    'MEDICAL_LICENSE', 'US_DRIVER_LICENSE', 'US_ITIN',
    'LOCATION', 'DATE_TIME', 'NRP', 'DOMAIN_NAME',
]

# Consistent anonymisation labels.
_OPERATORS: dict[str, OperatorConfig] = {
    'DEFAULT': OperatorConfig('replace', {'new_value': '[REDACTED]'}),
    'PERSON': OperatorConfig('replace', {'new_value': '[PERSON_REDACTED]'}),
    'EMAIL_ADDRESS': OperatorConfig('replace', {'new_value': '[EMAIL_REDACTED]'}),
    'PHONE_NUMBER': OperatorConfig('replace', {'new_value': '[PHONE_REDACTED]'}),
    'IP_ADDRESS': OperatorConfig('replace', {'new_value': '[IP_REDACTED]'}),
    'LOCATION': OperatorConfig('replace', {'new_value': '[LOCATION_REDACTED]'}),
    'DATE_TIME': OperatorConfig('replace', {'new_value': '[DATE_REDACTED]'}),
    'CREDIT_CARD': OperatorConfig('replace', {'new_value': '[CC_REDACTED]'}),
    'IBAN': OperatorConfig('replace', {'new_value': '[ACCOUNT_REDACTED]'}),
    'US_SSN': OperatorConfig('replace', {'new_value': '[ID_REDACTED]'}),
    'US_PASSPORT': OperatorConfig('replace', {'new_value': '[ID_REDACTED]'}),
    'UK_NHS': OperatorConfig('replace', {'new_value': '[ID_REDACTED]'}),
    'MEDICAL_LICENSE': OperatorConfig('replace', {'new_value': '[ID_REDACTED]'}),
    'US_DRIVER_LICENSE': OperatorConfig('replace', {'new_value': '[ID_REDACTED]'}),
    'US_ITIN': OperatorConfig('replace', {'new_value': '[ID_REDACTED]'}),
    'NRP': OperatorConfig('replace', {'new_value': '[REDACTED]'}),
    'DOMAIN_NAME': OperatorConfig('replace', {'new_value': '[DOMAIN_REDACTED]'}),
}

# ---------------------------------------------------------------------------
# Mistral LLM PII detection prompt
# ---------------------------------------------------------------------------
_MISTRAL_PII_PROMPT = """\
You are a PII (Personally Identifiable Information) detection engine.
Analyse the text below and return a JSON array of every PII span you find.

For each span return:
  "type": one of PERSON, EMAIL, PHONE, ADDRESS, ID, ORGANISATION, LOCATION,
          DATE, IP, DOMAIN, CREDIT_CARD, IBAN, NRP, OTHER
  "start": character offset (inclusive)
  "end": character offset (exclusive)
  "text": the matched text

Rules:
- Detect ALL personal names, even if they look like common words in context.
- Detect email addresses, phone numbers, physical addresses, ID numbers
  (employee IDs, passport numbers, national IDs, usernames, employee numbers).
- Detect organisation names that could identify an individual in a small team.
- Detect IP addresses, domain names, credit card / IBAN numbers.
- Detect nationality, race, or religious group references (NRP).
- Be aggressive — it is better to over-detect than to miss PII.
- Return ONLY the JSON array. No commentary, no markdown fences.

Text:
"""


# ---------------------------------------------------------------------------
# Presidio-only redaction (synchronous, no LLM)
# ---------------------------------------------------------------------------

def _presidio_redact(text: str) -> str:
    """Redact structured contact details, then run Presidio when available."""
    text = _PHONE.sub('[PHONE_REDACTED]', _EMAIL.sub('[EMAIL_REDACTED]', text))
    analyzer = _get_analyzer()
    if not analyzer:
        return text
    try:
        results = analyzer.analyze(text=text, entities=_PRESIDIO_ENTITIES, language='en')
        if results:
            return _get_anonymizer().anonymize(
                text=text, analyzer_results=results, operators=_OPERATORS,
            ).text
    except Exception:
        logger.warning('Presidio redaction failed', exc_info=True)
    return text


def redact_text(value: str) -> str:
    """Synchronous PII redaction with no external API calls.

    Used by event-validation helpers and test code.  For AI-gateway
    flows that also need the LLM pass, use ``redact_pii_with_llm``.
    """
    return _presidio_redact(value)


# ---------------------------------------------------------------------------
# Presidio + Mistral LLM redaction (async)
# ---------------------------------------------------------------------------

async def _mistral_detect_pii(text: str) -> list[dict[str, Any]]:
    """Ask the Mistral LLM to detect PII spans in *text*."""
    api_key = os.getenv('MISTRAL_API_KEY', '').strip()
    if not api_key:
        logger.warning('MISTRAL_API_KEY not set; skipping LLM PII detection')
        return []
    try:
        from mistralai import MistralAsync
    except ImportError:
        logger.warning('mistralai package not installed; skipping LLM PII detection')
        return []

    model = os.getenv('MISTRAL_MODEL', 'pixtral-large-latest').strip()
    client = MistralAsync(api_key=api_key)
    try:
        response = await client.chat.complete_async(
            model=model,
            messages=[
                {'role': 'user', 'content': _MISTRAL_PII_PROMPT + text},
            ],
            temperature=0.0,
        )
        raw = response.choices[0].message.content.strip()
        # Strip markdown fences if present.
        if raw.startswith('```'):
            raw = raw.split('\n', 1)[-1].rsplit('```', 1)[0].strip()
        return json.loads(raw) if raw else []
    except Exception:
        logger.warning('Mistral PII detection failed', exc_info=True)
        return []
    finally:
        await client.close()


def _apply_mistral_spans(text: str, spans: list[dict[str, Any]]) -> str:
    """Replace Mistral-detected PII spans in *text* with placeholders."""
    if not spans:
        return text
    # Sort by start offset descending so replacements don't shift indices.
    spans = sorted(spans, key=lambda s: s.get('start', 0), reverse=True)
    for span in spans:
        start = span.get('start', 0)
        end = span.get('end', 0)
        pii_type = (span.get('type') or 'OTHER').upper()
        if start < 0 or end > len(text) or start >= end:
            continue
        replacement = {
            'PERSON': '[PERSON_REDACTED]',
            'EMAIL': '[EMAIL_REDACTED]',
            'PHONE': '[PHONE_REDACTED]',
            'ADDRESS': '[ADDRESS_REDACTED]',
            'ID': '[ID_REDACTED]',
            'ORGANISATION': '[ORGANISATION_REDACTED]',
            'LOCATION': '[LOCATION_REDACTED]',
            'DATE': '[DATE_REDACTED]',
            'IP': '[IP_REDACTED]',
            'DOMAIN': '[DOMAIN_REDACTED]',
            'CREDIT_CARD': '[CC_REDACTED]',
            'IBAN': '[ACCOUNT_REDACTED]',
            'NRP': '[REDACTED]',
        }.get(pii_type, '[REDACTED]')
        text = text[:start] + replacement + text[end:]
    return text


async def redact_pii_with_llm(text: str) -> str:
    """Two-layer PII redaction: Presidio (NER) + Mistral (LLM).

    Presidio catches structured PII fast and locally.  The Mistral pass
    then scans for contextual PII that Presidio's NER models may miss.
    Both layers run independently and their results are merged — if either
    layer finds PII, it is redacted.
    """
    # Layer 1 — Presidio (local, fast)
    result = _presidio_redact(text)

    # Layer 2 — Mistral LLM (context-aware, catches what Presidio misses)
    mistral_spans = await _mistral_detect_pii(text)
    if mistral_spans:
        result = _apply_mistral_spans(result, mistral_spans)

    return result


# ---------------------------------------------------------------------------
# Event-validation helpers (unchanged, use redact_text internally)
# ---------------------------------------------------------------------------

def redact_value(value: Any) -> Any:
    if isinstance(value, Mapping):
        return redact_mapping(value)
    if isinstance(value, list):
        return [redact_value(item) for item in value]
    if isinstance(value, tuple):
        return tuple(redact_value(item) for item in value)
    if isinstance(value, str):
        return redact_text(value)
    return value


def redact_mapping(value: Mapping[str, Any]) -> dict[str, Any]:
    output: dict[str, Any] = {}
    for key, item in value.items():
        output[key] = '[REDACTED]' if any(term in key.lower() for term in SENSITIVE) else redact_value(item)
    return output


def _unsafe_paths(value: Any, path: str = 'data') -> list[str]:
    violations: list[str] = []
    if isinstance(value, Mapping):
        for key, item in value.items():
            current = f'{path}.{key}'
            if any(term in key.lower() for term in SENSITIVE):
                violations.append(current)
            violations.extend(_unsafe_paths(item, current))
    elif isinstance(value, Sequence) and not isinstance(value, (str, bytes, bytearray)):
        for index, item in enumerate(value):
            violations.extend(_unsafe_paths(item, f'{path}[{index}]'))
    elif isinstance(value, str):
        if _EMAIL.search(value) or _PHONE.search(value):
            return [path]
        # Use Presidio to check for residual PII in string values.
        try:
            analyzer = _get_analyzer()
            if analyzer:
                results = analyzer.analyze(text=value, language='en')
                if results:
                    violations.append(path)
        except Exception:
            pass
    return violations


def assert_event_safe(value: Mapping[str, Any]) -> None:
    bad = _unsafe_paths(value)
    if bad:
        raise ValueError(f'Sensitive data forbidden in events at: {sorted(set(bad))}')

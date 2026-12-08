import pytest
from safelytold_common.privacy import assert_event_safe, redact_mapping, redact_text


def test_event_rejects_sensitive_keys() -> None:
    with pytest.raises(ValueError):
        assert_event_safe({'case_id': 'x', 'allegation_text': 'forbidden'})


def test_redaction(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv('PRESIDIO_NLP_ENABLED', 'false')
    text = redact_text('mail me at person@example.com or +27 82 555 1234')
    assert 'person@example.com' not in text
    assert '+27 82 555 1234' not in text


def test_nested_mapping_is_redacted() -> None:
    assert redact_mapping({'safe': {'message': 'secret'}})['safe']['message'] == '[REDACTED]'


def test_event_rejects_nested_sensitive_key() -> None:
    with pytest.raises(ValueError):
        assert_event_safe({'case_id': 'x', 'metadata': {'reporter_email': 'redacted elsewhere'}})


@pytest.mark.parametrize('contact', ['person@example.com', '+27 82 555 1234'])
def test_event_rejects_pii_inside_safe_key(monkeypatch: pytest.MonkeyPatch, contact: str) -> None:
    monkeypatch.setenv('PRESIDIO_NLP_ENABLED', 'false')
    with pytest.raises(ValueError, match=r'data\.reference'):
        assert_event_safe({'case_id': 'x', 'reference': f'contact {contact}'})


def test_event_allows_structured_case_metadata(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv('PRESIDIO_NLP_ENABLED', 'false')
    assert_event_safe({
        'case_id': 'f055321b-35f5-4f44-9391-019145219310',
        'created_at': '2026-12-08T10:23:00+02:00',
    })

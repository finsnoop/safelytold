import asyncio

import pytest

from services.ai_gateway.app import main as gateway
from services.ai_gateway.app.translation import (
    CharBudget, StringCache, parse_retry_after, plan_batches, string_key,
)


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now

    async def sleep(self, seconds: float) -> None:
        self.now += seconds


def test_plan_batches_respects_item_and_char_limits():
    texts = ['a' * 10] * 250
    batches = plan_batches(texts, max_items=100, max_chars=10_000)
    assert [len(b) for b in batches] == [100, 100, 50]
    batches = plan_batches(['x' * 600] * 5, max_items=100, max_chars=1000)
    assert [len(b) for b in batches] == [1, 1, 1, 1, 1]
    assert plan_batches(['y' * 5000], max_chars=1000) == [['y' * 5000]]  # oversized string alone
    assert sum(plan_batches(texts), []) == texts  # order preserved


def test_string_key_is_per_string_and_per_language():
    assert string_key('en', 'fr', 'Hello') == string_key('en', 'fr', 'Hello')
    assert string_key('en', 'fr', 'Hello') != string_key('en', 'de', 'Hello')
    assert string_key('en', 'fr', 'Hello') != string_key('en', 'fr', 'Hello!')
    assert len(string_key('en', 'zh-Hans', 'x' * 5000)) <= 256


def test_budget_waits_within_window_and_refuses_beyond_max_wait():
    clock = FakeClock()
    budget = CharBudget(1000, clock=clock, sleep=clock.sleep)
    assert asyncio.run(budget.try_acquire(800, max_wait=0))
    assert not asyncio.run(budget.try_acquire(400, max_wait=10))  # would need ~60 s
    assert budget.retry_hint(400) == 60
    clock.now += 30
    assert asyncio.run(budget.try_acquire(400, max_wait=31))  # waits for the window to clear
    assert clock.now == pytest.approx(1060.0)


def test_budget_penalty_blocks_after_provider_429():
    clock = FakeClock()
    budget = CharBudget(10_000, clock=clock, sleep=clock.sleep)
    budget.penalise(15)
    assert not asyncio.run(budget.try_acquire(10, max_wait=5))
    assert asyncio.run(budget.try_acquire(10, max_wait=20))


@pytest.mark.parametrize(('header', 'expected'), [(None, 10.0), ('7', 7.0), ('0', 1.0), ('900', 120.0), ('soon', 10.0)])
def test_parse_retry_after(header, expected):
    assert parse_retry_after(header) == expected


def test_string_cache_evicts_oldest():
    cache = StringCache(max_items=2)
    cache.put_many({'a': '1', 'b': '2'})
    cache.get_many(['a'])
    cache.put_many({'c': '3'})
    assert cache.get_many(['a', 'b', 'c']) == {'a': '1', 'c': '3'}


class FakeResponse:
    def __init__(self, status: int, payload=None, headers=None) -> None:
        self.status_code = status
        self._payload = payload
        self.headers = headers or {}
        self.text = str(payload)

    def json(self):
        return self._payload


@pytest.fixture
def pipeline(monkeypatch):
    """Endpoint wired to an in-memory store and a scripted fake Azure."""
    store: dict[str, str] = {}
    calls: list[list[str]] = []
    script: list[int] = []
    clock = FakeClock()

    async def db_get(keys):
        return {k: store[k] for k in keys if k in store}

    async def db_put(source_locale, target_locale, values, overwrite=False):
        store.update(values)

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def post(self, url, headers=None, json=None):
            status = script.pop(0) if script else 200
            texts = [item['text'] for item in json['inputs']]
            if status != 200:
                return FakeResponse(status, {'error': 'x'}, {'Retry-After': '2'})
            calls.append(texts)
            lang = json['inputs'][0]['targets'][0]['language']
            return FakeResponse(200, {'value': [{'translations': [{'text': f'{lang}:{t}'}]} for t in texts]})

    monkeypatch.setattr(gateway, '_db_strings_get', db_get)
    monkeypatch.setattr(gateway, '_db_strings_put', db_put)
    monkeypatch.setattr(gateway.httpx, 'AsyncClient', FakeClient)
    monkeypatch.setattr(gateway, 'TRANSLATOR_KEY', 'test-key')
    monkeypatch.setattr(gateway, 'OPENAI_API_KEY', '')
    monkeypatch.setattr(gateway, 'STRING_CACHE', StringCache())
    monkeypatch.setattr(gateway, 'AZURE_UNSUPPORTED', set())
    monkeypatch.setattr(gateway, 'TRANSLATE_BUDGET', CharBudget(1_000_000, clock=clock, sleep=clock.sleep))
    monkeypatch.setattr(gateway.time, 'monotonic', clock)
    return {'store': store, 'calls': calls, 'script': script, 'clock': clock}


def request(source: dict[str, str], target: str = 'fr'):
    return gateway.TranslateRequest(target_locale=target, source=source)


def test_translates_once_then_serves_every_string_from_cache(pipeline):
    first = asyncio.run(gateway.translate(request({'a': 'Hello', 'b': 'Report'})))
    assert first['values'] == {'a': 'fr:Hello', 'b': 'fr:Report'}
    assert first['pending'] == 0
    # A different subset, plus one new string: only the new string reaches Azure.
    second = asyncio.run(gateway.translate(request({'b': 'Report', 'c': 'New text'})))
    assert second['values'] == {'b': 'fr:Report', 'c': 'fr:New text'}
    assert pipeline['calls'] == [['Hello', 'Report'], ['New text']]


def test_duplicate_texts_are_translated_once(pipeline):
    result = asyncio.run(gateway.translate(request({'a': 'Yes', 'b': 'Yes'})))
    assert result['values'] == {'a': 'fr:Yes', 'b': 'fr:Yes'}
    assert pipeline['calls'] == [['Yes']]


def test_429_is_retried_after_backoff_and_never_surfaces(pipeline):
    pipeline['script'].extend([429])
    result = asyncio.run(gateway.translate(request({'a': 'Hello'})))
    assert result['values'] == {'a': 'fr:Hello'}
    assert result['pending'] == 0


def test_exhausted_budget_returns_english_with_pending_and_retry_hint(pipeline, monkeypatch):
    clock = pipeline['clock']
    monkeypatch.setattr(gateway, 'TRANSLATE_BUDGET', CharBudget(1_000, clock=clock, sleep=clock.sleep))
    source = {f'k{i}': f'{i:03d}' + 'x' * 96 for i in range(30)}  # 3,000 chars > 1,000/min
    result = asyncio.run(gateway.translate(request(source)))
    assert 0 < result['pending'] < 30
    assert result['retry_after'] >= 1
    untranslated = [k for k, v in result['values'].items() if v == source[k]]
    assert len(untranslated) == result['pending']
    # Untranslated strings are not cached as English: they are retried later.
    assert len(pipeline['store']) == 30 - result['pending']


def test_unsupported_language_falls_back_to_english_without_error(pipeline):
    pipeline['script'].extend([400])
    result = asyncio.run(gateway.translate(request({'a': 'Hello'}, target='lg')))
    assert result['values'] == {'a': 'Hello'}
    assert result['pending'] == 1
    assert 'lg' in gateway.AZURE_UNSUPPORTED

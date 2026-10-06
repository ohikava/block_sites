import test from 'node:test';
import assert from 'node:assert/strict';

import { popupViewModel } from '../src/ui/popup.js';
import { blockedViewModel } from '../src/ui/blocked.js';

function state() {
  return {
    version: 1,
    dateKey: '2026-10-06',
    rules: [
      {
        id: 'b',
        domain: 'b.test',
        limitSeconds: 600,
        usedSeconds: 120,
        pending: null,
      },
      {
        id: 'a',
        domain: 'a.test',
        limitSeconds: 300,
        usedSeconds: 300,
        pending: null,
      },
    ],
  };
}

test('popup model sorts sites and reports progress with text', () => {
  const model = popupViewModel(state());
  assert.equal(model.empty, false);
  assert.deepEqual(model.rules.map((rule) => rule.domain), ['a.test', 'b.test']);
  assert.equal(model.rules[0].progress, 100);
  assert.equal(model.rules[0].usageLabel, '5 минут из 5 минут');
  assert.equal(model.rules[0].status, 'Заблокирован');
  assert.equal(model.rules[1].progress, 20);
  assert.equal(model.rules[1].status, 'Доступен');
});

test('popup empty model includes useful setup copy', () => {
  assert.deepEqual(popupViewModel({ ...state(), rules: [] }), {
    empty: true,
    emptyMessage: 'Добавьте первый сайт и задайте дневной лимит.',
    rules: [],
  });
});

test('blocked model identifies the domain, allowance, and next local midnight', () => {
  const now = new Date(2026, 9, 6, 21, 15).getTime();
  assert.deepEqual(blockedViewModel(state(), 'a', now), {
    found: true,
    domain: 'a.test',
    title: 'Лимит на сегодня исчерпан',
    allowanceLabel: 'Дневной лимит: 5 минут',
    unlockLabel: 'Доступ вернётся 7 октября в 00:00',
    hasBypass: false,
  });
});

test('blocked model has a safe strict fallback for missing or stale rule IDs', () => {
  const expected = {
    found: false,
    domain: null,
    title: 'Доступ к сайту ограничен',
    allowanceLabel: 'Дневной лимит исчерпан.',
    unlockLabel: 'Доступ вернётся в начале следующего дня.',
    hasBypass: false,
  };
  assert.deepEqual(blockedViewModel(state(), null, Date.now()), expected);
  assert.deepEqual(blockedViewModel(state(), 'missing', Date.now()), expected);
});

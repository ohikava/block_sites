import test from 'node:test';
import assert from 'node:assert/strict';

import {
  nextFormState,
  optionsViewModel,
  ruleFormToCommand,
} from '../src/ui/options.js';
import { ADD_RULE, EDIT_RULE } from '../src/shared/messages.js';

function state() {
  return {
    version: 1,
    dateKey: '2026-10-06',
    rules: [
      {
        id: 'available',
        domain: 'b.test',
        limitSeconds: 600,
        usedSeconds: 120,
        pending: null,
      },
      {
        id: 'delete',
        domain: 'c.test',
        limitSeconds: 60,
        usedSeconds: 60,
        pending: { type: 'delete' },
      },
      {
        id: 'edit',
        domain: 'a.test',
        limitSeconds: 300,
        usedSeconds: 300,
        pending: { type: 'edit', domain: 'news.test', limitSeconds: 900 },
      },
    ],
  };
}

test('options model sorts domains and labels status and pending changes', () => {
  const model = optionsViewModel(state());
  assert.equal(model.empty, false);
  assert.deepEqual(model.rules.map((rule) => rule.domain), ['a.test', 'b.test', 'c.test']);
  assert.equal(model.rules[0].status, 'Заблокирован');
  assert.equal(model.rules[0].pendingLabel, 'С 7 октября: news.test, 15 минут');
  assert.equal(model.rules[1].status, 'Заблокирован');
  assert.equal(model.rules[1].pendingLabel, null);
  assert.equal(model.rules[2].pendingLabel, 'Удалится 7 октября');
});

test('empty options model has no rules', () => {
  assert.deepEqual(optionsViewModel({ ...state(), rules: [] }), { empty: true, rules: [] });
});

test('form data becomes add or edit commands with minute limits', () => {
  assert.deepEqual(ruleFormToCommand({ domain: 'example.com', hours: '1', minutes: '30' }), {
    type: ADD_RULE,
    payload: { domain: 'example.com', limitSeconds: 5_400 },
  });
  assert.deepEqual(
    ruleFormToCommand(
      { domain: 'example.net', hours: '0', minutes: '45' },
      { id: 'rule-1' },
    ),
    {
      type: EDIT_RULE,
      payload: { ruleId: 'rule-1', domain: 'example.net', limitSeconds: 2_700 },
    },
  );
});

test('failed operation preserves entered form values and exposes the error', () => {
  const form = { domain: 'bad domain', hours: '0', minutes: '30', editingId: null };
  assert.deepEqual(
    nextFormState(form, {
      ok: false,
      error: { code: 'INVALID_DOMAIN', message: 'Введите корректный домен сайта.' },
    }),
    { ...form, error: 'Введите корректный домен сайта.' },
  );
});

test('successful operation clears the form', () => {
  const form = { domain: 'example.com', hours: '0', minutes: '30', editingId: null };
  assert.deepEqual(nextFormState(form, { ok: true, data: {} }), {
    domain: '',
    hours: '0',
    minutes: '30',
    editingId: null,
    error: '',
  });
});

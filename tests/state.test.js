import test from 'node:test';
import assert from 'node:assert/strict';

import {
  accrueUsage,
  addRule,
  createState,
  deleteRule,
  editRule,
  findMatchingRule,
  isRuleBlocked,
  localDateKey,
  reconcileDate,
} from '../src/core/state.js';

const DATE = '2026-10-06';

function withRule(overrides = {}) {
  return {
    ...createState(DATE),
    rules: [
      {
        id: 'rule-1',
        domain: 'example.com',
        limitSeconds: 600,
        usedSeconds: 0,
        pending: null,
        ...overrides,
      },
    ],
  };
}

test('usage accrues only to the selected rule and caps at its limit', () => {
  const state = {
    ...withRule({ usedSeconds: 590 }),
    rules: [
      withRule({ usedSeconds: 590 }).rules[0],
      { id: 'rule-2', domain: 'other.test', limitSeconds: 600, usedSeconds: 12, pending: null },
    ],
  };

  const accrued = accrueUsage(state, 'rule-1', 30_000);
  assert.equal(accrued.rules[0].usedSeconds, 600);
  assert.equal(accrued.rules[1].usedSeconds, 12);
  assert.equal(isRuleBlocked(accrued.rules[0]), true);
  assert.notEqual(accrued, state);

  assert.equal(accrueUsage(state, 'rule-1', -5_000).rules[0].usedSeconds, 590);
});

test('matching finds exact and subdomain HTTP URLs but ignores unsupported URLs', () => {
  const state = withRule();
  assert.equal(findMatchingRule(state, 'https://music.example.com/watch')?.id, 'rule-1');
  assert.equal(findMatchingRule(state, 'http://example.com')?.id, 'rule-1');
  assert.equal(findMatchingRule(state, 'https://notexample.com'), null);
  assert.equal(findMatchingRule(state, 'chrome://settings'), null);
  assert.equal(findMatchingRule(state, 'file:///tmp/example.com'), null);
  assert.equal(findMatchingRule(state, 'not a url'), null);
});

test('local date key uses local calendar fields', () => {
  const localTime = new Date(2026, 9, 6, 23, 59, 58).getTime();
  assert.equal(localDateKey(localTime), '2026-10-06');
});

test('date reconciliation resets usage and applies pending edit or deletion', () => {
  const now = new Date(2026, 9, 7, 0, 0, 1).getTime();
  const state = {
    ...createState(DATE),
    rules: [
      {
        id: 'edit',
        domain: 'example.com',
        limitSeconds: 600,
        usedSeconds: 600,
        pending: { type: 'edit', domain: 'news.example.net', limitSeconds: 900 },
      },
      {
        id: 'delete',
        domain: 'other.test',
        limitSeconds: 60,
        usedSeconds: 60,
        pending: { type: 'delete' },
      },
    ],
  };

  assert.deepEqual(reconcileDate(state, now), {
    version: 1,
    dateKey: '2026-10-07',
    rules: [
      {
        id: 'edit',
        domain: 'news.example.net',
        limitSeconds: 900,
        usedSeconds: 0,
        pending: null,
      },
    ],
  });
});

test('clock movement to another local date never produces negative usage', () => {
  const priorDay = new Date(2026, 9, 5, 12).getTime();
  const result = reconcileDate(withRule({ usedSeconds: 420 }), priorDay);
  assert.equal(result.dateKey, '2026-10-05');
  assert.equal(result.rules[0].usedSeconds, 0);
});

test('blocked rule applies a decrease now but defers an increase or domain change', () => {
  const blocked = withRule({ usedSeconds: 600 });

  const decreased = editRule(blocked, 'rule-1', { domain: 'example.com', limitSeconds: 300 });
  assert.equal(decreased.ok, true);
  assert.equal(decreased.state.rules[0].limitSeconds, 300);
  assert.equal(decreased.state.rules[0].usedSeconds, 300);
  assert.equal(decreased.state.rules[0].pending, null);

  const increased = editRule(blocked, 'rule-1', { domain: 'example.com', limitSeconds: 900 });
  assert.equal(increased.ok, true);
  assert.deepEqual(increased.state.rules[0].pending, {
    type: 'edit',
    domain: 'example.com',
    limitSeconds: 900,
  });

  const renamed = editRule(blocked, 'rule-1', { domain: 'example.net', limitSeconds: 600 });
  assert.equal(renamed.ok, true);
  assert.deepEqual(renamed.state.rules[0].pending, {
    type: 'edit',
    domain: 'example.net',
    limitSeconds: 600,
  });
});

test('blocked deletion is pending while available edits and deletion are immediate', () => {
  const blockedDeletion = deleteRule(withRule({ usedSeconds: 600 }), 'rule-1');
  assert.deepEqual(blockedDeletion.state.rules[0].pending, { type: 'delete' });

  const available = withRule({ usedSeconds: 120 });
  const edited = editRule(available, 'rule-1', { domain: 'example.net', limitSeconds: 900 });
  assert.equal(edited.state.rules[0].domain, 'example.net');
  assert.equal(edited.state.rules[0].limitSeconds, 900);
  assert.deepEqual(deleteRule(available, 'rule-1').state.rules, []);
});

test('rule mutations validate limits, normalized duplicates, and overlaps', () => {
  const state = withRule();
  assert.deepEqual(addRule(state, { id: 'x', domain: 'video.example.com', limitSeconds: 60 }), {
    ok: false,
    code: 'DOMAIN_OVERLAP',
  });
  assert.deepEqual(addRule(state, { id: 'x', domain: 'пример.рф', limitSeconds: 59 }), {
    ok: false,
    code: 'INVALID_LIMIT',
  });

  const added = addRule(state, { id: 'x', domain: 'пример.рф', limitSeconds: 60 });
  assert.equal(added.ok, true);
  assert.equal(added.state.rules[1].domain, 'xn--e1afmkfd.xn--p1ai');

  assert.deepEqual(
    editRule(state, 'rule-1', { domain: 'example.net', limitSeconds: 86_401 }),
    { ok: false, code: 'INVALID_LIMIT' },
  );
  assert.deepEqual(deleteRule(state, 'missing'), { ok: false, code: 'RULE_NOT_FOUND' });
});

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildBlockingRules,
  diffBlockingRules,
  dnrRuleId,
} from '../src/core/blocking.js';

function rule(overrides = {}) {
  return {
    id: 'site/один',
    domain: 'xn--e1afmkfd.xn--p1ai',
    limitSeconds: 600,
    usedSeconds: 600,
    pending: null,
    ...overrides,
  };
}

test('DNR IDs are stable positive 31-bit integers', () => {
  const first = dnrRuleId('stable-rule-id');
  assert.equal(first, dnrRuleId('stable-rule-id'));
  assert.equal(Number.isInteger(first), true);
  assert.equal(first > 0, true);
  assert.equal(first <= 0x7fffffff, true);
  assert.notEqual(first, dnrRuleId('other-rule-id'));
});

test('blocking rules include exhausted sites only and redirect main frames', () => {
  const state = {
    version: 1,
    dateKey: '2026-10-06',
    rules: [rule(), rule({ id: 'available', domain: 'available.test', usedSeconds: 599 })],
  };

  assert.deepEqual(buildBlockingRules(state, 'chrome-extension://abc/src/ui/blocked.html'), [
    {
      id: dnrRuleId('site/один'),
      priority: 1,
      action: {
        type: 'redirect',
        redirect: {
          url: 'chrome-extension://abc/src/ui/blocked.html?rule=site%2F%D0%BE%D0%B4%D0%B8%D0%BD',
        },
      },
      condition: {
        regexFilter: '^https?://(?:[^/@]+@)?(?:[a-z0-9-]+\\.)*xn--e1afmkfd\\.xn--p1ai\\.?(?::[0-9]+)?(?:[/?#]|$)',
        resourceTypes: ['main_frame'],
      },
    },
  ]);
});

test('blocking regex covers exact and subdomain hosts with an optional trailing dot', () => {
  const [blockingRule] = buildBlockingRules(
    {
      rules: [rule({ id: 'plain', domain: 'example.com' })],
    },
    'chrome-extension://abc/src/ui/blocked.html',
  );
  const pattern = new RegExp(blockingRule.condition.regexFilter, 'i');

  assert.equal(pattern.test('https://example.com/path'), true);
  assert.equal(pattern.test('https://example.com./path'), true);
  assert.equal(pattern.test('https://music.example.com/path'), true);
  assert.equal(pattern.test('https://music.example.com./path'), true);
  assert.equal(pattern.test('https://notexample.com/path'), false);
  assert.equal(pattern.test('https://example.com.evil.test/path'), false);
});

test('blocking rule builder rejects a non-extension redirect URL', () => {
  assert.throws(
    () => buildBlockingRules({ rules: [rule()] }, 'https://example.com/blocked.html'),
    { code: 'INVALID_BLOCKED_PAGE_URL' },
  );
});

test('blocking diff replaces changed rules without touching unchanged rules', () => {
  const unchanged = {
    id: 22,
    priority: 1,
    action: { type: 'redirect', redirect: { url: 'chrome-extension://abc/blocked?rule=b' } },
    condition: { urlFilter: '||b.test^', resourceTypes: ['main_frame'] },
  };
  const oldChanged = {
    id: 11,
    priority: 1,
    action: { type: 'redirect', redirect: { url: 'chrome-extension://abc/blocked?rule=old' } },
    condition: { urlFilter: '||old.test^', resourceTypes: ['main_frame'] },
  };
  const newChanged = {
    ...oldChanged,
    action: { type: 'redirect', redirect: { url: 'chrome-extension://abc/blocked?rule=new' } },
  };

  assert.deepEqual(diffBlockingRules([oldChanged, unchanged], [newChanged, unchanged]), {
    removeRuleIds: [11],
    addRules: [newChanged],
  });
  assert.deepEqual(diffBlockingRules([oldChanged], []), {
    removeRuleIds: [11],
    addRules: [],
  });
});

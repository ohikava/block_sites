import test from 'node:test';
import assert from 'node:assert/strict';
import { addRule, editRule, deleteRule, isRuleBlocked, reconcileDate } from '../src/core/state.js';
import { buildBlockingRules } from '../src/core/blocking.js';
import { popupViewModel } from '../src/ui/popup.js';
import { optionsViewModel } from '../src/ui/options.js';
import { blockedViewModel } from '../src/ui/blocked.js';

function state(exhausted = 2) {
  return {
    version: 1, dateKey: '2026-10-06',
    rules: ['one', 'two', 'three'].map((id, index) => ({
      id, domain: `${id}.test`, limitSeconds: 600,
      usedSeconds: index < exhausted ? 600 : 120, pending: null,
    })),
  };
}

test('two exhausted sites block the remaining sites without changing usage', () => {
  for (const count of [0, 1, 2, 3]) {
    const current = state(count);
    assert.equal(isRuleBlocked(current.rules[2], current), count >= 2);
    assert.equal(buildBlockingRules(current, 'chrome-extension://test/blocked.html').length,
      count >= 2 ? 3 : count);
    assert.equal(current.rules[2].usedSeconds, count === 3 ? 600 : 120);
  }
});

test('collective blocking protects edits and deletion and covers newly added sites', () => {
  const current = state();
  const deleted = deleteRule(current, 'three').state;
  assert.equal(deleted.rules.length, 3);
  assert.deepEqual(deleted.rules[2].pending, { type: 'delete' });
  const edit = editRule(current, 'three', { domain: 'renamed.test', limitSeconds: 900 });
  assert.equal(edit.state.rules[2].domain, 'three.test');
  assert.equal(edit.state.rules[2].pending.domain, 'renamed.test');
  const added = addRule(current, { id: 'four', domain: 'four.test', limitSeconds: 600 }).state;
  assert.equal(isRuleBlocked(added.rules[3], added), true);
  const decreased = editRule(current, 'three', { domain: 'three.test', limitSeconds: 300 }).state;
  assert.equal(isRuleBlocked(decreased.rules[2], decreased), true);
});

test('next local day clears collective blocking and applies deferred actions', () => {
  const current = deleteRule(state(), 'three').state;
  const next = reconcileDate(current, new Date(2026, 9, 7, 0, 0, 1).getTime());
  assert.equal(next.rules.length, 2);
  assert.equal(next.rules.every((rule) => !isRuleBlocked(rule, next)), true);
  assert.deepEqual(buildBlockingRules(next, 'chrome-extension://test/blocked.html'), []);
});

test('all views report collective blocking while preserving real usage', () => {
  const current = state();
  for (const model of [popupViewModel(current), optionsViewModel(current)]) {
    assert.equal(model.rules.every((rule) => rule.blocked), true);
  }
  const popup = popupViewModel(current).rules.find((rule) => rule.id === 'three');
  assert.equal(popup.progress, 20);
  assert.equal(popup.usageLabel, '2 минуты из 10 минут');
  const blocked = blockedViewModel(current, 'three', new Date(2026, 9, 6, 12).getTime());
  assert.match(blocked.allowanceLabel, /два сайта/i);
  assert.equal(blocked.unlockLabel, 'Доступ вернётся 7 октября в 00:00');
});

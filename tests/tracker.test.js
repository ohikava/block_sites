import test from 'node:test';
import assert from 'node:assert/strict';

import { createTracker } from '../src/background/service-worker.js';
import { ADD_RULE, DELETE_RULE, EDIT_RULE, GET_STATE } from '../src/shared/messages.js';

function baseRecord(overrides = {}) {
  return {
    state: {
      version: 1,
      dateKey: '2026-10-06',
      rules: [
        {
          id: 'rule-1',
          domain: 'example.com',
          limitSeconds: 600,
          usedSeconds: 0,
          pending: null,
        },
      ],
    },
    session: null,
    lastError: null,
    ...overrides,
  };
}

function fakeAdapter(initial = baseRecord()) {
  let record = structuredClone(initial);
  let context = { focused: true, windowType: 'normal', url: 'https://example.com/start' };
  let dynamicRules = [];
  let failSave = false;
  let failDnr = false;
  let browserSessionId = 'browser-session';
  let tabs = [];
  let idCounter = 1;
  const calls = { load: 0, save: 0, updateDnr: 0, alarms: [], redirects: [] };

  return {
    calls,
    get record() {
      return structuredClone(record);
    },
    set context(value) {
      context = value;
    },
    set failSave(value) {
      failSave = value;
    },
    set failDnr(value) {
      failDnr = value;
    },
    set browserSessionId(value) {
      browserSessionId = value;
    },
    set tabs(value) {
      tabs = value;
    },
    async loadRecord() {
      calls.load += 1;
      return structuredClone(record);
    },
    async saveRecord(value) {
      calls.save += 1;
      if (failSave) throw new Error('storage unavailable');
      record = structuredClone(value);
    },
    async getActiveContext() {
      return { ...context };
    },
    async getBrowserSessionId() {
      return browserSessionId;
    },
    async getTabs() {
      return structuredClone(tabs);
    },
    async redirectTab(tabId, url) {
      calls.redirects.push({ tabId, url });
    },
    async getDynamicRules() {
      return structuredClone(dynamicRules);
    },
    async updateDynamicRules(diff) {
      calls.updateDnr += 1;
      if (failDnr) {
        failDnr = false;
        throw new Error('dnr unavailable');
      }
      dynamicRules = dynamicRules.filter((item) => !diff.removeRuleIds.includes(item.id));
      dynamicRules.push(...structuredClone(diff.addRules));
    },
    getURL(path) {
      return `chrome-extension://test/${path}`;
    },
    async createAlarm(name, info) {
      calls.alarms.push({ name, info });
    },
    newId() {
      return `generated-${idCounter++}`;
    },
  };
}

test('focused matching tab accrues once when activity changes', async () => {
  const adapter = fakeAdapter();
  const tracker = createTracker(adapter);

  await tracker.handleActivityEvent(new Date(2026, 9, 6, 10, 0, 0).getTime());
  adapter.context = { focused: true, windowType: 'normal', url: 'https://other.test' };
  await tracker.handleActivityEvent(new Date(2026, 9, 6, 10, 0, 30).getTime());

  assert.equal(adapter.record.state.rules[0].usedSeconds, 30);
  assert.equal(adapter.record.session, null);
});

test('focus loss excludes unfocused time', async () => {
  const adapter = fakeAdapter();
  const tracker = createTracker(adapter);
  const start = new Date(2026, 9, 6, 10, 0, 0).getTime();

  await tracker.handleActivityEvent(start);
  adapter.context = { focused: false, windowType: 'normal', url: 'https://example.com' };
  await tracker.handleActivityEvent(start + 10_000);
  await tracker.handleActivityEvent(start + 70_000);

  assert.equal(adapter.record.state.rules[0].usedSeconds, 10);
});

test('new tracker resumes a persisted checkpoint without double counting', async () => {
  const start = new Date(2026, 9, 6, 10, 0, 0).getTime();
  const adapter = fakeAdapter(
    baseRecord({
      session: {
        ruleId: 'rule-1',
        startedAtMs: start,
        checkpointAtMs: start + 10_000,
        browserSessionId: 'browser-session',
      },
    }),
  );

  await createTracker(adapter).handleActivityEvent(start + 40_000);
  assert.equal(adapter.record.state.rules[0].usedSeconds, 30);
  assert.equal(adapter.record.session.checkpointAtMs, start + 40_000);
});

test('date change accrues the current-day portion before starting a fresh session', async () => {
  const previous = new Date(2026, 9, 6, 23, 59, 50).getTime();
  const next = new Date(2026, 9, 7, 0, 0, 10).getTime();
  const adapter = fakeAdapter(
    baseRecord({
      state: {
        ...baseRecord().state,
        rules: [{ ...baseRecord().state.rules[0], usedSeconds: 500 }],
      },
      session: {
        ruleId: 'rule-1',
        startedAtMs: previous,
        checkpointAtMs: previous,
        browserSessionId: 'browser-session',
      },
    }),
  );

  await createTracker(adapter).handleActivityEvent(next);
  assert.equal(adapter.record.state.dateKey, '2026-10-07');
  assert.equal(adapter.record.state.rules[0].usedSeconds, 10);
  assert.equal(adapter.record.session.checkpointAtMs, next);
});

test('browser restart does not charge the persisted downtime gap', async () => {
  const start = new Date(2026, 9, 6, 10, 0, 0).getTime();
  const adapter = fakeAdapter(
    baseRecord({
      session: {
        ruleId: 'rule-1',
        startedAtMs: start,
        checkpointAtMs: start,
        browserSessionId: 'old-browser-session',
      },
    }),
  );
  adapter.browserSessionId = 'new-browser-session';

  await createTracker(adapter).handleActivityEvent(start + 30_000);
  assert.equal(adapter.record.state.rules[0].usedSeconds, 0);
});

test('device sleep does not charge a long unobserved gap', async () => {
  const start = new Date(2026, 9, 6, 10, 0, 0).getTime();
  const adapter = fakeAdapter(
    baseRecord({
      session: {
        ruleId: 'rule-1',
        startedAtMs: start,
        checkpointAtMs: start,
        browserSessionId: 'browser-session',
      },
    }),
  );

  await createTracker(adapter).handleActivityEvent(start + 30 * 60_000);
  assert.equal(adapter.record.state.rules[0].usedSeconds, 0);
});

test('exhaustion redirects matching already-open exact and subdomain tabs', async () => {
  const start = new Date(2026, 9, 6, 10, 0, 0).getTime();
  const adapter = fakeAdapter(
    baseRecord({
      state: {
        ...baseRecord().state,
        rules: [{ ...baseRecord().state.rules[0], usedSeconds: 590 }],
      },
    }),
  );
  adapter.tabs = [
    { id: 10, url: 'https://example.com/watch' },
    { id: 11, url: 'https://music.example.com/' },
    { id: 12, url: 'https://notexample.com/' },
  ];
  const tracker = createTracker(adapter);

  await tracker.handleActivityEvent(start);
  await tracker.handleActivityEvent(start + 10_000);

  assert.deepEqual(adapter.calls.redirects, [
    { tabId: 10, url: 'chrome-extension://test/src/ui/blocked.html?rule=rule-1' },
    { tabId: 11, url: 'chrome-extension://test/src/ui/blocked.html?rule=rule-1' },
  ]);
});

test('editing a rule recomputes the active session against the new domain', async () => {
  const start = new Date(2026, 9, 6, 10, 0, 0).getTime();
  const adapter = fakeAdapter();
  const tracker = createTracker(adapter);
  await tracker.handleActivityEvent(start);
  const response = await tracker.handleMessage(
    {
      type: EDIT_RULE,
      payload: { ruleId: 'rule-1', domain: 'other.test', limitSeconds: 600 },
    },
    null,
    start + 10_000,
  );
  await tracker.handleActivityEvent(start + 20_000);

  assert.equal(response.ok, true);
  assert.equal(adapter.record.state.rules[0].usedSeconds, 10);
  assert.equal(adapter.record.session, null);
});

test('concurrent mutations serialize and each reloads the latest storage', async () => {
  const adapter = fakeAdapter();
  const tracker = createTracker(adapter);

  const first = tracker.handleMessage({
    type: ADD_RULE,
    payload: { domain: 'one.test', limitSeconds: 60 },
  });
  const second = tracker.handleMessage({
    type: ADD_RULE,
    payload: { domain: 'two.test', limitSeconds: 120 },
  });
  const [one, two] = await Promise.all([first, second]);

  assert.equal(one.ok, true);
  assert.equal(two.ok, true);
  assert.deepEqual(adapter.record.state.rules.map((item) => item.domain), [
    'example.com',
    'one.test',
    'two.test',
  ]);
  assert.equal(adapter.calls.load, 2);
});

test('storage failure leaves DNR rules untouched', async () => {
  const adapter = fakeAdapter();
  adapter.failSave = true;
  const result = await createTracker(adapter).handleMessage({
    type: DELETE_RULE,
    payload: { ruleId: 'rule-1' },
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'STORAGE_ERROR');
  assert.equal(adapter.calls.updateDnr, 0);
});

test('DNR failure rolls storage back and exposes a persistent error', async () => {
  const blocked = baseRecord({
    state: {
      ...baseRecord().state,
      rules: [{ ...baseRecord().state.rules[0], usedSeconds: 600 }],
    },
  });
  const adapter = fakeAdapter(blocked);
  adapter.failDnr = true;

  const result = await createTracker(adapter).handleMessage({
    type: DELETE_RULE,
    payload: { ruleId: 'rule-1' },
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'DNR_ERROR');
  assert.equal(adapter.record.state.rules[0].pending, null);
  assert.equal(adapter.record.lastError.code, 'DNR_ERROR');
  assert.equal(adapter.calls.updateDnr, 2);
});

test('initialization creates the checkpoint alarm and GET_STATE returns current data', async () => {
  const adapter = fakeAdapter();
  const tracker = createTracker(adapter);
  await tracker.initialize(new Date(2026, 9, 6, 12).getTime());
  const response = await tracker.handleMessage({ type: GET_STATE });

  assert.deepEqual(adapter.calls.alarms, [
    { name: 'usage-checkpoint', info: { periodInMinutes: 1 } },
  ]);
  assert.equal(response.ok, true);
  assert.equal(response.data.state.rules[0].domain, 'example.com');
});

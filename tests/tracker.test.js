import test from 'node:test';
import assert from 'node:assert/strict';

import { createTracker } from '../src/background/service-worker.js';
import { COOLDOWN_MS, PLAY_LIMIT_MS, WEEK_MS } from '../src/core/entertainment.js';
import {
  ADD_COOLDOWN_SITE, ADD_RULE, DELETE_COOLDOWN_SITE, DELETE_RULE, EDIT_RULE, GET_STATE, START_WEEKLY_BLOCK,
} from '../src/shared/messages.js';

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
    async scheduleEntertainment(name, when) {
      calls.entertainmentAlarm = { name, when };
    },
    newId() {
      return `generated-${idCounter++}`;
    },
  };
}

test('background tabs share a continuous limit, then go through one persistent cooldown', async () => {
  const now = new Date(2026, 9, 6, 12).getTime();
  const adapter = fakeAdapter();
  const tracker = createTracker(adapter);
  const url = 'https://video.fun.test/watch';
  adapter.tabs = [{ id: 1, url, active: false }];
  const added = await tracker.handleMessage({ type: ADD_COOLDOWN_SITE, payload: { domain: 'fun.test' } }, null, now);
  assert.equal(added.ok, true);
  assert.equal(adapter.calls.entertainmentAlarm.when, now + PLAY_LIMIT_MS);

  adapter.tabs = [];
  await tracker.handleActivityEvent(now + 1000);
  adapter.tabs = [{ id: 2, url, active: false }];
  await tracker.handleActivityEvent(now + 2000);
  adapter.tabs = [{ id: 3, url: 'https://fun.test/', active: false }];
  await tracker.handleActivityEvent(now + 3000);
  const deadline = now + 2000 + PLAY_LIMIT_MS;
  assert.equal(adapter.calls.entertainmentAlarm.when, deadline);
  await tracker.handleActivityEvent(deadline - 1);
  assert.equal((await adapter.getDynamicRules()).length, 0);

  await tracker.handleAlarm({ name: 'entertainment-transition' }, deadline);
  assert.equal(adapter.record.state.cooldownSites[0].blockedUntilMs, deadline + COOLDOWN_MS);
  assert.match((await adapter.getDynamicRules())[0].action.redirect.url, /cooldown%3Afun.test/);
  assert.equal(adapter.calls.redirects.at(-1).tabId, 3);
  const deletion = { type: DELETE_COOLDOWN_SITE, payload: { domain: 'fun.test' } };
  assert.equal((await tracker.handleMessage(deletion, null, deadline + 1)).error.code, 'COOLDOWN_ACTIVE');

  adapter.browserSessionId = 'restarted';
  adapter.tabs = [];
  const restarted = createTracker(adapter);
  await restarted.initialize(deadline + 1000);
  assert.equal((await adapter.getDynamicRules()).length, 1);
  await restarted.handleAlarm({ name: 'entertainment-transition' }, deadline + COOLDOWN_MS);
  assert.equal((await adapter.getDynamicRules()).length, 0);
  adapter.tabs = [{ id: 4, url, active: false }];
  await restarted.handleActivityEvent(deadline + COOLDOWN_MS + 1);
  assert.equal(adapter.calls.entertainmentAlarm.when, deadline + COOLDOWN_MS + 1 + PLAY_LIMIT_MS);
});

test('weekly block requires the confirmed list and keeps its domains across edits and restart', async () => {
  const now = new Date(2026, 9, 6, 12).getTime();
  const adapter = fakeAdapter();
  const tracker = createTracker(adapter);
  const send = (type, payload, offset = 0) => tracker.handleMessage({ type, payload }, null, now + offset);
  await send(ADD_COOLDOWN_SITE, { domain: 'fun.test' });
  await send(ADD_COOLDOWN_SITE, { domain: 'docs.example.com' });
  const domains = ['example.com'];
  const excludedDomains = ['docs.example.com'];
  assert.equal((await send(START_WEEKLY_BLOCK, { domains, excludedDomains: [] })).error.code, 'ENTERTAINMENT_LIST_CHANGED');
  adapter.tabs = [
    { id: 1, url: 'https://foo.fun.test/' },
    { id: 2, url: 'https://videos.example.com/' },
    { id: 3, url: 'https://private.docs.example.com/' },
  ];
  const started = await send(START_WEEKLY_BLOCK, { domains, excludedDomains });
  assert.deepEqual(started.data.state.weeklyBlock, { domains, excludedDomains, endsAtMs: now + WEEK_MS });
  assert.deepEqual(adapter.calls.redirects.map(({ tabId }) => tabId), [2]);
  assert.equal((await send(START_WEEKLY_BLOCK, { domains, excludedDomains }, 1)).error.code, 'WEEKLY_BLOCK_ACTIVE');
  assert.equal((await send(ADD_COOLDOWN_SITE, { domain: 'videos.example.com' }, 1)).error.code, 'COOLDOWN_SITE_WEEKLY_BLOCKED');
  await send(DELETE_COOLDOWN_SITE, { domain: 'fun.test' }, 2);
  await send(DELETE_COOLDOWN_SITE, { domain: 'docs.example.com' }, 2);
  await send(DELETE_RULE, { ruleId: 'rule-1' }, 3);

  adapter.browserSessionId = 'restarted';
  const restarted = createTracker(adapter);
  await restarted.initialize(now + WEEK_MS - 1);
  assert.deepEqual(adapter.record.state.weeklyBlock, { domains, excludedDomains, endsAtMs: now + WEEK_MS });
  const [rule] = (await adapter.getDynamicRules()).filter((rule) => rule.action.redirect.url.includes('weekly%3A'));
  assert.deepEqual(rule.condition.excludedRequestDomains, excludedDomains);
  await restarted.handleAlarm({ name: 'entertainment-transition' }, now + WEEK_MS);
  assert.equal(adapter.record.state.weeklyBlock, null);
  assert.equal((await adapter.getDynamicRules()).length, 0);
});

test('an active weekly block saved before the update exempts the current 15/10 list', async () => {
  const now = new Date(2026, 9, 6, 12).getTime();
  const initial = baseRecord();
  initial.state.cooldownSites = [{ domain: 'fun.test' }, { domain: 'docs.example.com' }];
  initial.state.weeklyBlock = { domains: ['example.com', 'fun.test'], endsAtMs: now + WEEK_MS };
  const adapter = fakeAdapter(initial);
  await createTracker(adapter).initialize(now);
  assert.deepEqual(adapter.record.state.weeklyBlock, {
    domains: ['example.com'], excludedDomains: ['docs.example.com'], endsAtMs: now + WEEK_MS,
  });
});

test('nightly alarm blocks entertainment at 22:00 and 15/10 still runs through the night', async () => {
  const at = (day, hour, minute = 0) => new Date(2026, 9, day, hour, minute).getTime();
  const adapter = fakeAdapter();
  const tracker = createTracker(adapter);
  const alarm = { name: 'entertainment-transition' };
  await tracker.handleMessage({ type: ADD_COOLDOWN_SITE, payload: { domain: 'fun.test' } }, null, at(6, 21, 59));
  await tracker.handleMessage({ type: ADD_COOLDOWN_SITE, payload: { domain: 'docs.example.com' } }, null, at(6, 21, 59));
  adapter.tabs = [
    { id: 1, url: 'https://videos.example.com/' },
    { id: 2, url: 'https://fun.test/', active: false },
    { id: 3, url: 'https://unlisted.test/' },
    { id: 4, url: 'https://tools.docs.example.com/' },
  ];
  assert.equal(adapter.calls.entertainmentAlarm.when, at(6, 22));
  assert.equal((await adapter.getDynamicRules()).length, 0);

  await tracker.handleAlarm(alarm, at(6, 22));
  assert.deepEqual(adapter.calls.redirects.map(({ tabId }) => tabId), [1]);
  assert.match(adapter.calls.redirects[0].url, /nightly%3Aexample.com/);
  assert.equal((await adapter.getDynamicRules()).length, 1);
  assert.equal(adapter.calls.entertainmentAlarm.when, at(6, 22, 15));

  adapter.tabs = [{ id: 2, url: 'https://fun.test/', active: false }];
  await tracker.handleAlarm(alarm, at(6, 22, 15));
  assert.ok(adapter.calls.redirects.some(({ url }) => url.includes('cooldown%3Afun.test')));
  assert.equal(adapter.calls.entertainmentAlarm.when, at(6, 22, 25));
  adapter.tabs = [];
  await tracker.handleAlarm(alarm, at(6, 22, 25));
  assert.equal((await adapter.getDynamicRules()).length, 1);

  const restarted = createTracker(adapter);
  await restarted.initialize(at(6, 22, 26));
  assert.equal(adapter.calls.entertainmentAlarm.when, at(7, 7));
  await restarted.handleActivityEvent(at(7, 0));
  assert.equal(adapter.record.state.nightlyBlockEndsAtMs, at(7, 7));
  assert.equal((await adapter.getDynamicRules()).length, 1);

  await restarted.handleAlarm(alarm, at(7, 7));
  assert.equal((await adapter.getDynamicRules()).length, 0);
  assert.equal(adapter.record.state.nightlyBlockEndsAtMs, null);
  assert.equal(adapter.calls.entertainmentAlarm.when, at(7, 22));
});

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

test('date change accrues the current-day portion and prevents a fresh session during the night', async () => {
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
  assert.equal(adapter.record.session, null);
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
  }, null, new Date(2026, 9, 6, 12).getTime());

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
  }, null, new Date(2026, 9, 6, 12).getTime());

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

test('second exhaustion redirects all configured tabs and survives restart until the next day', async () => {
  const start = new Date(2026, 9, 6, 10).getTime();
  const initial = baseRecord();
  initial.state.rules = [
    { ...initial.state.rules[0], usedSeconds: 590 },
    { id: 'two', domain: 'two.test', limitSeconds: 600, usedSeconds: 600, pending: null },
    { id: 'three', domain: 'three.test', limitSeconds: 600, usedSeconds: 120, pending: null },
  ];
  const adapter = fakeAdapter(initial);
  adapter.tabs = [{ id: 30, url: 'https://sub.three.test/' }, { id: 40, url: 'https://unlisted.test/' }];
  const tracker = createTracker(adapter);
  await tracker.handleActivityEvent(start);
  assert.equal(adapter.calls.redirects.length, 0);
  await tracker.handleActivityEvent(start + 10_000);
  assert.deepEqual(adapter.calls.redirects, [
    { tabId: 30, url: 'chrome-extension://test/src/ui/blocked.html?rule=three' },
  ]);
  adapter.context = { focused: true, windowType: 'normal', url: 'https://three.test/' };
  await createTracker(adapter).initialize(start + 20_000);
  assert.equal(adapter.record.session, null);
  assert.equal(adapter.record.state.rules[2].usedSeconds, 120);
  await tracker.handleActivityEvent(new Date(2026, 9, 7, 0, 0, 1).getTime());
  assert.equal(adapter.record.state.rules[2].usedSeconds, 0);
  assert.equal(adapter.record.session, null);
  await tracker.handleAlarm({ name: 'entertainment-transition' }, new Date(2026, 9, 7, 7).getTime());
  assert.equal(adapter.record.session.ruleId, 'three');
});

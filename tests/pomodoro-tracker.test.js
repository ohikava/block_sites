import test from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import { createTracker } from '../src/background/service-worker.js';
import { createState } from '../src/core/state.js';
import { recordWorkStart, readStatistics, decodeDatabase } from '../src/shared/statistics.js';
const SQL = await initSqlJs();

function adapter() {
  let record = { state: { ...createState('2026-11-09'), musicSites: [{ id: 'music', domain: 'music.test' }] }, session: null };
  let rules = [];
  return {
    sounds: [], redirects: [], alarms: [], failDnr: false, failSave: false,
    get record() { return structuredClone(record); },
    loadRecord: async () => structuredClone(record),
    async saveRecord(next) { if (this.failSave) throw new Error('disk full'); record = structuredClone(next); },
    getActiveContext: async () => ({ focused: true, windowType: 'normal', url: 'https://music.test/' }),
    getBrowserSessionId: async () => 'session',
    getTabs: async () => [{ id: 1, url: 'https://music.test/' }],
    async redirectTab(id, url) { this.redirects.push({ id, url }); },
    getDynamicRules: async () => rules,
    async updateDynamicRules(diff) {
      if (this.failDnr) { this.failDnr = false; throw new Error('DNR failed'); }
      rules = rules.filter((rule) => !diff.removeRuleIds.includes(rule.id)).concat(diff.addRules);
    },
    getURL: (path) => `chrome-extension://test/${path}`,
    newId: () => crypto.randomUUID(),
    recordWorkStart: async (value, start) => recordWorkStart(SQL, value, start),
    getStatistics: async (value) => readStatistics(SQL, value),
    async schedulePomodoro(when) { this.alarms.push(when); },
    async playCompletion(mode) { this.sounds.push(mode); },
  };
}
const now = new Date(2026, 10, 9, 10).getTime();

test('work starts persist real SQLite and restarting worker never double counts', async () => {
  const api = adapter(); const tracker = createTracker(api);
  assert.equal((await tracker.handleMessage({ type: 'START_POMODORO', payload: { mode: 'work' } }, null, now)).ok, true);
  assert.equal(api.redirects.length, 1);
  assert.equal(api.record.session, null);
  assert.equal(new TextDecoder().decode(decodeDatabase(api.record.statisticsDatabase).slice(0, 15)), 'SQLite format 3');
  await createTracker(api).handleMessage({ type: 'GET_STATE' }, null, now + 1000);
  assert.deepEqual(readStatistics(SQL, api.record).days, [{ date: '2026-11-09', count: 1 }]);
  const duplicate = await tracker.handleMessage({ type: 'START_POMODORO' }, null, now + 1000);
  assert.equal(duplicate.error.code, 'TIMER_RUNNING');
  await tracker.handleMessage({ type: 'STOP_POMODORO' }, null, now + 2000);
  await tracker.handleMessage({ type: 'START_POMODORO', payload: { mode: 'short' } }, null, now + 3000);
  assert.equal(readStatistics(SQL, api.record).days[0].count, 1);
});

test('completion alarms ring once and leave the next mode waiting for manual start', async () => {
  const api = adapter(); const tracker = createTracker(api);
  await tracker.handleMessage({ type: 'START_POMODORO', payload: { mode: 'work' } }, null, now);
  await tracker.handleAlarm({ name: 'pomodoro-transition' }, now + 3600000);
  assert.deepEqual(api.sounds, ['work']);
  assert.equal(api.record.state.pomodoro.mode, 'short');
  assert.equal(api.record.state.pomodoro.running, false);
  assert.equal(api.alarms.at(-1), null);
  await createTracker(api).handleActivityEvent(now + 3600100);
  assert.deepEqual(api.sounds, ['work']);
  await tracker.handleMessage({ type: 'START_POMODORO' }, null, now + 3601000);
  await tracker.handleAlarm({ name: 'pomodoro-transition' }, now + 4201000);
  assert.deepEqual(api.sounds, ['work', 'short']);
  assert.equal(api.record.state.pomodoro.mode, 'work');
  assert.equal(api.record.state.pomodoro.running, false);
});

test('DNR or storage failure never persists a work start without its timer', async () => {
  for (const failure of ['failDnr', 'failSave']) {
    const api = adapter(); api[failure] = true;
    const result = await createTracker(api).handleMessage({ type: 'START_POMODORO' }, null, now);
    assert.equal(result.ok, false);
    assert.equal(api.record.state.pomodoro, undefined);
    assert.deepEqual(readStatistics(SQL, api.record).days, []);
  }
});

test('SQLite history retains separate local dates and deduplicates event IDs', () => {
  let record = {};
  for (const [id, dateKey] of [['a', '2026-11-09'], ['a', '2026-11-09'], ['b', '2026-11-10']]) {
    record = recordWorkStart(SQL, record, { id, dateKey, startedAtMs: now });
  }
  assert.deepEqual(readStatistics(SQL, record).days, [{ date: '2026-11-09', count: 1 }, { date: '2026-11-10', count: 1 }]);
});


test('audio failure preserves completed timer and SQLite history', async () => {
  const api = adapter(); const tracker = createTracker(api);
  await tracker.handleMessage({ type: 'START_POMODORO' }, null, now);
  api.playCompletion = async () => { throw new Error('audio unavailable'); };
  const result = await tracker.handleAlarm({ name: 'pomodoro-transition' }, now + 3600000);
  assert.equal(result.ok, true);
  assert.equal(result.data.lastError.code, 'AUDIO_ERROR');
  assert.equal(api.record.state.pomodoro.running, false);
  assert.equal(api.record.state.pomodoro.mode, 'short');
  assert.equal(readStatistics(SQL, api.record).days[0].count, 1);
});

test('pause and resume survive restart without additional SQLite starts or completion sounds', async () => {
  const api = adapter(); let tracker = createTracker(api);
  await tracker.handleMessage({ type: 'START_POMODORO' }, null, now);
  let timestamp = now;
  for (let cycle = 0; cycle < 2; cycle++) {
    timestamp += 60_000;
    const paused = await tracker.handleMessage({ type: 'PAUSE_POMODORO' }, null, timestamp);
    assert.equal(paused.ok, true);
    const remaining = api.record.state.pomodoro.remainingMs;
    assert.equal(api.alarms.at(-1), null);
    tracker = createTracker(api);
    timestamp += 86_400_000;
    await tracker.handleAlarm({ name: 'pomodoro-transition' }, timestamp);
    assert.equal(api.record.state.pomodoro.remainingMs, remaining);
    assert.deepEqual(api.sounds, []);
    timestamp += 30_000;
    const resumed = await tracker.handleMessage({ type: 'RESUME_POMODORO' }, null, timestamp);
    assert.equal(resumed.ok, true);
    assert.equal(api.alarms.at(-1), timestamp + remaining);
    assert.equal(api.record.state.pomodoro.startedAtMs, now);
  }
  assert.deepEqual(readStatistics(SQL, api.record).days, [{ date: '2026-11-09', count: 1 }]);
  await tracker.handleAlarm({ name: 'pomodoro-transition' }, api.record.state.pomodoro.endsAtMs);
  assert.deepEqual(api.sounds, ['work']);
  assert.equal(api.record.state.pomodoro.running, false);
});

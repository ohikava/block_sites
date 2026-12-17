import test from 'node:test';
import assert from 'node:assert/strict';
import { changePomodoro, pomodoroState, reconcilePomodoro } from '../src/core/pomodoro.js';
import { changeMusicSites, findMusicSite } from '../src/core/music.js';
import { buildBlockingRules } from '../src/core/blocking.js';
import { createState, findMatchingRule, isDailyBlockActive, isRuleBlocked } from '../src/core/state.js';
import { activityModel } from '../src/ui/activity.js';

function start(state, mode, now) {
  const result = changePomodoro(state, 'START_POMODORO', { mode }, now);
  assert.equal(result.ok, true); return result.state;
}

test('defaults migrate existing state without changing daily rules', () => {
  assert.deepEqual(pomodoroState(createState('2026-11-09')).durations, { work: 60, short: 10, long: 20 });
});

test('all modes require manual starts and long break follows two finished short breaks', () => {
  let state = createState('2026-11-09'); let now = 1000;
  for (const expectedBreak of ['short', 'short', 'long']) {
    state = start(state, 'work', now);
    state = reconcilePomodoro(state, now += 60 * 60_000);
    assert.equal(state.pomodoro.mode, expectedBreak);
    assert.equal(state.pomodoro.running, false);
    state = start(state, expectedBreak, now);
    state = reconcilePomodoro(state, now += state.pomodoro.durations[expectedBreak] * 60_000);
    assert.equal(state.pomodoro.mode, 'work');
    assert.equal(state.pomodoro.running, false);
  }
  assert.equal(state.pomodoro.shortBreaks, 0);
});

test('restart after long downtime finishes only the running mode', () => {
  const started = start(createState('2026-11-09'), 'work', 1000);
  const state = reconcilePomodoro(started, 10 * 86_400_000);
  assert.equal(state.pomodoro.mode, 'short');
  assert.equal(state.pomodoro.running, false);
  assert.equal(state.pomodoro.shortBreaks, 0);
  assert.equal(state.pomodoro.completedMode, 'work');
  assert.equal(reconcilePomodoro(state, 20 * 86_400_000), state);
});

test('stopping does not produce completion, duplicate start fails, settings do not change current deadline', () => {
  const started = start(createState('2026-11-09'), 'work', 0);
  assert.equal(changePomodoro(started, 'START_POMODORO', {}, 100).code, 'TIMER_RUNNING');
  const changed = changePomodoro(started, 'SAVE_POMODORO', { durations: { work: 1, short: 2, long: 3 } }, 100).state;
  assert.equal(changed.pomodoro.endsAtMs, 3600000);
  const stopped = changePomodoro(changed, 'STOP_POMODORO', {}, 200).state;
  assert.equal(reconcilePomodoro(stopped, 9999999).pomodoro.completionId, undefined);
  for (const value of [0, -1, 1.5, 1441, NaN]) {
    assert.equal(changePomodoro(stopped, 'SAVE_POMODORO', { durations: { work: value, short: 10, long: 20 } }).ok, false);
  }
});

test('music subdomain bypasses parent limits and global blocks, but redirects during work', () => {
  let state = { ...createState('2026-11-09'), rules: [
    { id: 'video', domain: 'youtube.com', limitSeconds: 60, usedSeconds: 60 },
    { id: 'other', domain: 'other.test', limitSeconds: 60, usedSeconds: 60 },
  ] };
  state = changeMusicSites(state, 'ADD_MUSIC_SITE', { domain: 'https://music.youtube.com/watch' }, 'music').state;
  assert.equal(findMatchingRule(state, 'https://music.youtube.com/'), null);
  assert.equal(findMatchingRule(state, 'https://youtube.com/').id, 'video');
  assert.equal(findMusicSite(state, 'https://notmusic.youtube.com/'), null);
  assert.equal(isDailyBlockActive(state), true);
  let rules = buildBlockingRules(state, 'chrome-extension://test/blocked.html');
  assert.equal(rules.find((r) => r.priority === 2).action.type, 'allow');
  state = start(state, 'work', 0);
  rules = buildBlockingRules(state, 'chrome-extension://test/blocked.html');
  assert.equal(rules.find((r) => r.priority === 2).action.type, 'redirect');
  state = reconcilePomodoro(state, 3600000);
  assert.equal(buildBlockingRules(state, 'chrome-extension://test/blocked.html').find((r) => r.priority === 2).action.type, 'allow');
});

test('fully musical rules never count toward collective daily blocking', () => {
  const state = { ...createState('2026-11-09'), musicSites: [{ id: 'music', domain: 'music.test' }], rules: [
    { id: 'one', domain: 'music.test', limitSeconds: 60, usedSeconds: 60 },
    { id: 'two', domain: 'other.test', limitSeconds: 60, usedSeconds: 60 },
  ] };
  assert.equal(isDailyBlockActive(state), false);
  assert.equal(isRuleBlocked(state.rules[0], state), false);
});

test('activity calendar covers leap years, months, and Monday weeks with zero-filled days', () => {
  const days = [{ date: '2024-02-29', count: 5 }, { date: '2024-03-01', count: 2 }];
  const month = activityModel(days, 'month', '2024-02-12');
  assert.equal(month.cells.length, 29); assert.equal(month.total, 5); assert.equal(month.offset, 3);
  assert.equal(month.cells.at(-1).level, 4);
  const week = activityModel(days, 'week', '2024-03-01');
  assert.equal(week.start, '2024-02-26'); assert.equal(week.end, '2024-03-03'); assert.equal(week.total, 7);
  assert.equal(activityModel(days, 'year', '2024-12-31').cells.length, 366);
});

test('pause freezes every mode across downtime and resume preserves the same session', () => {
  for (const mode of ['work', 'short', 'long']) {
    const started = start(createState('2026-11-09'), mode, 1000);
    const paused = changePomodoro(started, 'PAUSE_POMODORO', {}, 61_000).state;
    const remaining = started.pomodoro.endsAtMs - 61_000;
    assert.equal(paused.pomodoro.paused, true);
    assert.equal(paused.pomodoro.remainingMs, remaining);
    assert.equal(paused.pomodoro.endsAtMs, null);
    assert.equal(reconcilePomodoro(paused, 99_000_000), paused);
    assert.equal(changePomodoro(paused, 'START_POMODORO', {}, 99_000_000).code, 'TIMER_PAUSED');
    const resumed = changePomodoro(structuredClone(paused), 'RESUME_POMODORO', {}, 99_000_000);
    assert.equal(resumed.workStarted, undefined);
    assert.equal(resumed.state.pomodoro.startedAtMs, 1000);
    assert.equal(resumed.state.pomodoro.endsAtMs, 99_000_000 + remaining);
    assert.equal(resumed.state.pomodoro.mode, mode);
    assert.equal(resumed.state.pomodoro.paused, false);
    assert.equal(reconcilePomodoro(resumed.state, 99_000_000 + remaining).pomodoro.completedMode, mode);
  }
});

test('stop discards pause and invalid pause or resume cannot create a session', () => {
  const state = createState('2026-11-09');
  assert.equal(changePomodoro(state, 'RESUME_POMODORO', {}, 0).code, 'TIMER_NOT_PAUSED');
  assert.equal(changePomodoro(state, 'PAUSE_POMODORO', {}, 0).code, 'TIMER_NOT_RUNNING');
  const paused = changePomodoro(start(state, 'work', 0), 'PAUSE_POMODORO', {}, 1000).state;
  const stopped = changePomodoro(paused, 'STOP_POMODORO', {}, 2000).state;
  assert.equal(stopped.pomodoro.paused, false);
  assert.equal(stopped.pomodoro.remainingMs, null);
  assert.equal(changePomodoro(stopped, 'RESUME_POMODORO', {}, 3000).ok, false);
  assert.equal(changePomodoro(stopped, 'START_POMODORO', {}, 3000).workStarted, true);
});

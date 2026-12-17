export const DEFAULT_DURATIONS = { work: 60, short: 10, long: 20 };
export const MODE_LABELS = { work: 'Работа', short: 'Короткий перерыв', long: 'Длинный перерыв' };

export function pomodoroState(state) {
  return state.pomodoro ?? {
    durations: { ...DEFAULT_DURATIONS }, mode: 'work', running: false,
    endsAtMs: null, shortBreaks: 0, paused: false, remainingMs: null,
  };
}

export function reconcilePomodoro(state, nowMs) {
  const timer = pomodoroState(state);
  if (!timer.running || nowMs < timer.endsAtMs) return state;
  const mode = timer.mode === 'work' ? (timer.shortBreaks >= 2 ? 'long' : 'short') : 'work';
  return {
    ...state,
    pomodoro: {
      ...timer, mode, running: false, endsAtMs: null,
      shortBreaks: timer.mode === 'short' ? Math.min(2, timer.shortBreaks + 1)
        : timer.mode === 'long' ? 0 : timer.shortBreaks,
      completedAtMs: timer.endsAtMs,
      completedMode: timer.mode,
      completionId: `${timer.startedAtMs}:${timer.endsAtMs}:${timer.mode}`,
    },
  };
}

export function changePomodoro(state, command, payload, nowMs) {
  const timer = pomodoroState(state);
  if (command === 'SAVE_POMODORO') {
    const durations = payload?.durations;
    if (!durations || Object.keys(DEFAULT_DURATIONS).some((mode) =>
      !Number.isInteger(durations[mode]) || durations[mode] < 1 || durations[mode] > 1440)) {
      return { ok: false, code: 'INVALID_DURATION' };
    }
    return { ok: true, state: { ...state, pomodoro: { ...timer, durations: { ...durations } } } };
  }
  if (command === 'PAUSE_POMODORO') {
    if (!timer.running) return { ok: false, code: 'TIMER_NOT_RUNNING' };
    return { ok: true, state: { ...state, pomodoro: {
      ...timer, running: false, paused: true,
      remainingMs: Math.max(0, timer.endsAtMs - nowMs), endsAtMs: null,
    } } };
  }
  if (command === 'RESUME_POMODORO') {
    if (!timer.paused) return { ok: false, code: 'TIMER_NOT_PAUSED' };
    return { ok: true, state: { ...state, pomodoro: {
      ...timer, running: true, paused: false,
      endsAtMs: nowMs + timer.remainingMs, remainingMs: null,
    } } };
  }
  if (command === 'STOP_POMODORO') {
    return { ok: true, state: { ...state, pomodoro: { ...timer, running: false, paused: false, remainingMs: null, endsAtMs: null } } };
  }
  const mode = payload?.mode ?? timer.mode;
  if (!(mode in DEFAULT_DURATIONS) || !Object.hasOwn(DEFAULT_DURATIONS, mode)) return { ok: false, code: 'INVALID_MODE' };
  if (timer.running) return { ok: false, code: 'TIMER_RUNNING' };
  if (timer.paused) return { ok: false, code: 'TIMER_PAUSED' };
  return {
    ok: true, workStarted: mode === 'work',
    state: { ...state, pomodoro: { ...timer, mode, running: true, paused: false, remainingMs: null, startedAtMs: nowMs, endsAtMs: nowMs + timer.durations[mode] * 60_000 } },
  };
}

export function isWorking(state) {
  const timer = pomodoroState(state);
  return timer.running && timer.mode === 'work';
}

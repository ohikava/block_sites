import { changePomodoro, pomodoroState, reconcilePomodoro } from '../core/pomodoro.js';
import { changeMusicSites, findMusicBlock } from '../core/music.js';
import { buildBlockingRules, diffBlockingRules } from '../core/blocking.js';
import {
  addCooldownSite,
  cooldownSites,
  deleteCooldownSite,
  entertainmentDeadline,
  entertainmentRules,
  findEntertainmentBlock,
  reconcileEntertainment,
  startWeeklyBlock,
} from '../core/entertainment.js';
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
} from '../core/state.js';
import { createChromeAdapter } from '../shared/chrome-api.js';
import {
  START_POMODORO, STOP_POMODORO, SAVE_POMODORO, PAUSE_POMODORO, RESUME_POMODORO,
  ADD_MUSIC_SITE, DELETE_MUSIC_SITE, GET_STATISTICS, EXPORT_STATISTICS,
  ADD_RULE,
  DELETE_RULE,
  EDIT_RULE,
  GET_STATE,
  ADD_COOLDOWN_SITE, DELETE_COOLDOWN_SITE, START_WEEKLY_BLOCK,
  failure,
  success,
} from '../shared/messages.js';

const CHECKPOINT_ALARM = 'usage-checkpoint';
const ENTERTAINMENT_ALARM = 'entertainment-transition';
const MAX_TRUSTED_CHECKPOINT_GAP_MS = 2 * 60_000;
const VK_FEED_URL = /^https?:\/\/(?:[^/@]+@)?(?:www\.)?vk\.ru\.?(?::[0-9]+)?\/feed\/?(?:[?#]|$)/i;
const VK_MESSAGES_URL = 'https://vk.ru/im';

function newRecord(nowMs) {
  return {
    state: createState(localDateKey(nowMs)),
    session: null,
    lastError: null,
  };
}

function errorRecord(record, code, message, nowMs) {
  return {
    ...record,
    lastError: { code, message, occurredAtMs: nowMs },
  };
}

function publicData(record) {
  return { state: record.state, lastError: record.lastError };
}

export function createTracker(adapter) {
  let queue = Promise.resolve();

  function enqueue(work) {
    const run = queue.then(work, work);
    queue = run.catch(() => undefined);
    return run;
  }

  async function load(nowMs) {
    return (await adapter.loadRecord()) ?? newRecord(nowMs);
  }

  async function syncDnr(record) {
    const current = await adapter.getDynamicRules();
    const desired = buildBlockingRules(
      record.state,
      adapter.getURL('src/ui/blocked.html'),
    );
    const diff = diffBlockingRules(current, desired);
    if (diff.removeRuleIds.length || diff.addRules.length) {
      await adapter.updateDynamicRules(diff);
    }
  }

  async function redirectTabs(record) {
    let tabs;
    try {
      tabs = await adapter.getTabs();
    } catch {
      return;
    }
    const blockedPage = adapter.getURL('src/ui/blocked.html');
    const restrictions = entertainmentRules(record.state);
    const redirects = [];
    for (const tab of tabs) {
      if (!Number.isInteger(tab.id) || !tab.url) continue;
      if (tab.pendingUrl && tab.pendingUrl !== tab.url) continue;
      const forced = findEntertainmentBlock(restrictions, tab.url) ?? findMusicBlock(record.state, tab.url);
      const rule = forced ?? findMatchingRule(record.state, tab.url);
      let destination;
      if (rule && (forced || isRuleBlocked(rule, record.state))) {
        const url = new URL(blockedPage);
        url.searchParams.set('rule', rule.id);
        destination = url.href;
      } else if (VK_FEED_URL.test(tab.url)) {
        destination = VK_MESSAGES_URL;
      }
      if (destination) redirects.push(adapter.redirectTab(tab.id, destination).catch(() => undefined));
    }
    await Promise.all(redirects);
  }

  async function refreshEntertainment(state, browserSessionId, nowMs) {
    const tabs = cooldownSites(state).length ? await adapter.getTabs() : [];
    return reconcileEntertainment(state, tabs, browserSessionId, nowMs);
  }

  async function refreshActivity(record, nowMs) {
    const browserSessionId = await adapter.getBrowserSessionId();
    const previousDate = record.state.dateKey;
    let state = reconcilePomodoro(reconcileDate(record.state, nowMs), nowMs);
    state = await refreshEntertainment(state, browserSessionId, nowMs);
    const rolledOver = previousDate !== state.dateKey;

    if (record.session) {
      const gapMs = nowMs - record.session.checkpointAtMs;
      const trustedGap =
        record.session.browserSessionId === browserSessionId &&
        gapMs >= 0 &&
        gapMs <= MAX_TRUSTED_CHECKPOINT_GAP_MS;
      if (trustedGap) {
        const localDayStartMs = new Date(nowMs).setHours(0, 0, 0, 0);
        const attributableMs = rolledOver
          ? nowMs - Math.max(record.session.checkpointAtMs, localDayStartMs)
          : gapMs;
        state = accrueUsage(state, record.session.ruleId, attributableMs);
      }
    }

    const context = await adapter.getActiveContext();
    const rule =
      context.focused && context.windowType === 'normal' && context.url
        ? findMatchingRule(state, context.url)
        : null;
    const eligible = rule && !isRuleBlocked(rule, state) &&
      !findEntertainmentBlock(entertainmentRules(state), context.url);
    const sameSession = eligible && record.session?.ruleId === rule.id && !rolledOver;
    const session = eligible
      ? {
          ruleId: rule.id,
          startedAtMs: sameSession ? record.session.startedAtMs : nowMs,
          checkpointAtMs: nowMs,
          browserSessionId,
        }
      : null;

    return { ...record, state, session };
  }

  async function recomputeSession(record, nowMs) {
    const browserSessionId = await adapter.getBrowserSessionId();
    const context = await adapter.getActiveContext();
    const rule =
      context.focused && context.windowType === 'normal' && context.url
        ? findMatchingRule(record.state, context.url)
        : null;
    if (!rule || isRuleBlocked(rule, record.state) ||
      findEntertainmentBlock(entertainmentRules(record.state), context.url)) {
      return { ...record, session: null };
    }

    const continuing = record.session?.ruleId === rule.id;
    return {
      ...record,
      session: {
        ruleId: rule.id,
        startedAtMs: continuing ? record.session.startedAtMs : nowMs,
        checkpointAtMs: nowMs,
        browserSessionId,
      },
    };
  }

  async function syncSchedules(state, nowMs) {
    const timer = pomodoroState(state);
    if (adapter.schedulePomodoro) await adapter.schedulePomodoro(timer.running ? timer.endsAtMs : null);
    if (adapter.scheduleEntertainment) await adapter.scheduleEntertainment(ENTERTAINMENT_ALARM, entertainmentDeadline(state, nowMs));
  }

  async function persist(previous, desired, nowMs) {
    const next = { ...desired, lastError: null };
    try {
      await adapter.saveRecord(next);
    } catch (error) {
      return failure('STORAGE_ERROR', error.message || undefined);
    }

    try {
      await syncDnr(next);
      await syncSchedules(next.state, nowMs);
      await redirectTabs(next);

    } catch (error) {
      const rolledBack = errorRecord(
        previous,
        'DNR_ERROR',
        error.message || 'Не удалось обновить блокировку браузера.',
        nowMs,
      );
      try {
        await adapter.saveRecord(rolledBack);
      } catch {
        return failure('STORAGE_ERROR');
      }
      try {
        await syncDnr(previous);
        await syncSchedules(previous.state, nowMs);
      } catch {
        // The persistent error remains visible and the next event retries reconciliation.
      }
      return failure('DNR_ERROR', rolledBack.lastError.message);
    }
    const timer = pomodoroState(next.state);
    if (timer.completionId && timer.completionId !== pomodoroState(previous.state).completionId && adapter.playCompletion) {
      try { await adapter.playCompletion(timer.completedMode, timer.completionId); }
      catch (error) {
        next.lastError = { code: 'AUDIO_ERROR', message: error.message, occurredAtMs: nowMs };
        try { await adapter.saveRecord(next); } catch { /* Audio errors must not undo a completed timer. */ }
      }
    }
    return success(publicData(next));
  }

  async function activity(nowMs) {
    const previous = await load(nowMs);
    const desired = await refreshActivity(previous, nowMs);
    return persist(previous, desired, nowMs);
  }

  return {
    handleActivityEvent(nowMs = Date.now()) {
      return enqueue(() => activity(nowMs));
    },

    handleAlarm(alarm, nowMs = Date.now()) {
      if (![CHECKPOINT_ALARM, 'pomodoro-transition', ENTERTAINMENT_ALARM].includes(alarm?.name)) return Promise.resolve();
      return enqueue(() => activity(nowMs));
    },

    handleMessage(message, _sender, nowMs = Date.now()) {
      return enqueue(async () => {
        const previous = await load(nowMs);
        const current = await refreshActivity(previous, nowMs);

        if (message?.type === GET_STATE) {
          return persist(previous, current, nowMs);
        }

        if (message?.type === GET_STATISTICS || message?.type === EXPORT_STATISTICS) {
          const saved = await persist(previous, current, nowMs);
          if (!saved.ok) return saved;
          return success(message.type === GET_STATISTICS
            ? await adapter.getStatistics(current)
            : { database: current.statisticsDatabase ?? await adapter.emptyStatisticsDatabase() });
        }

        let mutation;
        if ([START_POMODORO, STOP_POMODORO, SAVE_POMODORO, PAUSE_POMODORO, RESUME_POMODORO].includes(message?.type)) {
          mutation = changePomodoro(current.state, message.type, message.payload, nowMs);
        } else if ([ADD_MUSIC_SITE, DELETE_MUSIC_SITE].includes(message?.type)) {
          mutation = changeMusicSites(current.state, message.type, message.payload, adapter.newId());
        } else if (message?.type === ADD_RULE) {
          mutation = addRule(current.state, {
            id: message.payload?.id ?? adapter.newId(),
            domain: message.payload?.domain,
            limitSeconds: message.payload?.limitSeconds,
          });
        } else if (message?.type === EDIT_RULE) {
          mutation = editRule(current.state, message.payload?.ruleId, {
            domain: message.payload?.domain,
            limitSeconds: message.payload?.limitSeconds,
          });
        } else if (message?.type === DELETE_RULE) {
          mutation = deleteRule(current.state, message.payload?.ruleId);
        } else if (message?.type === ADD_COOLDOWN_SITE) {
          mutation = addCooldownSite(current.state, message.payload?.domain);
          if (mutation.ok) {
            mutation.state = await refreshEntertainment(mutation.state, await adapter.getBrowserSessionId(), nowMs);
          }
        } else if (message?.type === DELETE_COOLDOWN_SITE) {
          mutation = deleteCooldownSite(current.state, message.payload?.domain);
        } else if (message?.type === START_WEEKLY_BLOCK) {
          mutation = startWeeklyBlock(current.state, nowMs, message.payload);
        } else {
          return failure('UNKNOWN_COMMAND');
        }

        if (!mutation.ok) return failure(mutation.code);
        let desired = await recomputeSession({ ...current, state: mutation.state }, nowMs);
        if (mutation.workStarted) {
          try {
            desired = await adapter.recordWorkStart(desired, { id: adapter.newId(), startedAtMs: nowMs, dateKey: localDateKey(nowMs) });
          } catch (error) { return failure('STORAGE_ERROR', error.message); }
        }
        return persist(previous, desired, nowMs);
      }).catch((error) => failure('INTERNAL_ERROR', error.message));
    },

    initialize(nowMs = Date.now()) {
      return enqueue(async () => {
        await adapter.createAlarm(CHECKPOINT_ALARM, { periodInMinutes: 1 });
        return activity(nowMs);
      });
    },
  };
}

function registerChromeWorker(chromeApi) {
  const tracker = createTracker(createChromeAdapter(chromeApi));
  const activity = () => void tracker.handleActivityEvent();

  chromeApi.runtime.onInstalled.addListener(() => void tracker.initialize());
  chromeApi.runtime.onStartup.addListener(() => void tracker.initialize());
  chromeApi.tabs.onActivated.addListener(activity);
  chromeApi.tabs.onCreated.addListener(activity);
  chromeApi.tabs.onRemoved.addListener(activity);
  chromeApi.tabs.onReplaced.addListener(activity);
  chromeApi.tabs.onUpdated.addListener((_tabId, changeInfo) => {
    if (changeInfo.url || changeInfo.status) activity();
  });
  chromeApi.windows.onFocusChanged.addListener(activity);
  chromeApi.alarms.onAlarm.addListener((alarm) => void tracker.handleAlarm(alarm));
  chromeApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.target === 'pomodoro-audio') return false;
    tracker.handleMessage(message, sender).then(sendResponse);
    return true;
  });

  void tracker.initialize();
}

if (globalThis.chrome?.runtime?.id) {
  registerChromeWorker(globalThis.chrome);
}

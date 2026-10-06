import { buildBlockingRules, diffBlockingRules } from '../core/blocking.js';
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
  ADD_RULE,
  DELETE_RULE,
  EDIT_RULE,
  GET_STATE,
  failure,
  success,
} from '../shared/messages.js';

const CHECKPOINT_ALARM = 'usage-checkpoint';
const MAX_TRUSTED_CHECKPOINT_GAP_MS = 2 * 60_000;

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

  async function redirectBlockedTabs(record) {
    let tabs;
    try {
      tabs = await adapter.getTabs();
    } catch {
      return;
    }
    const blockedPage = adapter.getURL('src/ui/blocked.html');
    const redirects = [];
    for (const tab of tabs) {
      if (!Number.isInteger(tab.id) || !tab.url) continue;
      const rule = findMatchingRule(record.state, tab.url);
      if (!rule || !isRuleBlocked(rule)) continue;
      const url = new URL(blockedPage);
      url.searchParams.set('rule', rule.id);
      redirects.push(adapter.redirectTab(tab.id, url.href).catch(() => undefined));
    }
    await Promise.all(redirects);
  }

  async function refreshActivity(record, nowMs) {
    const browserSessionId = await adapter.getBrowserSessionId();
    const previousDate = record.state.dateKey;
    let state = reconcileDate(record.state, nowMs);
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
    const eligible = rule && !isRuleBlocked(rule);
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
    if (!rule || isRuleBlocked(rule)) return { ...record, session: null };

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

  async function persist(previous, desired, nowMs) {
    const next = { ...desired, lastError: null };
    try {
      await adapter.saveRecord(next);
    } catch (error) {
      return failure('STORAGE_ERROR', error.message || undefined);
    }

    try {
      await syncDnr(next);
      await redirectBlockedTabs(next);
      return success(publicData(next));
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
      } catch {
        // The persistent error remains visible and the next event retries reconciliation.
      }
      return failure('DNR_ERROR', rolledBack.lastError.message);
    }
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
      if (alarm?.name !== CHECKPOINT_ALARM) return Promise.resolve();
      return enqueue(() => activity(nowMs));
    },

    handleMessage(message, _sender, nowMs = Date.now()) {
      return enqueue(async () => {
        const previous = await load(nowMs);
        const current = await refreshActivity(previous, nowMs);

        if (message?.type === GET_STATE) {
          return persist(previous, current, nowMs);
        }

        let mutation;
        if (message?.type === ADD_RULE) {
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
        } else {
          return failure('UNKNOWN_COMMAND');
        }

        if (!mutation.ok) return failure(mutation.code);
        const desired = await recomputeSession({ ...current, state: mutation.state }, nowMs);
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
  chromeApi.tabs.onUpdated.addListener((_tabId, changeInfo) => {
    if (changeInfo.url || changeInfo.status) activity();
  });
  chromeApi.windows.onFocusChanged.addListener(activity);
  chromeApi.alarms.onAlarm.addListener((alarm) => void tracker.handleAlarm(alarm));
  chromeApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
    tracker.handleMessage(message, sender).then(sendResponse);
    return true;
  });

  void tracker.initialize();
}

if (globalThis.chrome?.runtime?.id) {
  registerChromeWorker(globalThis.chrome);
}

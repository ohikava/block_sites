import initSqlJs from '../vendor/sql-wasm.js';
import { encodeDatabase, openStatistics, readStatistics, recordWorkStart } from './statistics.js';

const STORAGE_KEY = 'siteTimeLimiter';
const BROWSER_SESSION_KEY = 'siteTimeLimiterBrowserSession';

export function createChromeAdapter(chromeApi) {
  let sqlPromise;
  let creatingAudio;
  function sqlite() {
    if (!sqlPromise) {
      sqlPromise = fetch(chromeApi.runtime.getURL('src/vendor/sql-wasm.wasm'))
        .then((response) => {
          if (!response.ok) throw new Error('Не удалось загрузить SQLite.');
          return response.arrayBuffer();
        })
        .then((wasmBinary) => initSqlJs({ wasmBinary }));
      sqlPromise.catch(() => { sqlPromise = null; });
    }
    return sqlPromise;
  }
  return {
    async playCompletion(mode, completionId) {
      const url = chromeApi.runtime.getURL('src/audio/offscreen.html');
      const contexts = await chromeApi.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
      if (!contexts.length) {
        if (!creatingAudio) {
          creatingAudio = chromeApi.offscreen.createDocument({
            url: 'src/audio/offscreen.html', reasons: ['AUDIO_PLAYBACK'],
            justification: 'Звуковой сигнал об окончании работы или перерыва Pomodoro.',
          });
        }
        try { await creatingAudio; } finally { creatingAudio = null; }
      }
      const response = await chromeApi.runtime.sendMessage({ target: 'pomodoro-audio', mode, completionId });
      if (!response?.ok) throw new Error(response?.error ?? 'Не удалось воспроизвести сигнал.');
    },

    async recordWorkStart(record, start) {
      return recordWorkStart(await sqlite(), record, start);
    },

    async getStatistics(record) {
      return readStatistics(await sqlite(), record);
    },

    async emptyStatisticsDatabase() {
      const db = openStatistics(await sqlite());
      try { return encodeDatabase(db.export()); } finally { db.close(); }
    },

    async schedulePomodoro(endsAtMs) {
      if (endsAtMs) await chromeApi.alarms.create('pomodoro-transition', { when: endsAtMs });
      else await chromeApi.alarms.clear('pomodoro-transition');
    },

    async scheduleEntertainment(name, when) {
      if (when === null) await chromeApi.alarms.clear(name);
      else if ((await chromeApi.alarms.get(name))?.scheduledTime !== when) {
        await chromeApi.alarms.create(name, { when });
      }
    },
    async loadRecord() {
      const stored = await chromeApi.storage.local.get(STORAGE_KEY);
      return stored[STORAGE_KEY] ?? null;
    },

    async saveRecord(record) {
      await chromeApi.storage.local.set({ [STORAGE_KEY]: record });
    },

    async getActiveContext() {
      const window = await chromeApi.windows.getLastFocused();
      if (!window?.focused) {
        return { focused: false, windowType: window?.type ?? null, url: null };
      }
      const [tab] = await chromeApi.tabs.query({ active: true, windowId: window.id });
      return { focused: true, windowType: window.type, url: tab?.url ?? null };
    },

    async getBrowserSessionId() {
      const stored = await chromeApi.storage.session.get(BROWSER_SESSION_KEY);
      if (stored[BROWSER_SESSION_KEY]) return stored[BROWSER_SESSION_KEY];
      const id = crypto.randomUUID();
      await chromeApi.storage.session.set({ [BROWSER_SESSION_KEY]: id });
      return id;
    },

    getTabs() {
      return chromeApi.tabs.query({});
    },

    async redirectTab(tabId, url) {
      await chromeApi.tabs.update(tabId, { url });
    },

    getDynamicRules() {
      return chromeApi.declarativeNetRequest.getDynamicRules();
    },

    updateDynamicRules(diff) {
      return chromeApi.declarativeNetRequest.updateDynamicRules(diff);
    },

    getURL(path) {
      return chromeApi.runtime.getURL(path);
    },

    async createAlarm(name, info) {
      await chromeApi.alarms.create(name, info);
    },

    newId() {
      return crypto.randomUUID();
    },
  };
}

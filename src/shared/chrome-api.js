const STORAGE_KEY = 'siteTimeLimiter';
const BROWSER_SESSION_KEY = 'siteTimeLimiterBrowserSession';

export function createChromeAdapter(chromeApi) {
  return {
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

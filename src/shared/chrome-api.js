const STORAGE_KEY = 'siteTimeLimiter';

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

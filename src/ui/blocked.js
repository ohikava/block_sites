import { GET_STATE } from '../shared/messages.js';
import { formatDuration, formatEffectiveDate } from './format.js';

const FALLBACK = {
  found: false,
  domain: null,
  title: 'Доступ к сайту ограничен',
  allowanceLabel: 'Дневной лимит исчерпан.',
  unlockLabel: 'Доступ вернётся в начале следующего дня.',
  hasBypass: false,
};

export function blockedViewModel(state, ruleId, nowMs) {
  const rule = ruleId ? state.rules.find((item) => item.id === ruleId) : null;
  if (!rule) return { ...FALLBACK };

  const now = new Date(nowMs);
  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const key = [nextMidnight.getFullYear(), nextMidnight.getMonth() + 1, nextMidnight.getDate()]
    .map((part, index) => (index ? String(part).padStart(2, '0') : String(part)))
    .join('-');
  return {
    found: true,
    domain: rule.domain,
    title: 'Лимит на сегодня исчерпан',
    allowanceLabel: `Дневной лимит: ${formatDuration(rule.limitSeconds)}`,
    unlockLabel: `Доступ вернётся ${formatEffectiveDate(key)} в 00:00`,
    hasBypass: false,
  };
}

async function startBlockedPage(document, chromeApi, location) {
  const response = await chromeApi.runtime.sendMessage({ type: GET_STATE });
  const ruleId = new URLSearchParams(location.search).get('rule');
  const model = response.ok
    ? blockedViewModel(response.data.state, ruleId, Date.now())
    : { ...FALLBACK };

  document.querySelector('#title').textContent = model.title;
  document.querySelector('#domain').textContent = model.domain ?? 'Этот сайт';
  document.querySelector('#allowance').textContent = model.allowanceLabel;
  document.querySelector('#unlock').textContent = model.unlockLabel;
}

if (globalThis.document && globalThis.chrome?.runtime) {
  void startBlockedPage(globalThis.document, globalThis.chrome, globalThis.location);
}

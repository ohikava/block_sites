import { pomodoroState } from '../core/pomodoro.js';
import { findMusicBlock } from '../core/music.js';
import { entertainmentRules, findEntertainmentBlock, SHORTS_ID } from '../core/entertainment.js';
import { findMatchingRule, isDailyBlockActive, isRuleBlocked } from '../core/state.js';
import { GET_STATE } from '../shared/messages.js';
import { formatDeadline, formatDuration, formatEffectiveDate } from './format.js';

const FALLBACK = {
  found: false,
  domain: null,
  title: 'Доступ к сайту ограничен',
  allowanceLabel: 'Дневной лимит исчерпан.',
  unlockLabel: 'Доступ вернётся в начале следующего дня.',
  hasBypass: false,
};

const TIMED_BLOCK_LABELS = {
  weekly: ['Развлечения заблокированы на неделю', 'Блокировка действует 7 суток.'],
  nightly: ['Ночная блокировка развлечений', 'Развлекательные сайты закрыты с 22:00 до 07:00.'],
  cooldown: ['Пора сделать перерыв', 'Сайт был открыт 15 минут подряд.'],
};

export function blockedViewModel(state, ruleId, nowMs) {
  if (ruleId === SHORTS_ID) {
    return { found: true, domain: 'YouTube Shorts', title: 'YouTube Shorts заблокирован',
      allowanceLabel: 'Заблокированы лента и отдельные ролики Shorts.',
      unlockLabel: 'Блокировка действует постоянно.', hasBypass: false };
  }
  if (!state) return { ...FALLBACK };
  const [kind, domain] = ruleId?.split(':', 2) ?? [];
  if (domain && Object.hasOwn(TIMED_BLOCK_LABELS, kind)) {
    const url = `https://${domain}/`;
    const active = findEntertainmentBlock(entertainmentRules(state), url);
    if (active?.endsAtMs) {
      const [title, allowanceLabel] = TIMED_BLOCK_LABELS[active.id.split(':', 1)[0]];
      return { found: true, domain, title, allowanceLabel,
        unlockLabel: `Блокировка закончится ${formatDeadline(active.endsAtMs)}.`, hasBypass: false };
    }
    const rule = findMatchingRule(state, url);
    if (rule && isRuleBlocked(rule, state)) return blockedViewModel(state, rule.id, nowMs);
    const music = findMusicBlock(state, url);
    if (music) return blockedViewModel(state, music.id, nowMs);
    const validDomain = /^[a-z\d.-]+$/i.test(domain);
    return { found: true, domain, title: 'Доступ восстановлен', allowanceLabel: '', unlockLabel: '',
      returnUrl: validDomain ? url : null, hasBypass: false };
  }
  if (ruleId?.startsWith('music:')) {
    const site = (state.musicSites ?? []).find((item) => `music:${item.id}` === ruleId);
    if (site) {
      const timer = pomodoroState(state);
      const working = timer.running && timer.mode === 'work' && timer.endsAtMs > nowMs;
      return { found: true, domain: site.domain,
        title: working ? 'Сейчас время работы' : 'Музыкальный сайт доступен',
        allowanceLabel: 'На музыкальные сайты дневной лимит не действует.',
        unlockLabel: working ? `Можно открыть после работы, в ${new Date(timer.endsAtMs).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}.` : 'Откройте сайт заново. Работа завершена.',
        hasBypass: false };
    }
  }
  const rule = ruleId ? state.rules.find((item) => item.id === ruleId) : null;
  if (!rule) return { ...FALLBACK };
  const dailyBlock = isDailyBlockActive(state);

  const now = new Date(nowMs);
  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const key = [nextMidnight.getFullYear(), nextMidnight.getMonth() + 1, nextMidnight.getDate()]
    .map((part, index) => (index ? String(part).padStart(2, '0') : String(part)))
    .join('-');
  return {
    found: true,
    domain: rule.domain,
    title: dailyBlock ? 'Все сайты заблокированы на сегодня' : 'Лимит на сегодня исчерпан',
    allowanceLabel: dailyBlock
      ? 'Два сайта исчерпали дневной лимит — остальные сайты из списка заблокированы до завтра.'
      : `Дневной лимит: ${formatDuration(rule.limitSeconds)}`,
    unlockLabel: `Доступ вернётся ${formatEffectiveDate(key)} в 00:00`,
    hasBypass: false,
  };
}

async function startBlockedPage(document, chromeApi, location) {
  const ruleId = new URLSearchParams(location.search).get('rule');
  function render(state) {
    const model = blockedViewModel(state, ruleId, Date.now());
    document.querySelector('#title').textContent = model.title;
    document.querySelector('#domain').textContent = model.domain ?? 'Этот сайт';
    document.querySelector('#allowance').textContent = model.allowanceLabel;
    document.querySelector('#unlock').textContent = model.unlockLabel;
    const link = document.querySelector('#return-site');
    const timer = state && pomodoroState(state);
    const musicAvailable = model.found && ruleId?.startsWith('music:') && !(timer?.running && timer.mode === 'work' && timer.endsAtMs > Date.now());
    const returnUrl = model.returnUrl ?? (musicAvailable ? `https://${model.domain}/` : null);
    link.hidden = !returnUrl;
    if (returnUrl) link.href = returnUrl;
  }
  if (ruleId === SHORTS_ID) render(null);
  const response = await chromeApi.runtime.sendMessage({ type: GET_STATE });
  render(response.ok ? response.data.state : null);
  chromeApi.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.siteTimeLimiter?.newValue) render(changes.siteTimeLimiter.newValue.state);
  });
}

if (globalThis.document && globalThis.chrome?.runtime) {
  void startBlockedPage(globalThis.document, globalThis.chrome, globalThis.location);
}

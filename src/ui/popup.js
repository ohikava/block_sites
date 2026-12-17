import { isMusicRule } from '../core/music.js';
import { isWorking } from '../core/pomodoro.js';
import { mountPomodoro } from './pomodoro.js';
import { configuredEntertainment, entertainmentRules, findEntertainmentBlock } from '../core/entertainment.js';
import { isRuleBlocked } from '../core/state.js';
import { GET_STATE, START_WEEKLY_BLOCK } from '../shared/messages.js';
import { formatDeadline, formatDuration, formatError } from './format.js';

export function popupViewModel(state) {
  if (!state.rules.length) {
    return {
      empty: true,
      emptyMessage: 'Добавьте первый сайт и задайте дневной лимит.',
      rules: [],
    };
  }

  const restrictions = entertainmentRules(state);
  return {
    empty: false,
    rules: [...state.rules]
      .sort((a, b) => a.domain.localeCompare(b.domain))
      .map((rule) => {
        const music = isMusicRule(state, rule);
        const blocked = Boolean(findEntertainmentBlock(restrictions, `https://${rule.domain}/`)) ||
          (music ? isWorking(state) : isRuleBlocked(rule, state));
        return {
          id: rule.id,
          domain: rule.domain,
          progress: music ? 0 : Math.min(100, Math.round((rule.usedSeconds / rule.limitSeconds) * 100)),
          usageLabel: music ? 'Музыкальный сайт · без дневного лимита' : `${formatDuration(rule.usedSeconds)} из ${formatDuration(rule.limitSeconds)}`,
          status: blocked ? 'Заблокирован' : 'Доступен',
          blocked,
        };
      }),
  };
}

async function startPopup(document, chromeApi) {
  mountPomodoro(document, chromeApi);
  const list = document.querySelector('#site-list');
  const empty = document.querySelector('#empty-state');
  const feedback = document.querySelector('#feedback');
  const weeklyStart = document.querySelector('#weekly-start');
  const weeklyStatus = document.querySelector('#weekly-status');
  const nightlyStatus = document.querySelector('#nightly-status');
  const confirmation = document.querySelector('#weekly-confirmation');
  const domainList = document.querySelector('#weekly-domains');
  const exceptions = document.querySelector('#weekly-exceptions');
  let currentState;
  let confirmedScope;
  let saving = false;
  document.querySelector('#open-options').addEventListener('click', () => {
    void chromeApi.runtime.openOptionsPage();
  });

  const response = await chromeApi.runtime.sendMessage({ type: GET_STATE });
  if (!response.ok) {
    feedback.textContent = response.error?.message || formatError(response.error?.code);
    return;
  }

  function render(state) {
    currentState = state;
    const hasDomains = configuredEntertainment(state).domains.length > 0;
    weeklyStart.disabled = saving || Boolean(state.weeklyBlock) || !hasDomains;
    weeklyStatus.textContent = state.weeklyBlock
      ? `Заблокировано до ${formatDeadline(state.weeklyBlock.endsAtMs)}`
      : hasDomains ? '' : 'Добавьте развлекательные сайты в дневные лимиты.';
    nightlyStatus.hidden = !hasDomains;
    nightlyStatus.textContent = state.nightlyBlockEndsAtMs
      ? 'Ночная блокировка действует до 07:00.'
      : 'Ночная блокировка с 22:00 до 07:00.';
    const model = popupViewModel(state);
    list.replaceChildren();
    empty.hidden = !model.empty;
    empty.textContent = model.emptyMessage ?? '';
    for (const rule of model.rules) {
      const item = document.createElement('li');
      item.className = `site${rule.blocked ? ' site--blocked' : ''}`;
      const heading = document.createElement('div');
      heading.className = 'site__heading';
      const domain = document.createElement('strong');
      domain.textContent = rule.domain;
      const status = document.createElement('span');
      status.textContent = rule.status;
      heading.append(domain, status);

      const progress = document.createElement('progress');
      progress.max = 100;
      progress.value = rule.progress;
      progress.setAttribute('aria-label', `${rule.domain}: использовано ${rule.progress}%`);
      const usage = document.createElement('p');
      usage.textContent = rule.usageLabel;
      item.append(heading, progress, usage);
      list.append(item);
    }

  }
  weeklyStart.addEventListener('click', () => {
    confirmedScope = configuredEntertainment(currentState);
    domainList.replaceChildren(...confirmedScope.domains.map((domain) => {
      const item = document.createElement('li');
      item.textContent = domain;
      return item;
    }));
    exceptions.hidden = !confirmedScope.excludedDomains.length;
    exceptions.textContent = `Исключения по списку 15/10 — ${confirmedScope.excludedDomains.join(', ')}.`;
    confirmation.returnValue = 'cancel';
    confirmation.showModal();
  });
  confirmation.addEventListener('close', async () => {
    if (confirmation.returnValue !== 'confirm') return;
    saving = true;
    weeklyStart.disabled = true;
    feedback.textContent = '';
    try {
      const result = await chromeApi.runtime.sendMessage({
        type: START_WEEKLY_BLOCK, payload: confirmedScope,
      });
      if (result.ok) currentState = result.data.state;
      else feedback.textContent = result.error?.message || formatError(result.error?.code);
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      saving = false;
      render(currentState);
    }
  });
  render(response.data.state);
  chromeApi.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.siteTimeLimiter?.newValue) render(changes.siteTimeLimiter.newValue.state);
  });

  if (response.data.lastError) feedback.textContent = response.data.lastError.message;
}

if (globalThis.document && globalThis.chrome?.runtime) {
  void startPopup(globalThis.document, globalThis.chrome);
}

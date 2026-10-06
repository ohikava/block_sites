import { isRuleBlocked } from '../core/state.js';
import { GET_STATE } from '../shared/messages.js';
import { formatDuration, formatError } from './format.js';

export function popupViewModel(state) {
  if (!state.rules.length) {
    return {
      empty: true,
      emptyMessage: 'Добавьте первый сайт и задайте дневной лимит.',
      rules: [],
    };
  }

  return {
    empty: false,
    rules: [...state.rules]
      .sort((a, b) => a.domain.localeCompare(b.domain))
      .map((rule) => ({
        id: rule.id,
        domain: rule.domain,
        progress: Math.min(100, Math.round((rule.usedSeconds / rule.limitSeconds) * 100)),
        usageLabel: `${formatDuration(rule.usedSeconds)} из ${formatDuration(rule.limitSeconds)}`,
        status: isRuleBlocked(rule) ? 'Заблокирован' : 'Доступен',
        blocked: isRuleBlocked(rule),
      })),
  };
}

async function startPopup(document, chromeApi) {
  const list = document.querySelector('#site-list');
  const empty = document.querySelector('#empty-state');
  const feedback = document.querySelector('#feedback');
  document.querySelector('#open-options').addEventListener('click', () => {
    void chromeApi.runtime.openOptionsPage();
  });

  const response = await chromeApi.runtime.sendMessage({ type: GET_STATE });
  if (!response.ok) {
    feedback.textContent = response.error?.message || formatError(response.error?.code);
    return;
  }

  const model = popupViewModel(response.data.state);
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

  if (response.data.lastError) feedback.textContent = response.data.lastError.message;
}

if (globalThis.document && globalThis.chrome?.runtime) {
  void startPopup(globalThis.document, globalThis.chrome);
}

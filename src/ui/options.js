import { isRuleBlocked } from '../core/state.js';
import { ADD_RULE, DELETE_RULE, EDIT_RULE, GET_STATE } from '../shared/messages.js';
import { formatDuration, formatEffectiveDate, formatError, nextDateKey } from './format.js';

export function optionsViewModel(state) {
  if (!state.rules.length) return { empty: true, rules: [] };
  const effectiveDate = formatEffectiveDate(nextDateKey(state.dateKey));
  const rules = [...state.rules]
    .sort((a, b) => a.domain.localeCompare(b.domain))
    .map((rule) => {
      let pendingLabel = null;
      if (rule.pending?.type === 'delete') {
        pendingLabel = `Удалится ${effectiveDate}`;
      } else if (rule.pending?.type === 'edit') {
        pendingLabel = `С ${effectiveDate}: ${rule.pending.domain}, ${formatDuration(rule.pending.limitSeconds)}`;
      }
      return {
        ...rule,
        blocked: isRuleBlocked(rule),
        status: isRuleBlocked(rule) ? 'Заблокирован' : 'Доступен',
        usedLabel: `${formatDuration(rule.usedSeconds)} из ${formatDuration(rule.limitSeconds)}`,
        pendingLabel,
      };
    });
  return { empty: false, rules };
}

export function ruleFormToCommand(formData, existingRule = null) {
  const hours = Number(formData.hours || 0);
  const minutes = Number(formData.minutes || 0);
  const payload = {
    domain: String(formData.domain ?? '').trim(),
    limitSeconds: (hours * 60 + minutes) * 60,
  };
  if (existingRule) {
    return { type: EDIT_RULE, payload: { ruleId: existingRule.id, ...payload } };
  }
  return { type: ADD_RULE, payload };
}

export function nextFormState(form, response) {
  if (!response.ok) {
    return {
      ...form,
      error: response.error?.message || formatError(response.error?.code),
    };
  }
  return { domain: '', hours: '0', minutes: '30', editingId: null, error: '' };
}

async function startOptionsPage(document, chromeApi) {
  const form = document.querySelector('#rule-form');
  const domainInput = document.querySelector('#domain');
  const hoursInput = document.querySelector('#hours');
  const minutesInput = document.querySelector('#minutes');
  const list = document.querySelector('#rules');
  const empty = document.querySelector('#empty-state');
  const feedback = document.querySelector('#feedback');
  const submit = document.querySelector('#submit-rule');
  const cancel = document.querySelector('#cancel-edit');
  let currentState = null;
  let formState = { domain: '', hours: '0', minutes: '30', editingId: null, error: '' };

  const send = (message) => chromeApi.runtime.sendMessage(message);

  function syncForm() {
    domainInput.value = formState.domain;
    hoursInput.value = formState.hours;
    minutesInput.value = formState.minutes;
    feedback.textContent = formState.error;
    submit.textContent = formState.editingId ? 'Сохранить' : 'Добавить сайт';
    cancel.hidden = !formState.editingId;
  }

  function makeButton(label, className, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
  }

  function render() {
    const model = optionsViewModel(currentState);
    empty.hidden = !model.empty;
    list.replaceChildren();
    for (const rule of model.rules) {
      const card = document.createElement('article');
      card.className = `rule-card${rule.blocked ? ' rule-card--blocked' : ''}`;

      const body = document.createElement('div');
      const title = document.createElement('h2');
      title.textContent = rule.domain;
      const usage = document.createElement('p');
      usage.className = 'rule-card__usage';
      usage.textContent = rule.usedLabel;
      const status = document.createElement('p');
      status.className = 'rule-card__status';
      status.textContent = rule.status;
      body.append(title, usage, status);
      if (rule.pendingLabel) {
        const pending = document.createElement('p');
        pending.className = 'rule-card__pending';
        pending.textContent = rule.pendingLabel;
        body.append(pending);
      }

      const actions = document.createElement('div');
      actions.className = 'rule-card__actions';
      actions.append(
        makeButton('Изменить', 'button button--quiet', () => {
          formState = {
            domain: rule.domain,
            hours: String(Math.floor(rule.limitSeconds / 3600)),
            minutes: String((rule.limitSeconds % 3600) / 60),
            editingId: rule.id,
            error: '',
          };
          syncForm();
          domainInput.focus();
        }),
        makeButton('Удалить', 'button button--danger', async () => {
          const response = await send({ type: DELETE_RULE, payload: { ruleId: rule.id } });
          if (!response.ok) {
            feedback.textContent = response.error?.message || formatError(response.error?.code);
            return;
          }
          await load();
        }),
      );
      card.append(body, actions);
      list.append(card);
    }
  }

  async function load() {
    const response = await send({ type: GET_STATE });
    if (!response.ok) {
      feedback.textContent = response.error?.message || formatError(response.error?.code);
      return;
    }
    currentState = response.data.state;
    if (response.data.lastError) feedback.textContent = response.data.lastError.message;
    render();
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    formState = {
      domain: domainInput.value,
      hours: hoursInput.value,
      minutes: minutesInput.value,
      editingId: formState.editingId,
      error: '',
    };
    const existing = currentState.rules.find((rule) => rule.id === formState.editingId);
    const response = await send(ruleFormToCommand(formState, existing));
    formState = nextFormState(formState, response);
    syncForm();
    if (response.ok) await load();
  });

  cancel.addEventListener('click', () => {
    formState = nextFormState(formState, { ok: true, data: {} });
    syncForm();
  });

  syncForm();
  await load();
}

if (globalThis.document && globalThis.chrome?.runtime) {
  void startOptionsPage(globalThis.document, globalThis.chrome);
}

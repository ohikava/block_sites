import { isWorking } from './pomodoro.js';
import { musicBlockingRule } from './music.js';
import { isRuleBlocked } from './state.js';
import { entertainmentRules } from './entertainment.js';

function codedError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function dnrRuleId(ruleId) {
  let hash = 0x811c9dc5;
  for (const character of String(ruleId)) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash & 0x7fffffff) || 1;
}

export function buildBlockingRules(state, blockedPageBaseUrl) {
  let blockedPage;
  try {
    blockedPage = new URL(blockedPageBaseUrl);
  } catch {
    throw codedError('INVALID_BLOCKED_PAGE_URL', 'Некорректный адрес страницы блокировки');
  }
  if (blockedPage.protocol !== 'chrome-extension:') {
    throw codedError('INVALID_BLOCKED_PAGE_URL', 'Страница блокировки должна принадлежать расширению');
  }

  const usedIds = new Map();
  const rules = [
    ...state.rules.filter((rule) => isRuleBlocked(rule, state)),
    ...(state.musicSites ?? []).map(musicBlockingRule),
    ...entertainmentRules(state),
  ];
  return rules.map((rule) => {
    const id = dnrRuleId(rule.id);
    const collision = usedIds.get(id);
    if (collision && collision !== rule.id) {
      throw codedError('DNR_RULE_ID_COLLISION', 'Конфликт идентификаторов правил блокировки');
    }
    usedIds.set(id, rule.id);

    const redirect = new URL(blockedPage.href);
    redirect.searchParams.set('rule', rule.id);
    const escapedDomain = rule.domain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return {
      id,
      priority: rule.priority ?? (rule.music ? 2 : 1),
      action: rule.music && !isWorking(state) ? { type: 'allow' } : { type: 'redirect', redirect: { url: redirect.href } },
      condition: {
        regexFilter: `^https?://(?:[^/@]+@)?(?:[a-z0-9-]+\\.)*${escapedDomain}\\.?(?::[0-9]+)?(?:[/?#]|$)`,
        resourceTypes: ['main_frame'],
        ...(rule.excludedDomains?.length ? { excludedRequestDomains: rule.excludedDomains } : {}),
      },
    };
  });
}

export function diffBlockingRules(currentRules, desiredRules) {
  const currentById = new Map(currentRules.map((rule) => [rule.id, rule]));
  const desiredById = new Map(desiredRules.map((rule) => [rule.id, rule]));
  const removeRuleIds = [];
  const addRules = [];

  for (const current of currentRules) {
    const desired = desiredById.get(current.id);
    if (!desired || JSON.stringify(current) !== JSON.stringify(desired)) {
      removeRuleIds.push(current.id);
    }
  }

  for (const desired of desiredRules) {
    const current = currentById.get(desired.id);
    if (!current || JSON.stringify(current) !== JSON.stringify(desired)) {
      addRules.push(desired);
    }
  }

  return { removeRuleIds, addRules };
}

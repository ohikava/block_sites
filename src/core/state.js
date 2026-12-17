import { domainsOverlap, hostnameMatches, normalizeDomain } from './domain.js';

import { findMusicSite, isMusicRule } from './music.js';

const MIN_LIMIT_SECONDS = 60;
const MAX_LIMIT_SECONDS = 86_400;

function mutationError(code) {
  return { ok: false, code };
}

function isValidLimit(limitSeconds) {
  return (
    Number.isInteger(limitSeconds) &&
    limitSeconds >= MIN_LIMIT_SECONDS &&
    limitSeconds <= MAX_LIMIT_SECONDS
  );
}

function normalizeMutationDomain(domain) {
  try {
    return { ok: true, domain: normalizeDomain(domain) };
  } catch {
    return mutationError('INVALID_DOMAIN');
  }
}

function conflictsWithRules(state, domain, ignoredRuleId = null) {
  return state.rules.some((rule) => {
    if (rule.id === ignoredRuleId) return false;
    const configuredDomains = [rule.domain];
    if (rule.pending?.type === 'edit') configuredDomains.push(rule.pending.domain);
    return configuredDomains.some((existing) => domainsOverlap(domain, existing));
  });
}

export function createState(dateKey) {
  return { version: 1, dateKey, rules: [] };
}

export function localDateKey(timestampMs) {
  const date = new Date(timestampMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function reconcileDate(state, nowMs) {
  const dateKey = localDateKey(nowMs);
  if (state.dateKey === dateKey) return state;

  const rules = [];
  for (const rule of state.rules) {
    if (rule.pending?.type === 'delete') continue;

    if (rule.pending?.type === 'edit') {
      rules.push({
        ...rule,
        domain: rule.pending.domain,
        limitSeconds: rule.pending.limitSeconds,
        usedSeconds: 0,
        pending: null,
      });
      continue;
    }

    rules.push({ ...rule, usedSeconds: 0, pending: null });
  }

  return { ...state, dateKey, rules };
}

export function accrueUsage(state, ruleId, elapsedMs) {
  const elapsedSeconds = Math.max(0, elapsedMs) / 1000;
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds === 0) return state;

  let changed = false;
  const rules = state.rules.map((rule) => {
    if (rule.id !== ruleId) return rule;
    const usedSeconds = Math.min(rule.limitSeconds, rule.usedSeconds + elapsedSeconds);
    if (usedSeconds === rule.usedSeconds) return rule;
    changed = true;
    return { ...rule, usedSeconds };
  });

  return changed ? { ...state, rules } : state;
}

export function findMatchingRule(state, urlString) {
  if (findMusicSite(state, urlString)) return null;
  let url;
  try {
    url = new URL(urlString);
  } catch {
    return null;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  return state.rules.find((rule) => hostnameMatches(hostname, rule.domain)) ?? null;
}

export function isDailyBlockActive(state) {
  return state.rules.filter((rule) => !isMusicRule(state, rule) && rule.usedSeconds >= rule.limitSeconds).length >= 2;
}

export function isRuleBlocked(rule, state) {
  if (state && isMusicRule(state, rule)) return false;
  return rule.usedSeconds >= rule.limitSeconds || Boolean(state && isDailyBlockActive(state));
}

export function addRule(state, { id, domain, limitSeconds }) {
  if (!isValidLimit(limitSeconds)) return mutationError('INVALID_LIMIT');
  if (!id || state.rules.some((rule) => rule.id === id)) return mutationError('DUPLICATE_RULE_ID');

  const normalized = normalizeMutationDomain(domain);
  if (!normalized.ok) return normalized;
  if (conflictsWithRules(state, normalized.domain)) return mutationError('DOMAIN_OVERLAP');

  return {
    ok: true,
    state: {
      ...state,
      rules: [
        ...state.rules,
        {
          id,
          domain: normalized.domain,
          limitSeconds,
          usedSeconds: 0,
          pending: null,
        },
      ],
    },
  };
}

export function editRule(state, ruleId, { domain, limitSeconds }) {
  if (!isValidLimit(limitSeconds)) return mutationError('INVALID_LIMIT');
  const index = state.rules.findIndex((rule) => rule.id === ruleId);
  if (index === -1) return mutationError('RULE_NOT_FOUND');

  const normalized = normalizeMutationDomain(domain);
  if (!normalized.ok) return normalized;
  if (conflictsWithRules(state, normalized.domain, ruleId)) return mutationError('DOMAIN_OVERLAP');

  const current = state.rules[index];
  const defer =
    isRuleBlocked(current, state) &&
    (normalized.domain !== current.domain || limitSeconds > current.limitSeconds);
  const updated = defer
    ? {
        ...current,
        pending: { type: 'edit', domain: normalized.domain, limitSeconds },
      }
    : {
        ...current,
        domain: normalized.domain,
        limitSeconds,
        usedSeconds: Math.min(current.usedSeconds, limitSeconds),
        pending: null,
      };

  const rules = [...state.rules];
  rules[index] = updated;
  return { ok: true, state: { ...state, rules } };
}

export function deleteRule(state, ruleId) {
  const index = state.rules.findIndex((rule) => rule.id === ruleId);
  if (index === -1) return mutationError('RULE_NOT_FOUND');

  const current = state.rules[index];
  if (!isRuleBlocked(current, state)) {
    return {
      ok: true,
      state: { ...state, rules: state.rules.filter((rule) => rule.id !== ruleId) },
    };
  }

  const rules = [...state.rules];
  rules[index] = { ...current, pending: { type: 'delete' } };
  return { ok: true, state: { ...state, rules } };
}

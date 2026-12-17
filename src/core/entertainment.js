import { domainsOverlap, hostnameMatches, validateNewDomain } from './domain.js';

export const SHORTS_ID = 'youtube-shorts';
export const PLAY_LIMIT_MS = 15 * 60_000;
export const COOLDOWN_MS = 10 * 60_000;
export const WEEK_MS = 7 * 24 * 60 * 60_000;
const NIGHT_START_HOUR = 22;
const NIGHT_END_HOUR = 7;

function siteUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url;
  } catch {
    // Tabs can have no URL while they are opening.
  }
  return null;
}

export function isShortsUrl(value) {
  const url = siteUrl(value);
  return Boolean(url && hostnameMatches(url.hostname, 'youtube.com') && /^\/shorts(?:\/|$)/i.test(url.pathname));
}

export function cooldownSites(state) {
  return state.cooldownSites ?? [];
}

function entertainmentScope(state, candidateDomains) {
  const cooldownDomains = cooldownSites(state).map((site) => site.domain);
  const domains = [...new Set(candidateDomains)]
    .filter((domain) => !cooldownDomains.some((exempt) => hostnameMatches(domain, exempt)))
    .sort();
  const excludedDomains = cooldownDomains
    .filter((exempt) => domains.some((domain) => hostnameMatches(exempt, domain)))
    .sort();
  return { domains, excludedDomains };
}

export function configuredEntertainment(state) {
  return entertainmentScope(state, state.rules.map((rule) => rule.domain));
}

function sameDomains(actual, confirmed) {
  return Array.isArray(confirmed) && actual.length === confirmed.length &&
    actual.every((domain, index) => domain === confirmed[index]);
}

export function startWeeklyBlock(state, nowMs, confirmed) {
  if (state.weeklyBlock) return { ok: false, code: 'WEEKLY_BLOCK_ACTIVE' };
  const scope = configuredEntertainment(state);
  if (!scope.domains.length) return { ok: false, code: 'NO_ENTERTAINMENT_SITES' };
  if (!sameDomains(scope.domains, confirmed?.domains) || !sameDomains(scope.excludedDomains, confirmed?.excludedDomains)) {
    return { ok: false, code: 'ENTERTAINMENT_LIST_CHANGED' };
  }
  return { ok: true, state: { ...state, weeklyBlock: { ...scope, endsAtMs: nowMs + WEEK_MS } } };
}

export function addCooldownSite(state, input) {
  const sites = cooldownSites(state);
  const result = validateNewDomain(input, sites.map((site) => site.domain));
  if (!result.ok) return result;
  const weekly = state.weeklyBlock;
  if (weekly?.domains.some((domain) => domainsOverlap(domain, result.domain)) &&
    !weekly.excludedDomains.some((domain) => hostnameMatches(result.domain, domain))) {
    return { ok: false, code: 'COOLDOWN_SITE_WEEKLY_BLOCKED' };
  }
  return { ok: true, state: { ...state, cooldownSites: [...sites, { domain: result.domain }] } };
}

export function deleteCooldownSite(state, domain) {
  const site = cooldownSites(state).find((entry) => entry.domain === domain);
  if (!site) return { ok: false, code: 'RULE_NOT_FOUND' };
  if (site.blockedUntilMs) return { ok: false, code: 'COOLDOWN_ACTIVE' };
  return { ok: true, state: { ...state, cooldownSites: cooldownSites(state).filter((entry) => entry !== site) } };
}

function nightlyTransition(nowMs) {
  const local = new Date(nowMs);
  const hour = local.getHours();
  if (hour < NIGHT_END_HOUR) {
    return { blocked: true, atMs: local.setHours(NIGHT_END_HOUR, 0, 0, 0) };
  }
  if (hour >= NIGHT_START_HOUR) {
    local.setDate(local.getDate() + 1);
    return { blocked: true, atMs: local.setHours(NIGHT_END_HOUR, 0, 0, 0) };
  }
  return { blocked: false, atMs: local.setHours(NIGHT_START_HOUR, 0, 0, 0) };
}

export function reconcileEntertainment(state, tabs, browserSessionId, nowMs) {
  const weekly = state.weeklyBlock;
  if (weekly?.endsAtMs <= nowMs) {
    state = { ...state, weeklyBlock: null };
  } else if (weekly && !weekly.excludedDomains) {
    const scope = entertainmentScope(state, weekly.domains);
    state = { ...state, weeklyBlock: scope.domains.length ? { ...weekly, ...scope } : null };
  }
  const night = nightlyTransition(nowMs);
  const nightlyBlockEndsAtMs = night.blocked ? night.atMs : null;
  if (nightlyBlockEndsAtMs !== (state.nightlyBlockEndsAtMs ?? null)) {
    state = { ...state, nightlyBlockEndsAtMs };
  }
  const sites = cooldownSites(state);
  if (!sites.length) return state;

  const openHosts = new Set();
  for (const tab of tabs) {
    const value = tab.pendingUrl || tab.url;
    const url = siteUrl(value);
    if (url && !isShortsUrl(value)) openHosts.add(url.hostname);
  }

  const updated = sites.map((site) => {
    if (site.blockedUntilMs > nowMs) return site;
    const { domain } = site;
    const start = site.browserSessionId === browserSessionId ? site.openedAtMs : undefined;
    if (start !== undefined && start + PLAY_LIMIT_MS <= nowMs) {
      return { domain, blockedUntilMs: nowMs + COOLDOWN_MS };
    }
    if ([...openHosts].some((hostname) => hostnameMatches(hostname, domain))) {
      return start === undefined ? { domain, openedAtMs: nowMs, browserSessionId } : site;
    }
    return site.openedAtMs !== undefined || site.blockedUntilMs ? { domain } : site;
  });
  return updated.some((site, index) => site !== sites[index]) ? { ...state, cooldownSites: updated } : state;
}

export function entertainmentDeadline(state, nowMs) {
  const deadlines = cooldownSites(state).map((site) =>
    site.blockedUntilMs ?? (site.openedAtMs === undefined ? Infinity : site.openedAtMs + PLAY_LIMIT_MS));
  const night = state.rules.length ? nightlyTransition(nowMs).atMs : Infinity;
  const next = Math.min(state.weeklyBlock?.endsAtMs ?? Infinity, night, ...deadlines);
  return Number.isFinite(next) ? next : null;
}

export function entertainmentRules(state) {
  const weekly = state.weeklyBlock;
  const nightEndsAtMs = state.nightlyBlockEndsAtMs;
  const nightly = nightEndsAtMs ? configuredEntertainment(state) : null;
  return [
    ...(weekly?.domains ?? []).map((domain) => ({
      domain, id: `weekly:${domain}`, priority: 5, endsAtMs: weekly.endsAtMs, excludedDomains: weekly.excludedDomains,
    })),
    ...(nightly?.domains ?? []).map((domain) => ({
      domain, id: `nightly:${domain}`, priority: 4, endsAtMs: nightEndsAtMs, excludedDomains: nightly.excludedDomains,
    })),
    ...cooldownSites(state).filter((site) => site.blockedUntilMs)
      .map(({ domain, blockedUntilMs }) => ({ domain, id: `cooldown:${domain}`, priority: 3, endsAtMs: blockedUntilMs })),
  ];
}

export function findEntertainmentBlock(rules, value) {
  if (isShortsUrl(value)) return { id: SHORTS_ID };
  const url = siteUrl(value);
  return url ? rules.find((rule) => hostnameMatches(url.hostname, rule.domain) &&
    !rule.excludedDomains?.some((domain) => hostnameMatches(url.hostname, domain))) : null;
}

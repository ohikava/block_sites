import { hostnameMatches, normalizeDomain, domainsOverlap } from './domain.js';
import { isWorking } from './pomodoro.js';

export function isMusicRule(state, rule) {
  return (state.musicSites ?? []).some((site) => hostnameMatches(rule.domain, site.domain));
}

export function findMusicSite(state, urlString) {
  try {
    const url = new URL(urlString);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return (state.musicSites ?? []).find((site) => hostnameMatches(url.hostname, site.domain)) ?? null;
  } catch { return null; }
}

export function musicBlockingRule(site) {
  return { ...site, id: `music:${site.id}`, music: true };
}

export function findMusicBlock(state, url) {
  const site = findMusicSite(state, url);
  return site && isWorking(state) ? musicBlockingRule(site) : null;
}

export function changeMusicSites(state, command, payload, id) {
  const sites = state.musicSites ?? [];
  if (command === 'DELETE_MUSIC_SITE') {
    if (!sites.some((site) => site.id === payload?.id)) return { ok: false, code: 'RULE_NOT_FOUND' };
    return { ok: true, state: { ...state, musicSites: sites.filter((site) => site.id !== payload.id) } };
  }
  let domain;
  try { domain = normalizeDomain(payload?.domain); }
  catch { return { ok: false, code: 'INVALID_DOMAIN' }; }
  if (sites.some((site) => domainsOverlap(site.domain, domain))) return { ok: false, code: 'DOMAIN_OVERLAP' };
  return { ok: true, state: { ...state, musicSites: [...sites, { id, domain }] } };
}

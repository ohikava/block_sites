export class DomainValidationError extends Error {
  constructor(message = 'Некорректный домен') {
    super(message);
    this.name = 'DomainValidationError';
    this.code = 'INVALID_DOMAIN';
  }
}

function invalidDomain() {
  throw new DomainValidationError();
}

export function normalizeDomain(input) {
  if (typeof input !== 'string' || !input.trim()) invalidDomain();

  const value = input.trim();
  const scheme = value.match(/^([a-z][a-z\d+.-]*):\/\//i)?.[1]?.toLowerCase();
  if (scheme && scheme !== 'http' && scheme !== 'https') invalidDomain();

  let url;
  try {
    url = new URL(scheme ? value : `http://${value}`);
  } catch {
    invalidDomain();
  }

  if (!['http:', 'https:'].includes(url.protocol)) invalidDomain();

  let hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  if (hostname.startsWith('www.')) hostname = hostname.slice(4);

  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.includes(':') ||
    /^\d+(?:\.\d+){3}$/.test(hostname) ||
    hostname.length > 253
  ) {
    invalidDomain();
  }

  const labels = hostname.split('.');
  if (
    labels.length < 2 ||
    labels.some(
      (label) =>
        !label ||
        label.length > 63 ||
        !/^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(label),
    )
  ) {
    invalidDomain();
  }

  return hostname;
}

export function hostnameMatches(hostname, domain) {
  const candidate = hostname.toLowerCase().replace(/\.$/, '');
  return candidate === domain || candidate.endsWith(`.${domain}`);
}

export function domainsOverlap(a, b) {
  return hostnameMatches(a, b) || hostnameMatches(b, a);
}

export function validateNewDomain(input, existingDomains) {
  let domain;
  try {
    domain = normalizeDomain(input);
  } catch {
    return { ok: false, code: 'INVALID_DOMAIN' };
  }

  if (existingDomains.some((existing) => domainsOverlap(domain, existing))) {
    return { ok: false, code: 'DOMAIN_OVERLAP' };
  }

  return { ok: true, domain };
}

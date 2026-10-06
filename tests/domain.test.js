import test from 'node:test';
import assert from 'node:assert/strict';

import {
  domainsOverlap,
  hostnameMatches,
  normalizeDomain,
  validateNewDomain,
} from '../src/core/domain.js';

test('domain normalization removes URL decoration and leading www', () => {
  assert.equal(
    normalizeDomain('  HTTPS://user:pass@WWW.Example.COM:8443/path?q=1#part  '),
    'example.com',
  );
  assert.equal(normalizeDomain('www.example.com/path'), 'example.com');
  assert.equal(normalizeDomain('Example.com.'), 'example.com');
});

test('domain normalization converts Unicode hostnames to ASCII', () => {
  assert.equal(normalizeDomain('https://пример.рф/путь'), 'xn--e1afmkfd.xn--p1ai');
});

test('domain normalization rejects unsupported or unsafe hostnames', () => {
  const invalid = [
    '',
    'ftp://example.com',
    'localhost',
    '127.0.0.1',
    '[::1]',
    'bad..example.com',
    '-bad.example',
    'bad-.example',
    `${'a'.repeat(64)}.example`,
  ];

  for (const input of invalid) {
    assert.throws(() => normalizeDomain(input), { code: 'INVALID_DOMAIN' }, input);
  }
});

test('hostname matching accepts exact domains and subdomains only', () => {
  assert.equal(hostnameMatches('example.com', 'example.com'), true);
  assert.equal(hostnameMatches('music.example.com', 'example.com'), true);
  assert.equal(hostnameMatches('notexample.com', 'example.com'), false);
  assert.equal(hostnameMatches('example.com.evil.test', 'example.com'), false);
});

test('domain overlap detects duplicate, parent, and child rules', () => {
  assert.equal(domainsOverlap('example.com', 'example.com'), true);
  assert.equal(domainsOverlap('example.com', 'video.example.com'), true);
  assert.equal(domainsOverlap('video.example.com', 'example.com'), true);
  assert.equal(domainsOverlap('example.com', 'example.net'), false);
});

test('new domain validation rejects normalized duplicates and overlaps', () => {
  assert.deepEqual(validateNewDomain('WWW.Example.com', ['example.com']), {
    ok: false,
    code: 'DOMAIN_OVERLAP',
  });
  assert.deepEqual(validateNewDomain('video.example.com', ['example.com']), {
    ok: false,
    code: 'DOMAIN_OVERLAP',
  });
  assert.deepEqual(validateNewDomain('пример.рф', ['xn--e1afmkfd.xn--p1ai']), {
    ok: false,
    code: 'DOMAIN_OVERLAP',
  });
  assert.deepEqual(validateNewDomain('news.example.net', ['example.com']), {
    ok: true,
    domain: 'news.example.net',
  });
  assert.deepEqual(validateNewDomain('not a domain', []), {
    ok: false,
    code: 'INVALID_DOMAIN',
  });
});

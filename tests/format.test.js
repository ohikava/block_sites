import test from 'node:test';
import assert from 'node:assert/strict';

import { formatDuration, formatEffectiveDate, formatError } from '../src/ui/format.js';

test('duration uses Russian singular and plural forms', () => {
  assert.equal(formatDuration(60), '1 минута');
  assert.equal(formatDuration(120), '2 минуты');
  assert.equal(formatDuration(300), '5 минут');
  assert.equal(formatDuration(3_600), '1 час');
  assert.equal(formatDuration(7_200), '2 часа');
  assert.equal(formatDuration(18_000), '5 часов');
  assert.equal(formatDuration(3_660), '1 час 1 минута');
  assert.equal(formatDuration(86_400), '24 часа');
});

test('effective date is formatted from local calendar parts', () => {
  assert.equal(formatEffectiveDate('2026-10-07'), '7 октября');
});

test('known validation codes map to Russian messages', () => {
  assert.equal(formatError('INVALID_DOMAIN'), 'Введите корректный домен сайта.');
  assert.equal(
    formatError('DOMAIN_OVERLAP'),
    'Этот домен пересекается с уже добавленным правилом.',
  );
  assert.equal(formatError('UNKNOWN'), 'Не удалось выполнить действие.');
});

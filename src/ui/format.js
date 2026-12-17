const ERROR_MESSAGES = {
  INVALID_DOMAIN: 'Введите корректный домен сайта.',
  DOMAIN_OVERLAP: 'Этот домен пересекается с уже добавленным правилом.',
  INVALID_LIMIT: 'Лимит должен быть от 1 минуты до 24 часов.',
  RULE_NOT_FOUND: 'Правило больше не существует. Обновите страницу.',
  STORAGE_ERROR: 'Не удалось сохранить данные расширения.',
  DNR_ERROR: 'Не удалось обновить блокировку браузера.',
};

function plural(value, one, few, many) {
  const mod100 = value % 100;
  const mod10 = value % 10;
  if (mod100 >= 11 && mod100 <= 14) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

export function formatDuration(seconds) {
  const totalMinutes = Math.max(0, Math.floor(seconds / 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const parts = [];

  if (hours) parts.push(`${hours} ${plural(hours, 'час', 'часа', 'часов')}`);
  if (minutes || !hours) {
    parts.push(`${minutes} ${plural(minutes, 'минута', 'минуты', 'минут')}`);
  }
  return parts.join(' ');
}

export function formatEffectiveDate(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' }).format(
    new Date(year, month - 1, day),
  );
}

export function formatDeadline(timestampMs) {
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  }).format(timestampMs);
}

export function nextDateKey(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(year, month - 1, day + 1);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => (index ? String(part).padStart(2, '0') : String(part)))
    .join('-');
}

export function formatError(code) {
  return ERROR_MESSAGES[code] ?? 'Не удалось выполнить действие.';
}

export const GET_STATE = 'GET_STATE';
export const ADD_RULE = 'ADD_RULE';
export const EDIT_RULE = 'EDIT_RULE';
export const DELETE_RULE = 'DELETE_RULE';

const ERROR_MESSAGES = {
  INVALID_DOMAIN: 'Введите корректный домен сайта.',
  DOMAIN_OVERLAP: 'Этот домен пересекается с уже добавленным правилом.',
  INVALID_LIMIT: 'Лимит должен быть от 1 минуты до 24 часов.',
  DUPLICATE_RULE_ID: 'Не удалось создать уникальное правило.',
  RULE_NOT_FOUND: 'Правило больше не существует. Обновите страницу.',
  STORAGE_ERROR: 'Не удалось сохранить данные расширения.',
  DNR_ERROR: 'Не удалось обновить блокировку браузера.',
  UNKNOWN_COMMAND: 'Неизвестная команда расширения.',
  INTERNAL_ERROR: 'Произошла внутренняя ошибка расширения.',
};

export function success(data) {
  return { ok: true, data };
}

export function failure(code, message = ERROR_MESSAGES[code] ?? ERROR_MESSAGES.INTERNAL_ERROR) {
  return { ok: false, error: { code, message } };
}

export const PAUSE_POMODORO = 'PAUSE_POMODORO';
export const RESUME_POMODORO = 'RESUME_POMODORO';
export const START_POMODORO = 'START_POMODORO';
export const STOP_POMODORO = 'STOP_POMODORO';
export const SAVE_POMODORO = 'SAVE_POMODORO';
export const ADD_MUSIC_SITE = 'ADD_MUSIC_SITE';
export const DELETE_MUSIC_SITE = 'DELETE_MUSIC_SITE';
export const GET_STATISTICS = 'GET_STATISTICS';
export const EXPORT_STATISTICS = 'EXPORT_STATISTICS';
export const GET_STATE = 'GET_STATE';
export const ADD_RULE = 'ADD_RULE';
export const EDIT_RULE = 'EDIT_RULE';
export const DELETE_RULE = 'DELETE_RULE';
export const ADD_COOLDOWN_SITE = 'ADD_COOLDOWN_SITE';
export const DELETE_COOLDOWN_SITE = 'DELETE_COOLDOWN_SITE';
export const START_WEEKLY_BLOCK = 'START_WEEKLY_BLOCK';

const ERROR_MESSAGES = {
  INVALID_DURATION: 'Длительность каждого режима должна быть от 1 до 1440 минут.',
  INVALID_MODE: 'Неизвестный режим таймера.',
  TIMER_NOT_RUNNING: 'Таймер сейчас не запущен.',
  TIMER_NOT_PAUSED: 'Таймер сейчас не на паузе.',
  TIMER_PAUSED: 'Продолжите таймер или остановите его перед новым запуском.',
  TIMER_RUNNING: 'Сначала остановите текущий таймер.',

  INVALID_DOMAIN: 'Введите корректный домен сайта.',
  DOMAIN_OVERLAP: 'Этот домен пересекается с уже добавленным правилом.',
  INVALID_LIMIT: 'Лимит должен быть от 1 минуты до 24 часов.',
  DUPLICATE_RULE_ID: 'Не удалось создать уникальное правило.',
  RULE_NOT_FOUND: 'Правило больше не существует. Обновите страницу.',
  COOLDOWN_ACTIVE: 'Сайт можно удалить после окончания перерыва.',
  COOLDOWN_SITE_WEEKLY_BLOCKED: 'Этот домен можно добавить в список 15/10 после окончания недельной блокировки.',
  WEEKLY_BLOCK_ACTIVE: 'Недельная блокировка уже действует.',
  NO_ENTERTAINMENT_SITES: 'Добавьте развлекательный сайт в дневные лимиты.',
  ENTERTAINMENT_LIST_CHANGED: 'Список сайтов изменился. Откройте подтверждение ещё раз.',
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

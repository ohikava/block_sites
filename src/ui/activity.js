import { localDateKey } from '../core/state.js';
import { GET_STATISTICS, EXPORT_STATISTICS, START_POMODORO } from '../shared/messages.js';
import { decodeDatabase } from '../shared/statistics.js';

export function activityModel(days, period, anchorKey) {
  const [year, month, day] = anchorKey.split('-').map(Number);
  const anchor = new Date(year, month - 1, day, 12);
  let start, end;
  if (period === 'week') {
    start = new Date(year, month - 1, day - (anchor.getDay() + 6) % 7, 12);
    end = new Date(start); end.setDate(end.getDate() + 6);
  } else if (period === 'month') {
    start = new Date(year, month - 1, 1, 12); end = new Date(year, month, 0, 12);
  } else {
    start = new Date(year, 0, 1, 12); end = new Date(year, 11, 31, 12);
  }
  const counts = new Map(days.map(({ date, count }) => [date, count]));
  const cells = [];
  for (const date = new Date(start); date <= end; date.setDate(date.getDate() + 1)) {
    const key = localDateKey(date.getTime());
    const count = counts.get(key) ?? 0;
    cells.push({ date: key, count, level: Math.min(4, count), label: `${key}: запусков работы — ${count}` });
  }
  return { cells, offset: (start.getDay() + 6) % 7, total: cells.reduce((sum, cell) => sum + cell.count, 0), start: localDateKey(start.getTime()), end: localDateKey(end.getTime()) };
}

export function mountActivity(document, chromeApi) {
  const root = document.querySelector('#activity');
  root.innerHTML = `<h2>Статистика работы</h2>
    <p class="pomodoro__hint">Считаем запуски режима «Работа», включая остановленные раньше времени. Даты — по местному времени.</p>
    <div class="activity-toolbar"><label>Период <select aria-label="Период статистики"><option value="week">Неделя</option><option value="month">Месяц</option><option value="year" selected>Год</option></select></label>
    <label>Дата <input type="date" aria-label="Дата внутри периода" required></label>
    <button type="button" class="button button--quiet" data-export>Скачать SQLite</button></div>
    <p data-total></p><div class="activity-scroll"><div class="activity-grid" aria-label="Календарь запусков работы"></div></div>
    <div class="activity-legend">Меньше <span class="activity-cell"></span><span class="activity-cell" data-level="1"></span><span class="activity-cell" data-level="2"></span><span class="activity-cell" data-level="3"></span><span class="activity-cell" data-level="4"></span> Больше · 4+ запуска</div>
    <p data-tooltip class="pomodoro__hint" aria-live="polite">Наведите на квадрат или выберите его клавишей Tab.</p><p class="feedback" role="status"></p>`;
  const period = root.querySelector('select');
  const anchor = root.querySelector('input');
  const grid = root.querySelector('.activity-grid');
  const feedback = root.querySelector('.feedback');
  let days = [];
  anchor.value = localDateKey(Date.now());
  function render() {
    if (!anchor.value) return;
    const model = activityModel(days, period.value, anchor.value);
    root.querySelector('[data-total]').textContent = `${model.start} — ${model.end}: запуски работы: ${model.total}`;
    grid.replaceChildren();
    for (let i = 0; i < model.offset; i++) {
      const spacer = document.createElement('span'); spacer.className = 'activity-cell activity-spacer'; grid.append(spacer);
    }
    for (const cell of model.cells) {
      const square = document.createElement('button');
      square.type = 'button'; square.className = 'activity-cell'; square.dataset.level = cell.level;
      square.title = cell.label; square.setAttribute('aria-label', cell.label);
      const show = () => { root.querySelector('[data-tooltip]').textContent = cell.label; };
      square.addEventListener('mouseenter', show); square.addEventListener('focus', show);
      grid.append(square);
    }
  }
  async function load() {
    try {
      const result = await chromeApi.runtime.sendMessage({ type: GET_STATISTICS });
      if (!result?.ok) throw new Error(result?.error?.message ?? 'Не удалось загрузить статистику.');
      days = result.data.days; feedback.textContent = ''; render();
    } catch (error) { feedback.textContent = error.message; }
  }
  period.addEventListener('change', render); anchor.addEventListener('change', render);
  document.addEventListener('pomodoro-updated', (event) => { if (event.detail === START_POMODORO) void load(); });
  chromeApi.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.siteTimeLimiter?.newValue?.statisticsDatabase !== changes.siteTimeLimiter?.oldValue?.statisticsDatabase) void load();
  });
  root.querySelector('[data-export]').addEventListener('click', async () => {
    try {
      const result = await chromeApi.runtime.sendMessage({ type: EXPORT_STATISTICS });
      if (!result?.ok) throw new Error(result?.error?.message ?? 'Не удалось выгрузить базу.');
      const url = URL.createObjectURL(new Blob([decodeDatabase(result.data.database)], { type: 'application/vnd.sqlite3' }));
      const link = document.createElement('a'); link.href = url; link.download = 'pomodoro.sqlite'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { feedback.textContent = error.message; }
  });
  void load();
}

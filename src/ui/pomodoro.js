import { MODE_LABELS, pomodoroState } from '../core/pomodoro.js';
import { GET_STATE, START_POMODORO, STOP_POMODORO, SAVE_POMODORO, PAUSE_POMODORO, RESUME_POMODORO } from '../shared/messages.js';

export function mountPomodoro(document, chromeApi) {
  const root = document.querySelector('#pomodoro');
  if (!root) return;
  const pageView = root.classList.contains('pomodoro--page');
  root.innerHTML = `${pageView ? '' : '<div class="pomodoro__heading"><h2>Pomodoro</h2><a class="pomodoro__open" href="pomodoro.html" target="_blank" rel="noopener">Большой таймер ↗</a></div>'}<div class="pomodoro__modes"></div>
    <output class="pomodoro__clock" aria-label="Осталось времени">60:00</output>
    <p class="pomodoro__hint"></p><p class="pomodoro__hint">Все режимы запускаются вручную. Об окончании прозвучит сигнал.</p><div class="pomodoro__actions">
    <button type="button" class="button" data-start disabled>Начать работу</button>
    <button type="button" class="button button--quiet" data-pause disabled>Пауза</button>
    <button type="button" class="button button--quiet" data-stop disabled>Остановить</button></div>
    <p class="feedback" role="status"></p>
    <details class="pomodoro__settings"><summary>Длительность режимов</summary><form>
    <label>Работа, мин<input name="work" type="number" min="1" max="1440" required></label>
    <label>Короткий, мин<input name="short" type="number" min="1" max="1440" required></label>
    <label>Длинный, мин<input name="long" type="number" min="1" max="1440" required></label>
    <button class="button button--quiet" type="submit">Сохранить</button></form>
    <p class="pomodoro__hint">Изменения применятся к следующим запускам.</p></details>`;
  const clock = root.querySelector('output');
  const hint = root.querySelector('.pomodoro__hint');
  const feedback = root.querySelector('.feedback');
  const start = root.querySelector('[data-start]');
  const stop = root.querySelector('[data-stop]');
  const pause = root.querySelector('[data-pause]');
  const form = root.querySelector('form');
  let timer;
  let mode = 'work';
  let busy = false;
  let initialized = false;
  let awaitingNext = false;
  const buttons = Object.entries(MODE_LABELS).map(([key, label]) => {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = label;
    button.addEventListener('click', () => { mode = key; render(); });
    root.querySelector('.pomodoro__modes').append(button);
    return [key, button];
  });
  function render() {
    if (!timer) return;
    const remaining = timer.running ? Math.max(0, Math.ceil((timer.endsAtMs - Date.now()) / 1000)) : timer.paused ? Math.ceil(timer.remainingMs / 1000) : timer.durations[mode] * 60;
    clock.textContent = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
    clock.style.setProperty('--clock-digits', clock.textContent.length);
    if (pageView) document.title = `${clock.textContent} · ${MODE_LABELS[mode]}${timer.paused ? ' · Пауза' : ''} — Pomodoro`;
    for (const [key, button] of buttons) {
      button.disabled = timer.running || timer.paused || busy;
      button.setAttribute('aria-pressed', String(key === mode));
    }
    start.textContent = timer.paused ? 'Продолжить' : { work: 'Начать работу', short: 'Начать короткий перерыв', long: 'Начать длинный перерыв' }[mode];
    start.disabled = timer.running || busy;
    stop.disabled = !(timer.running || timer.paused) || busy;
    pause.disabled = !timer.running || busy;
    hint.textContent = timer.running
      ? `${MODE_LABELS[timer.mode]}. ${timer.mode === 'work' ? 'Музыкальные сайты заблокированы.' : 'Музыкальные сайты доступны без лимита.'}`
      : timer.paused ? `${MODE_LABELS[timer.mode]} на паузе. Музыкальные сайты доступны без лимита.`
      : `Готов к запуску. Коротких перерывов в цикле: ${timer.shortBreaks} из 2.`;
  }
  async function send(message) {
    if (busy) return;
    busy = true; render();
    try {
      const response = await chromeApi.runtime.sendMessage(message);
      if (!response?.ok) { feedback.textContent = response?.error?.message ?? 'Не удалось обновить таймер.'; return; }
      feedback.textContent = response.data.lastError?.message ?? '';
      const next = pomodoroState(response.data.state);
      if (!initialized || timer?.running || timer?.paused || next.running || next.paused) mode = next.mode;
      timer = next;
      if (!initialized || message.type === SAVE_POMODORO) {
        for (const key of Object.keys(MODE_LABELS)) form.elements.namedItem(key).value = timer.durations[key];
      }
      initialized = true;
      document.dispatchEvent(new CustomEvent('pomodoro-updated', { detail: message.type }));
    } catch (error) { feedback.textContent = error.message; }
    finally { busy = false; awaitingNext = false; render(); }
  }
  start.addEventListener('click', () => void send({ type: timer?.paused ? RESUME_POMODORO : START_POMODORO, payload: { mode } }));
  pause.addEventListener('click', () => void send({ type: PAUSE_POMODORO }));
  stop.addEventListener('click', () => void send({ type: STOP_POMODORO }));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const durations = Object.fromEntries(Object.keys(MODE_LABELS).map((key) => [key, Number(form.elements.namedItem(key).value)]));
    void send({ type: SAVE_POMODORO, payload: { durations } });
  });
  chromeApi.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.siteTimeLimiter?.newValue) return;
    const next = pomodoroState(changes.siteTimeLimiter.newValue.state);
    if (timer?.running || timer?.paused || next.running || next.paused) mode = next.mode;
    timer = next; render();
  });
  const interval = setInterval(() => {
    render();
    if (timer?.running && Date.now() >= timer.endsAtMs && !awaitingNext) {
      awaitingNext = true; void send({ type: GET_STATE });
    }
  }, 1000);
  globalThis.addEventListener('pagehide', () => clearInterval(interval), { once: true });
  void send({ type: GET_STATE });
}

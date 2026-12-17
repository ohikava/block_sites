import { GET_STATE, ADD_MUSIC_SITE, DELETE_MUSIC_SITE } from '../shared/messages.js';

export function mountMusic(document, chromeApi) {
  const form = document.querySelector('#music-form');
  const input = form.querySelector('input');
  const list = document.querySelector('#music-list');
  const feedback = document.querySelector('#music-feedback');
  async function send(message) {
    try {
      const result = await chromeApi.runtime.sendMessage(message);
      if (!result?.ok) throw new Error(result?.error?.message ?? 'Не удалось обновить список.');
      feedback.textContent = '';
      list.replaceChildren();
      for (const site of result.data.state.musicSites ?? []) {
        const item = document.createElement('li');
        const label = document.createElement('span'); label.textContent = site.domain;
        const button = document.createElement('button');
        button.className = 'button button--danger'; button.type = 'button'; button.textContent = 'Удалить';
        button.setAttribute('aria-label', `Удалить ${site.domain}`);
        button.addEventListener('click', () => void send({ type: DELETE_MUSIC_SITE, payload: { id: site.id } }));
        item.append(label, button); list.append(item);
      }
      return true;
    } catch (error) { feedback.textContent = error.message; return false; }
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const value = input.value;
    if (await send({ type: ADD_MUSIC_SITE, payload: { domain: value } }) && input.value === value) input.value = '';
  });
  void send({ type: GET_STATE });
}

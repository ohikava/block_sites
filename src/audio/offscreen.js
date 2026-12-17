let lastCompletionId;
let audio;
chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message?.target !== 'pomodoro-audio') return false;
  if (message.completionId === lastCompletionId) { respond({ ok: true }); return false; }
  const file = message.mode === 'work' ? 'work-complete.wav' : 'break-complete.wav';
  audio?.pause();
  audio = new Audio(chrome.runtime.getURL(`src/audio/${file}`));
  audio.volume = 0.65;
  audio.play().then(() => {
    lastCompletionId = message.completionId;
    respond({ ok: true });
  }, (error) => respond({ ok: false, error: error.message }));
  return true;
});

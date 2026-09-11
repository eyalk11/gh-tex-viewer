const ta = document.getElementById('preamble');
const msg = document.getElementById('msg');

function show(text, cls) {
  msg.textContent = text;
  msg.className = cls || '';
  setTimeout(() => { msg.textContent = ''; }, 2500);
}

chrome.storage.sync.get({ preamble: null }, (v) => {
  ta.value = v.preamble === null ? window.GHTeX.DEFAULT_PREAMBLE.trim() : v.preamble;
});

document.getElementById('save').addEventListener('click', () => {
  const n = Object.keys(window.GHTeX.harvestMacros(ta.value)).length;
  chrome.storage.sync.set({ preamble: ta.value }, () => show('Saved — ' + n + ' macros.', 'ok'));
});

document.getElementById('reset').addEventListener('click', () => {
  ta.value = window.GHTeX.DEFAULT_PREAMBLE.trim();
  chrome.storage.sync.set({ preamble: null }, () => show('Defaults restored.', 'ok'));
});

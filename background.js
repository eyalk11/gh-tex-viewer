chrome.action.onClicked.addListener((tab) => {
  if (!tab.id) return;
  chrome.tabs.sendMessage(tab.id, { type: 'ghtex-toggle' }).catch(() => {});
});

// The content script fetches through here: it runs under github.com's origin,
// so the redirect to raw.githubusercontent.com (ACAO: * with credentials) is
// blocked by CORS there. The service worker has host permissions and is not.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'ghtex-fetch') return false;
  fetch(msg.url, { credentials: 'include' })
    .then(async (r) => {
      if (!r.ok) throw new Error(r.status + ' ' + r.statusText);
      sendResponse({ ok: true, text: await r.text() });
    })
    .catch((e) => sendResponse({ ok: false, error: String(e.message || e) }));
  return true; // keep the channel open for the async response
});

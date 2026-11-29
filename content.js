/*
 * content.js — typeset GitHub's rendered markdown in place.
 *
 * GitHub already compiles the .md into <article class="markdown-body">, but
 * leaves \(..\) / \[..\] as raw text and has already eaten the backslashes in
 * \{ \} \\ \_ by the time it gets there, so the rendered DOM is not a usable
 * source.  We fetch the raw file, compile it ourselves (render.js) and swap
 * the article's content.  GitHub's own stylesheet then styles the result, so
 * it looks like the same page with the math fixed.
 */

(function () {
  'use strict';

  const RENDERABLE = /\.(md|markdown|mkd|mdown)$/i;
  const MARK = 'data-ghtex';

  /* ---------------- URL plumbing ---------------- */

  // https://github.com/{owner}/{repo}/blob/{ref}/{path...}
  function parseBlobUrl(href) {
    let u;
    try { u = new URL(href, location.href); } catch (e) { return null; }
    if (u.hostname !== 'github.com') return null;
    const m = /^\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/.exec(u.pathname);
    if (!m) return null;
    return { owner: m[1], repo: m[2], ref: m[3], path: decodeURIComponent(m[4]) };
  }

  // https://github.com/{owner}/{repo}  or  .../tree/{ref}/{dir...}  (overview page + README)
  function parseRepoUrl(href) {
    let u;
    try { u = new URL(href, location.href); } catch (e) { return null; }
    if (u.hostname !== 'github.com') return null;
    const m = /^\/([^/]+)\/([^/]+)(?:\/tree\/([^/]+)(?:\/(.+))?)?\/?$/.exec(u.pathname);
    if (!m) return null;
    return { owner: m[1], repo: m[2], ref: m[3] || 'HEAD', dir: m[4] ? decodeURIComponent(m[4]) : '' };
  }

  // the README's file name, from the edit link GitHub puts in the readme box
  function readmeCandidates(info) {
    const out = [];
    const a = document.querySelector('#readme a[href*="/edit/"], #readme a[href*="/blob/"], a[href*="/edit/"][href$=".md"]');
    if (a) {
      const m = /\/(?:edit|blob)\/[^/]+\/(.+?)(?:[?#].*)?$/.exec(a.getAttribute('href'));
      if (m && RENDERABLE.test(decodeURIComponent(m[1]))) out.push(decodeURIComponent(m[1]));
    }
    const base = info.dir ? info.dir + '/' : '';
    ['README.md', 'readme.md', 'Readme.md', 'README.markdown'].forEach((n) => out.push(base + n));
    return out;
  }

  // github.com/.../raw/... honours the session cookie, so private repos work
  // too; raw.githubusercontent.com would need a token.
  function rawUrl(info, path) {
    return 'https://github.com/' + info.owner + '/' + info.repo + '/raw/' +
      info.ref + '/' + (path || info.path).split('/').map(encodeURIComponent).join('/');
  }

  function resolveRelative(info, target) {
    const parts = (info.path.replace(/[^/]*$/, '') + target).split('/');
    const stack = [];
    for (const p of parts) {
      if (p === '.' || p === '') continue;
      if (p === '..') stack.pop();
      else stack.push(p);
    }
    return stack.join('/');
  }

  /* ---------------- user preamble (options page) ---------------- */

  let macroCache = null;
  function userMacros() {
    if (macroCache) return Promise.resolve(macroCache);
    return new Promise((resolve) => {
      chrome.storage.sync.get({ preamble: null }, (v) => {
        macroCache = v.preamble ? window.GHTeX.harvestMacros(v.preamble) : {};
        resolve(macroCache);
      });
    });
  }
  chrome.storage.onChanged.addListener(() => { macroCache = null; });

  function ensureKatexCss() {
    if (document.getElementById('ghtex-katex-css')) return;
    const link = document.createElement('link');
    link.id = 'ghtex-katex-css';
    link.rel = 'stylesheet';
    link.href = chrome.runtime.getURL('vendor/katex.min.css');
    document.head.appendChild(link);
  }

  /* ---------------- rendering ---------------- */

  // one raw fetch per file per page-load; GitHub re-mounts the article freely
  const sourceCache = new Map();
  async function fetchSource(info) {
    const url = rawUrl(info);
    if (!sourceCache.has(url)) {
      // via the service worker — see background.js for why not a direct fetch
      sourceCache.set(url, chrome.runtime.sendMessage({ type: 'ghtex-fetch', url }).then((res) => {
        if (!res || !res.ok) throw new Error(res ? res.error : 'no response from background');
        return res.text;
      }).catch((e) => { sourceCache.delete(url); throw e; }));
    }
    return sourceCache.get(url);
  }

  let enabled = true;
  let inflight = null;

  function findArticle() {
    return document.querySelector('article.markdown-body');
  }

  async function typeset(article, info, getSource) {
    article.setAttribute(MARK, 'pending');
    let text;
    try { text = await getSource(); }
    catch (e) {
      article.removeAttribute(MARK);
      console.warn('[gh-tex-viewer] fetch failed', e);
      return;
    }
    if (!article.isConnected || !enabled) { article.removeAttribute(MARK); return; }

    ensureKatexCss();
    const out = window.GHTeX.render(text, await userMacros());

    // keep GitHub's own rendering so the toggle can put it back
    const original = document.createElement('div');
    original.hidden = true;
    original.className = 'ghtex-original';
    while (article.firstChild) original.appendChild(article.firstChild);

    const ours = document.createElement('div');
    ours.className = 'ghtex-rendered';
    ours.innerHTML = out.html;
    ours.querySelectorAll('img[src]').forEach((img) => {
      const src = img.getAttribute('src');
      if (!/^(https?:|data:)/i.test(src)) img.src = rawUrl(info, resolveRelative(info, src));
    });

    article.append(original, ours);
    article.setAttribute(MARK, 'on');
    if (out.errors.length) console.warn('[gh-tex-viewer] math errors', out.errors);
    updateButton(out.errors.length);
  }

  function setEnabled(on) {
    enabled = on;
    let pending = false;
    document.querySelectorAll('[' + MARK + ']').forEach((article) => {
      const st = article.getAttribute(MARK);
      if (st === 'on' || st === 'off') {
        article.querySelector(':scope > .ghtex-original').hidden = on;
        article.querySelector(':scope > .ghtex-rendered').hidden = !on;
        article.setAttribute(MARK, on ? 'on' : 'off');
      }
    });
    if (on) tick();
    updateButton();
  }

  /* ---------------- toggle button ---------------- */

  function updateButton(errorCount) {
    const btn = document.querySelector('.ghtex-launch');
    if (!btn) return;
    btn.classList.toggle('ghtex-launch-on', enabled);
    btn.textContent = enabled ? 'TeX ✓' : 'TeX';
    if (typeof errorCount === 'number') {
      btn.title = enabled
        ? (errorCount ? errorCount + ' math error(s) — see console. Click to show GitHub\'s rendering (Alt+T)'
                      : 'Typeset by gh-tex-viewer. Click to show GitHub\'s rendering (Alt+T)')
        : 'Typeset the LaTeX in this file (Alt+T)';
    }
  }

  function injectButton() {
    if (document.querySelector('.ghtex-launch')) return;
    const host =
      document.querySelector('[data-testid="more-file-actions-button-nav-menu-wide"]')?.parentElement ||
      document.querySelector('.react-blob-header-edit-and-raw-actions') ||
      document.querySelector('.file-actions');
    const btn = document.createElement('button');
    btn.className = 'ghtex-launch';
    btn.type = 'button';
    btn.addEventListener('click', (e) => { e.preventDefault(); setEnabled(!enabled); });
    if (host) host.prepend(btn);
    else { btn.classList.add('ghtex-launch-floating'); document.body.appendChild(btn); }
    updateButton();
  }

  /* ---------------- driver ---------------- */

  // GitHub is a React/Turbo SPA and remounts the article whenever it likes,
  // so the driver is idempotent and just runs on a short poll.
  async function readmeSource(info) {
    let last;
    for (const p of readmeCandidates(info)) {
      try { return { path: p, text: await fetchSource({ owner: info.owner, repo: info.repo, ref: info.ref, path: p }) }; }
      catch (e) { last = e; }
    }
    throw last || new Error('README not found');
  }

  function findReadme() {
    return document.querySelector('#readme article.markdown-body') ||
      document.querySelector('#readme .markdown-body') ||
      document.querySelector('[data-testid="readme"] .markdown-body') ||
      document.querySelector('article.markdown-body');
  }

  function supportedPage() {
    const blob = parseBlobUrl(location.href);
    if (blob && RENDERABLE.test(blob.path)) return 'blob';
    if (parseRepoUrl(location.href) && findReadme()) return 'repo';
    if (/\/(issues|pull|discussions)\/\d+/.test(location.pathname)) return 'thread';
    return null;
  }

  let lastKind;
  function tick() {
    const kind = supportedPage();
    if (kind !== lastKind) { lastKind = kind; console.info('[gh-tex-viewer] page kind:', kind, location.pathname); }
    if (!kind) {
      document.querySelectorAll('.ghtex-launch').forEach((b) => b.remove());
      return;
    }
    injectButton();
    if (!enabled || inflight) return;

    if (kind === 'blob') {
      const article = findArticle();
      if (!article || article.hasAttribute(MARK)) return;
      const info = parseBlobUrl(location.href);
      inflight = typeset(article, info, () => fetchSource(info)).finally(() => { inflight = null; });
    } else if (kind === 'repo') {
      const article = findReadme();
      if (!article || article.hasAttribute(MARK)) return;
      const info = parseRepoUrl(location.href);
      inflight = (async () => {
        article.setAttribute(MARK, 'pending');
        try {
          const r = await readmeSource(info);
          console.info('[gh-tex-viewer] README source:', r.path);
          article.removeAttribute(MARK);
          const full = { owner: info.owner, repo: info.repo, ref: info.ref, path: r.path };
          await typeset(article, full, () => Promise.resolve(r.text));
        } catch (e) {
          article.removeAttribute(MARK);
          article.setAttribute(MARK, 'failed');
          console.warn('[gh-tex-viewer] README fetch failed', e);
        }
      })().finally(() => { inflight = null; });
    } else {
      // issue / PR / discussion comments: the raw markdown lives in the
      // (hidden) edit textarea of each comment
      const m = /^\/([^/]+)\/([^/]+)\//.exec(location.pathname);
      const info = { owner: m[1], repo: m[2], ref: 'HEAD', path: 'README.md' };
      for (const article of document.querySelectorAll('.comment-body.markdown-body, .markdown-body.comment-body, td.comment-body')) {
        if (article.hasAttribute(MARK)) continue;
        const box = article.closest('.js-comment, .timeline-comment, .js-discussion-comment, .edit-comment-hide')?.parentElement
          || article.closest('.js-comment-container, .js-timeline-item') || article.parentElement;
        const ta = box && box.querySelector('textarea[name$="[body]"], textarea.js-comment-field');
        if (!ta || !ta.value || !/\\[(\[]|\$|\\begin\{/.test(ta.value)) { article.setAttribute(MARK, 'skip'); continue; }
        inflight = typeset(article, info, () => Promise.resolve(ta.value)).finally(() => { inflight = null; });
        return;
      }
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 't' || e.key === 'T')) {
      if (supportedPage()) { e.preventDefault(); setEnabled(!enabled); }
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'ghtex-toggle') setEnabled(!enabled);
  });

  tick();
  document.addEventListener('turbo:load', tick);
  setInterval(tick, 700);
})();

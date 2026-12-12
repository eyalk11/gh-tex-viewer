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

  async function typeset(article, info, getSource, opts) {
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
    if (opts && opts.linkify) window.GHTeX.linkifyRefs(ours, info.owner, info.repo);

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
      typesetComments();
    }
  }

  /* ---------------- issue / PR / discussion comments ---------------- */

  // The comment's own edit form (only present when you may edit it) holds
  // the raw markdown.  It is a sibling of the rendered body, not an
  // ancestor, so search from the whole comment group.  GitHub usually defers
  // that form to an <include-fragment> loaded only when you click Edit, so
  // when the textarea is not in the page yet, fetch the fragment ourselves.
  const editFormCache = new Map();

  function commentGroup(article) {
    return article.closest('.timeline-comment-group, .js-comment-container, .js-comment, .review-comment');
  }

  function bodyTextarea(root) {
    for (const ta of root.querySelectorAll('textarea[name$="[body]"]')) {
      if (ta.id === 'new_comment_field' || ta.closest('.js-new-comment-form, #issuecomment-new')) continue;
      return ta;
    }
    return null;
  }

  async function commentSource(article) {
    const group = commentGroup(article);
    if (!group) return null;
    const ta = bodyTextarea(group);
    if (ta) return ta.value || ta.textContent || null;

    const frag = group.querySelector('include-fragment.js-comment-edit-form-deferred-include-fragment[src]');
    if (!frag) return null;
    const src = frag.getAttribute('src');
    if (!editFormCache.has(src)) {
      editFormCache.set(src, fetch(src, {
        credentials: 'same-origin',
        headers: { 'Accept': 'text/html', 'X-Requested-With': 'XMLHttpRequest' }
      }).then(async (r) => {
        if (!r.ok) throw new Error(r.status + ' ' + r.statusText);
        const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
        const t = bodyTextarea(doc);
        return t ? (t.value || t.textContent || null) : null;
      }).catch((e) => {
        console.warn('[gh-tex-viewer] edit form fetch failed', e);
        return null;
      }));
    }
    return editFormCache.get(src);
  }

  // GitHub keeps each formula's TeX on its <math-renderer>: as data-latex on
  // the MathML it produced, or as the raw "$..$" in a <pre> when its own
  // MathJax refused (e.g. "macros are not allowed: operatorname").
  function mathRendererTex(el) {
    const mml = el.querySelector('math[data-latex]');
    let tex = mml ? mml.getAttribute('data-latex') : (el.querySelector('pre') || el).textContent;
    if (tex == null) return null;
    tex = tex.trim();
    let display = el.classList.contains('js-display-math') || (mml && mml.getAttribute('display') === 'block');
    let m;
    if ((m = /^\$\$([\s\S]*)\$\$$/.exec(tex))) { tex = m[1]; display = true; }
    else if ((m = /^\$`([\s\S]*)`\$$/.exec(tex))) tex = m[1];
    else if ((m = /^\$([\s\S]*)\$$/.exec(tex))) tex = m[1];
    return tex ? { tex: tex.trim(), display: display } : null;
  }

  async function typesetCommentInPlace(article, source) {
    article.setAttribute(MARK, 'pending');
    ensureKatexCss();
    const macros = Object.assign({}, await userMacros(),
      window.GHTeX.harvestMacros(source || article.textContent));
    if (!article.isConnected) return;

    const original = document.createElement('div');
    original.className = 'ghtex-original';
    while (article.firstChild) original.appendChild(article.firstChild);
    const ours = original.cloneNode(true);
    ours.className = 'ghtex-rendered';
    original.hidden = true;

    const errors = [];
    ours.querySelectorAll('math-renderer').forEach((el) => {
      const t = mathRendererTex(el);
      if (!t) return;
      const span = document.createElement(t.display ? 'div' : 'span');
      span.className = 'ghtex-math';
      span.innerHTML = window.GHTeX.renderMath(t.tex, t.display, macros, errors);
      el.replaceWith(span);
    });

    article.append(original, ours);
    article.setAttribute(MARK, enabled ? 'on' : 'off');
    ours.hidden = !enabled;
    original.hidden = enabled;
    if (errors.length) console.warn('[gh-tex-viewer] math errors', errors);
  }

  async function typesetComment(article) {
    article.setAttribute(MARK, 'pending');
    const source = await commentSource(article);
    if (!article.isConnected) return;
    article.removeAttribute(MARK);

    const ghMath = article.querySelectorAll('math-renderer').length;
    if (source != null) {
      const ours = window.GHTeX.countMath(source);
      const latexDelims = /\\\(|\\\[|\\begin\{/.test(
        source.replace(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$|```[\s\S]*?```|`[^`\n]*`/g, ''));
      if (!ours && !latexDelims) { article.setAttribute(MARK, 'skip'); return; }
      // Re-render from source when GitHub's rendering lost math: \(..\) and
      // \[..\] lose their backslashes, and $..$ that GitHub did not
      // recognise (e.g. "rank-$n$") is left as text with its _ and \ eaten.
      // Otherwise fix GitHub's own math in place, which keeps its rich
      // #ref previews and task lists.
      if (latexDelims || ours > ghMath) {
        const m = /^\/([^/]+)\/([^/]+)\//.exec(location.pathname);
        const info = { owner: m[1], repo: m[2], ref: 'HEAD', path: 'README.md' };
        await typeset(article, info, () => Promise.resolve(source), { linkify: true });
        return;
      }
    }
    // No source (someone else's comment) or nothing GitHub missed.  With no
    // math elements yet, check again next tick: the body may still be loading.
    if (ghMath) await typesetCommentInPlace(article, source);
  }

  function typesetComments() {
    const bodies = document.querySelectorAll(
      '.comment-body.markdown-body:not(.js-preview-body), td.comment-body:not(.js-preview-body)');
    for (const article of bodies) {
      if (article.hasAttribute(MARK)) continue;
      typesetComment(article).catch((e) => {
        console.warn('[gh-tex-viewer] comment typeset failed', e);
        article.setAttribute(MARK, 'failed');
      });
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

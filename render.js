/*
 * render.js — compile a mixed Markdown + LaTeX source into HTML.
 *
 * Why not pandoc: pandoc's markdown reader owns the whole file, so LaTeX that
 * happens to contain markdown-significant characters (_, *, backslashes, blank
 * lines inside \[..\]) gets mangled, and \(..\) is not a math delimiter it
 * recognises in `markdown` mode at all.  The fix is to tokenise math *first*,
 * hide it behind opaque placeholders, run the markdown compiler on what is
 * left, and put the typeset math back afterwards.
 *
 * Order matters: code spans are hidden before math (so `$x$` inside a code
 * fence stays literal), math is hidden before markdown.
 */

(function (global) {
  'use strict';

  const SEP = '\u2063'; // invisible separator: no meaning to any markdown rule
  const PH = (kind, i) => SEP + kind + i + SEP;
  const PH_RE = new RegExp(SEP + '([MC])(\\d+)' + SEP, 'g');

  const MATH_ENVS = new Set([
    'equation', 'equation*', 'align', 'align*', 'aligned', 'alignat',
    'alignat*', 'gather', 'gather*', 'gathered', 'multline', 'multline*',
    'split', 'cases', 'rcases', 'array', 'matrix', 'pmatrix', 'bmatrix',
    'Bmatrix', 'vmatrix', 'Vmatrix', 'smallmatrix', 'CD'
  ]);

  /* ------------------------------------------------------------------ *
   * Pass 1: pull out code fences and inline code spans.
   * ------------------------------------------------------------------ */
  function extractCode(src, store) {
    let out = '';
    let i = 0;
    const n = src.length;

    while (i < n) {
      const atLineStart = i === 0 || src[i - 1] === '\n';
      const c = src[i];

      // fenced block: ``` or ~~~ at the start of a line
      if (atLineStart && (c === '`' || c === '~')) {
        const m = /^([`~]{3,})([^\n]*)\n?/.exec(src.slice(i));
        if (m) {
          const fence = m[1];
          const bodyStart = i + m[0].length;
          const closeRe = new RegExp('^[ \\t]*' + fence[0] + '{' + fence.length + ',}[ \\t]*$', 'm');
          const rest = src.slice(bodyStart);
          const cm = closeRe.exec(rest);
          const body = cm ? rest.slice(0, cm.index) : rest;
          const end = cm ? bodyStart + cm.index + cm[0].length : n;
          store.push({ display: true, lang: m[2].trim(), text: body.replace(/\n$/, '') });
          out += PH('C', store.length - 1);
          i = end;
          continue;
        }
      }

      // inline code span: a run of k backticks closed by another run of k
      if (c === '`') {
        const run = /^`+/.exec(src.slice(i))[0];
        const rest = src.slice(i + run.length);
        const close = rest.indexOf(run);
        if (close !== -1 && !rest.slice(0, close).includes('\n\n')) {
          store.push({ display: false, text: rest.slice(0, close) });
          out += PH('C', store.length - 1);
          i += run.length + close + run.length;
          continue;
        }
      }

      out += c;
      i++;
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   * Pass 2: pull out math.
   * ------------------------------------------------------------------ */
  function extractMath(src, store) {
    let out = '';
    let i = 0;
    const n = src.length;

    const take = (tex, display, skipTo) => {
      store.push({ tex: tex, display: display });
      out += PH('M', store.length - 1);
      i = skipTo;
    };

    while (i < n) {
      const c = src[i];

      // An unterminated opener must not swallow the rest of the document: if
      // the next delimiter we meet is another opener of the same kind, this
      // one was never closed, so emit it literally.  Real notes do contain
      // unbalanced \[ — one bad equation should cost one equation.
      const paired = (open, close) => {
        const end = src.indexOf(close, i + 2);
        if (end === -1) return -1;
        const nextOpen = src.indexOf(open, i + 2);
        return (nextOpen !== -1 && nextOpen < end) ? -1 : end;
      };

      if (c === '\\') {
        if (src.startsWith('\\[', i)) {
          const end = paired('\\[', '\\]');
          if (end !== -1) { take(src.slice(i + 2, end), true, end + 2); continue; }
        }
        if (src.startsWith('\\(', i)) {
          const end = paired('\\(', '\\)');
          if (end !== -1) { take(src.slice(i + 2, end), false, end + 2); continue; }
        }
        const be = /^\\begin\{([^}]+)\}/.exec(src.slice(i));
        if (be && MATH_ENVS.has(be[1])) {
          const endTok = '\\end{' + be[1] + '}';
          const end = src.indexOf(endTok, i);
          if (end !== -1) {
            // keep \begin/\end: KaTeX needs the environment itself
            take(src.slice(i, end + endTok.length), true, end + endTok.length);
            continue;
          }
        }
        // any other backslash escape passes through untouched (covers \$, \\)
        out += src.slice(i, i + 2);
        i += 2;
        continue;
      }

      if (c === '$') {
        if (src.startsWith('$$', i)) {
          const end = src.indexOf('$$', i + 2);
          if (end !== -1) { take(src.slice(i + 2, end), true, end + 2); continue; }
        } else {
          // $...$ must open and close on the same line, must not open on
          // whitespace, and must not close on whitespace.  Without the
          // same-line rule a stray '$' (a shell variable in an indented code
          // block, a price) pairs with one paragraphs away and eats the text
          // in between.
          const eol = src.indexOf('\n', i + 1);
          const line = src.slice(i + 1, eol === -1 ? n : eol);
          const m = /^(\S(?:[^$]*[^$\s\\])?)\$(?!\d)/.exec(line);
          if (m) { take(m[1], false, i + 1 + m[0].length); continue; }
        }
      }

      out += c;
      i++;
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   * Macro harvesting: \newcommand / \def / \DeclareMathOperator written
   * outside any math span still has to reach KaTeX.
   * ------------------------------------------------------------------ */
  function harvestMacros(src) {
    const macros = {};
    const re = /\\(newcommand|renewcommand|providecommand|def|DeclareMathOperator\*?)\s*\{?(\\[A-Za-z@]+)\}?\s*(\[\d+\])?\s*(\[[^\]]*\])?\s*\{/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      const body = balancedBraceBody(src, re.lastIndex - 1);
      if (body === null) continue;
      if (m[1].startsWith('DeclareMathOperator')) {
        macros[m[2]] = '\\operatorname' + (m[1].endsWith('*') ? '*' : '') + '{' + body + '}';
      } else {
        macros[m[2]] = body;
      }
      re.lastIndex = re.lastIndex - 1 + body.length + 2;
    }
    return macros;
  }

  function balancedBraceBody(s, openIdx) {
    if (s[openIdx] !== '{') return null;
    let depth = 0;
    for (let i = openIdx; i < s.length; i++) {
      if (s[i] === '\\') { i++; continue; }
      if (s[i] === '{') depth++;
      else if (s[i] === '}') { depth--; if (depth === 0) return s.slice(openIdx + 1, i); }
    }
    return null;
  }


  /* ------------------------------------------------------------------ *
   * A default preamble.  Maths notes routinely use shorthands that were
   * never defined in the file itself; without these every occurrence is a
   * red "undefined control sequence".  Editable on the options page.
   * ------------------------------------------------------------------ */
  const DEFAULT_PREAMBLE = String.raw`
\newcommand{\E}{\mathbb{E}}
\newcommand{\R}{\mathbb{R}}
\newcommand{\N}{\mathbb{N}}
\newcommand{\Z}{\mathbb{Z}}
\newcommand{\F}{\mathbb{F}}
\newcommand{\Ftwo}{\mathbb{F}_2}
\newcommand{\eps}{\varepsilon}
\DeclareMathOperator{\Inf}{Inf}
\DeclareMathOperator{\SE}{SE}
\DeclareMathOperator{\TC}{TC}
\DeclareMathOperator{\DTC}{DTC}
\DeclareMathOperator{\Var}{Var}
\DeclareMathOperator{\Ent}{Ent}
\DeclareMathOperator{\supp}{supp}
\DeclareMathOperator{\Tr}{Tr}
\DeclareMathOperator{\JSD}{JSD}
\newcommand{\mbox}[1]{\text{#1}}
\newcommand{\qed}{\blacksquare}
\newcommand{\Prb}{\Pr}
\newcommand{\cA}{\mathcal{A}}
\newcommand{\cB}{\mathcal{B}}
\newcommand{\cC}{\mathcal{C}}
\newcommand{\cD}{\mathcal{D}}
\newcommand{\cE}{\mathcal{E}}
\newcommand{\cF}{\mathcal{F}}
\newcommand{\cG}{\mathcal{G}}
\newcommand{\cH}{\mathcal{H}}
\newcommand{\cI}{\mathcal{I}}
\newcommand{\cK}{\mathcal{K}}
\newcommand{\cL}{\mathcal{L}}
\newcommand{\cM}{\mathcal{M}}
\newcommand{\cN}{\mathcal{N}}
\newcommand{\cP}{\mathcal{P}}
\newcommand{\cQ}{\mathcal{Q}}
\newcommand{\cR}{\mathcal{R}}
\newcommand{\cS}{\mathcal{S}}
\newcommand{\cT}{\mathcal{T}}
\newcommand{\cX}{\mathcal{X}}
\newcommand{\cY}{\mathcal{Y}}
\newcommand{\cZ}{\mathcal{Z}}
`;

  const DEFAULT_MACROS = harvestMacros(DEFAULT_PREAMBLE);

  /* ------------------------------------------------------------------ */
  function esc(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function codeHtml(item) {
    if (!item.display) return '<code>' + esc(item.text) + '</code>';
    const cls = item.lang ? ' class="language-' + esc(item.lang.split(/\s+/)[0]) + '"' : '';
    return '<pre><code' + cls + '>' + esc(item.text) + '</code></pre>';
  }

  // Things that are legal LaTeX but meaningless to KaTeX, plus HTML entities
  // that a markdown generator may already have escaped inside the math.
  function sanitizeTex(tex) {
    return tex
      .replace(/\\(?:label|notag|nonumber|qedhere|allowdisplaybreaks|noalign|intertext)\s*(?:\{[^{}]*\})?/g, '')
      .replace(/&(gt|lt|amp|quot|#39);/g,
        (m, e) => ({ gt: '>', lt: '<', amp: '&', quot: '"', '#39': "'" })[e]);
  }

  function mathHtml(item, macros, errors) {
    item = { tex: sanitizeTex(item.tex), display: item.display };
    try {
      return global.katex.renderToString(item.tex, {
        displayMode: item.display,
        throwOnError: true,
        strict: false,
        trust: (ctx) => (ctx.command === '\\href' || ctx.command === '\\url') &&
          !/^\s*(?:javascript|data|vbscript):/i.test(ctx.url || ''),
        macros: macros
      });
    } catch (e) {
      errors.push({ tex: item.tex, message: String(e.message || e) });
      const cls = 'ghtex-matherr' + (item.display ? ' ghtex-matherr-block' : '');
      return '<span class="' + cls + '" title="' + esc(String(e.message || e)) +
        '">' + esc((item.display ? '\\[' : '\\(') + item.tex + (item.display ? '\\]' : '\\)')) + '</span>';
    }
  }

  /**
   * render(source) -> { html, errors, macros }
   */
  function render(source, extraMacros) {
    const code = [];
    const math = [];
    const errors = [];

    // precedence: a file-local definition beats the user's global preamble
    const macros = Object.assign({}, DEFAULT_MACROS, extraMacros || {}, harvestMacros(source));
    let s = extractCode(source, code);
    s = extractMath(s, math);

    let html = global.marked.parse(s, { gfm: true, breaks: false, mangle: false, headerIds: true });
    if (global.DOMPurify) html = global.DOMPurify.sanitize(html);

    const expand = (kind, idx) => {
      const i = parseInt(idx, 10);
      return kind === 'C' ? codeHtml(code[i]) : mathHtml(math[i], macros, errors);
    };

    // A placeholder alone in a paragraph was a block: unwrap the <p> so we do
    // not end up with <pre> or a display equation nested inside it.
    html = html.replace(
      new RegExp('<p>\\s*' + SEP + '([MC])(\\d+)' + SEP + '\\s*</p>', 'g'),
      (m, k, i) => expand(k, i)
    );
    html = html.replace(PH_RE, (m, k, i) => expand(k, i));

    return { html: html, errors: errors, macros: macros };
  }

  // one formula, for typesetting GitHub's own <math-renderer> nodes in place
  function renderMath(tex, display, macros, errors) {
    return mathHtml({ tex: tex, display: !!display },
      Object.assign({}, DEFAULT_MACROS, macros || {}), errors || []);
  }

  // How many formulas render() would typeset.  A comment where GitHub made
  // fewer <math-renderer>s than this has math GitHub left as raw text.
  function countMath(source) {
    const math = [];
    extractMath(extractCode(source, []), math);
    return math.length;
  }

  /* ------------------------------------------------------------------ *
   * A comment re-rendered from source loses GitHub's autolinks; put the
   * common ones back: #123, owner/repo#123 and @user.
   * ------------------------------------------------------------------ */
  const REF_RE = /(^|[^\w/&#@])(?:@([A-Za-z\d][A-Za-z\d-]{0,38})|([\w.-]+\/[\w.-]+)?#(\d+))(?![\w-])/g;

  function linkifyRefs(root, owner, repo) {
    const doc = root.ownerDocument;
    const skip = (node) => node.parentElement.closest('a, code, pre, .katex, .ghtex-matherr');
    const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
    const nodes = [];
    while (walker.nextNode()) {
      if (/[#@]/.test(walker.currentNode.nodeValue) && !skip(walker.currentNode)) nodes.push(walker.currentNode);
    }
    for (const node of nodes) {
      const text = node.nodeValue;
      const frag = doc.createDocumentFragment();
      let last = 0;
      let m;
      REF_RE.lastIndex = 0;
      while ((m = REF_RE.exec(text)) !== null) {
        const start = m.index + m[1].length;
        const a = doc.createElement('a');
        if (m[2]) {
          a.href = 'https://github.com/' + m[2];
          a.className = 'user-mention';
        } else {
          a.href = 'https://github.com/' + (m[3] || owner + '/' + repo) + '/issues/' + m[4];
          a.className = 'issue-link';
        }
        a.textContent = text.slice(start, m.index + m[0].length);
        frag.append(text.slice(last, start), a);
        last = m.index + m[0].length;
      }
      if (last === 0) continue;
      frag.append(text.slice(last));
      node.replaceWith(frag);
    }
  }

  global.GHTeX = { render: render, renderMath: renderMath, countMath: countMath, linkifyRefs: linkifyRefs,
                   harvestMacros: harvestMacros, DEFAULT_MACROS: DEFAULT_MACROS,
                   DEFAULT_PREAMBLE: DEFAULT_PREAMBLE };
})(window);

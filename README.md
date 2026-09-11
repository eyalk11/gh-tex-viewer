# GitHub Markdown + TeX Viewer

A Chrome extension that renders a GitHub `.md` file as a typeset document:
the markdown is compiled, and the LaTeX inside it is rendered with KaTeX.

It exists because GitHub's own math support only recognises `$…$` and `$$…$$`.
Notes written with `\(…\)`, `\[…\]`, `\tag{}` and AMS environments — the normal
way to write LaTeX — show up as raw backslashes. Pandoc does not solve this
either: its markdown reader owns the whole file, so LaTeX containing `_`, `*`,
`\\` or blank lines gets mangled, and `\(…\)` is not a delimiter it recognises
in markdown mode.

## Install

1. `chrome://extensions` → enable **Developer mode**.
2. **Load unpacked** → pick this folder.

No build step; KaTeX 0.16.11 and marked 12.0.2 are vendored in `vendor/`
(MV3 forbids loading scripts from a CDN).

## Use

Nothing to click. Open any `.md` file page on `github.com` and the math is
typeset in place: the extension fetches the raw source, compiles it, and swaps
the result into the `article.markdown-body` GitHub already renders — so it is
the same page, styled by GitHub's own stylesheet, with the LaTeX fixed.

The **TeX ✓** button in the file toolbar (or **Alt+T**, or the extension's
toolbar icon) toggles back to GitHub's original rendering; GitHub's DOM is kept,
just hidden. Relative links keep working because the page URL is unchanged.
Private repositories work: the fetch goes through `github.com/…/raw/…`, which
honours your session cookie.

Why not just typeset the text GitHub already rendered? By the time it is in the
DOM, GitHub's markdown pass has consumed the backslashes in `\{`, `\}`, `\\`
and `\_`, so `\{0,1\}` has become `{0,1}` and every `align` line break is gone.
Only the raw file is a faithful source.

## How it works

`render.js` is the whole idea, in three passes:

1. **Hide code.** Fenced blocks and inline code spans are replaced by opaque
   placeholders, so `$PATH` in a shell snippet is never mistaken for math.
2. **Hide math.** `\(…\)`, `\[…\]`, `$…$`, `$$…$$` and the AMS environments
   are lifted out next, also behind placeholders.
3. **Compile.** marked sees only prose, then the placeholders are swapped for
   KaTeX output.

Two rules keep real-world notes from falling apart:

- **An unterminated `\[` costs one equation, not the rest of the file.** If the
  next delimiter met is another opener of the same kind, the first was never
  closed, so it is emitted literally. Repository notes do contain unbalanced
  `\[`, and without this a single typo swallows every heading below it.
- **`$…$` must open and close on the same line.** Otherwise a stray `$` — a
  shell variable in an indented code block, a price — pairs with one paragraphs
  away and eats the text in between.

A math expression that fails to parse is shown inline in amber with its source
intact and the KaTeX message on hover; it never takes the page down. The count
appears in the title bar, and the details go to the console.

## Macros

Notes routinely use shorthands (`\Inf`, `\SE`, `\cQ`, `\E`) that are defined in
a preamble the `.md` file does not have. Three sources are merged, later
winning over earlier:

1. a built-in default preamble (`DEFAULT_PREAMBLE` in `render.js`);
2. your own preamble, on the extension's **options page**;
3. any `\newcommand` / `\DeclareMathOperator` written in the file itself.

`\label`, `\notag`, `\nonumber`, `\qedhere` and friends are stripped before
KaTeX sees them, and HTML entities left inside math by a markdown generator
(`&gt;`, `&amp;`) are decoded.

## Scope

Markdown files containing LaTeX. It is not a LaTeX engine: a real `.tex`
document with a preamble, `\usepackage`, floats and bibliography is out of
scope — that needs a full TeX distribution, not KaTeX.

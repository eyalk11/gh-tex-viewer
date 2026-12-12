# Chrome Web Store listing — GitHub Markdown + TeX Viewer

Copy each block into the matching field in the developer console.

---

## Store listing tab

**Title** (from manifest): GitHub Markdown + TeX Viewer

**Summary** (from manifest description, 132 chars max):

```
Typeset GitHub .md files with KaTeX: renders \(..\), \[..\], $..$, $$..$$ and AMS math environments that GitHub leaves raw.
```

**Description:**

```
GitHub only recognises $…$ and $$…$$ as math. Notes written the normal LaTeX way — \(…\), \[…\], \tag{}, align, equation, cases and other AMS environments — show up on GitHub as raw backslashes.

GitHub Markdown + TeX Viewer fixes that. Open any .md file, README, issue or pull request on github.com and the LaTeX is typeset in place with KaTeX, inside GitHub's own page and styling.

WHAT IT DOES
• Renders \(…\), \[…\], $…$, $$…$$ and AMS environments (align, equation, gather, cases, …)
• Works on .md file pages, repository READMEs, and issue / pull request comments
• Works on private repositories, using your existing GitHub session
• Reads the raw file, so backslashes such as \{ \} \\ and \_ survive intact
• Code blocks and inline code are never mistaken for math
• An unclosed \[ breaks one equation, not the rest of the page
• A formula that fails to parse is shown in amber with its source, never breaking the page
• Custom macros: add your own preamble (\newcommand, \DeclareMathOperator) on the options page; definitions inside the file are honoured too

HOW TO USE
Nothing to click: open a .md page on github.com. The TeX ✓ button in the file toolbar, Alt+T, or the toolbar icon switches back to GitHub's original rendering.

PRIVACY
Everything runs locally in your browser. KaTeX, marked and DOMPurify are bundled with the extension. No analytics, no tracking, no data leaves your machine.

Not a full LaTeX engine: .tex documents with \usepackage, floats and bibliographies are out of scope.
```

**Category:** Developer Tools

**Language:** English

**Screenshots:** `store/screenshot-1-1280x800.png` (1280×800 PNG, no alpha)

**Store icon:** `icons/icon128.png` (128×128)

**Small promo tile (440×280):** optional; not made yet

**Official URL / Homepage:** https://github.com/eyalk11/gh-tex-viewer

**Support URL:** https://github.com/eyalk11/gh-tex-viewer/issues

---

## Privacy tab

**Single purpose:**

```
Render LaTeX math in Markdown files, READMEs, issues and pull requests on github.com, using KaTeX, inside GitHub's own page.
```

**Permission justification — storage:**

```
Saves the user's optional custom LaTeX preamble (macro definitions) from the options page with chrome.storage.sync, so it persists across sessions. Nothing else is stored.
```

**Permission justification — host permissions (github.com, raw.githubusercontent.com):**

```
The extension runs only on github.com. It fetches the raw source of the Markdown file being viewed (via github.com/…/raw/… and raw.githubusercontent.com), because GitHub's rendered HTML has already stripped the backslashes the LaTeX needs. The raw text is rendered locally and never sent anywhere else.
```

**Are you using remote code?** No, I am not using remote code.

```
All JavaScript (KaTeX 0.16.11, marked 12.0.2, DOMPurify) is bundled in the package. Nothing is loaded from a CDN or evaluated at runtime.
```

**Data usage:** tick nothing in the "What user data do you plan to collect" list. The extension collects none.

Tick all three certifications:
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:**

```
https://github.com/eyalk11/gh-tex-viewer/blob/main/PRIVACY.md
```

(Works only once the repository is public and PRIVACY.md is pushed to `main`.)

---

## Distribution tab

- Payments: Free
- Visibility: Public (or Unlisted while testing)
- Regions: All regions

## Test instructions tab

```
No login needed. Open any public GitHub .md file containing LaTeX, for example a file with \( x^2 \) or \begin{align} … \end{align}. The math renders automatically. Click the "TeX ✓" button (or press Alt+T) to toggle back to GitHub's original rendering.
```

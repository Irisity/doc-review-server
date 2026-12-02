/*
 * Copied from md-redline (https://github.com/dejuknow/md-redline) at commit
 * 250bd6a. THIRD_PARTY_NOTICES.md lists the file and any changes made to it.
 *
 * MIT License
 *
 * Copyright (c) 2026 Dennis Ju
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

/**
 * HTML comments addressed to a tool rather than a reader. The markdown format
 * hides a comment whose body starts with one of these prefixes, and renders
 * every other comment as text.
 *
 * md-redline lets each user switch these off one tool at a time. Here the
 * list is fixed, because the server and every browser must agree on the
 * rendered text.
 *
 * Matching runs after `trimStart`, is case-sensitive, and needs a whole word
 * when the prefix ends in a letter or digit. See `isHiddenComment` in the
 * pipeline. Most directives are lowercase, while a person's note opens with a
 * capital, so `more` hides `<!-- more -->` but not `<!-- More thought needed -->`.
 */
const HIDDEN_COMMENT_TOOLS: { id: string; label: string; prefixes: string[] }[] = [
  { id: 'alex', label: 'alex', prefixes: ['alex ignore', 'alex disable', 'alex enable'] },
  {
    id: 'all-contributors',
    label: 'all-contributors',
    prefixes: ['ALL-CONTRIBUTORS-LIST', 'ALL-CONTRIBUTORS-BADGE'],
  },
  {
    id: 'cspell',
    label: 'cSpell',
    prefixes: ['cSpell:', 'cspell:', 'spell-checker:', 'spellchecker:'],
  },
  { id: 'deno-fmt', label: 'Deno fmt', prefixes: ['deno-fmt-ignore'] },
  {
    id: 'doctoc',
    label: 'doctoc',
    prefixes: [
      'START doctoc',
      'END doctoc',
      "DON'T EDIT THIS SECTION",
      'DOCTOC SKIP',
      'DOCTOC EXCLUDE',
    ],
  },
  // The blog truncation marker.
  { id: 'docusaurus', label: 'Docusaurus', prefixes: ['truncate'] },
  {
    id: 'markdown-all-in-one',
    label: 'Markdown All in One',
    prefixes: ['omit from toc', 'omit in toc', 'no toc'],
  },
  {
    id: 'markdown-link-check',
    label: 'markdown-link-check',
    prefixes: ['markdown-link-check-disable', 'markdown-link-check-enable'],
  },
  // Kept as `toc`, its id since #124, where it shared a row with other tools.
  { id: 'toc', label: 'markdown-toc', prefixes: ['toc', 'tocstop'] },
  {
    id: 'markdownlint',
    label: 'markdownlint',
    prefixes: [
      'markdownlint-disable',
      'markdownlint-enable',
      'markdownlint-capture',
      'markdownlint-restore',
      'markdownlint-configure-file',
    ],
  },
  { id: 'prettier', label: 'Prettier', prefixes: ['prettier-ignore'] },
  // Hugo's summary divider, also Jekyll's and Hexo's usual excerpt separator.
  { id: 'read-more', label: 'Read-more cut', prefixes: ['more'] },
  {
    id: 'remark-lint',
    label: 'remark-lint',
    prefixes: ['lint disable', 'lint enable', 'lint ignore'],
  },
  { id: 'textlint', label: 'textlint', prefixes: ['textlint-disable', 'textlint-enable'] },
  // Bare `vale` covers every form: `vale off`, `vale Style.Rule = NO`, `vale style = X`.
  { id: 'vale', label: 'Vale', prefixes: ['vale'] },
  // The VS Code Markdown TOC extension's start and end markers. Labelled so it
  // can't be mistaken for the markdown-toc row.
  { id: 'markdown-toc-vscode', label: 'VS Code TOC', prefixes: ['TOC', '/TOC'] },
];

/** Every prefix that hides an HTML comment. */
export const HIDDEN_COMMENT_PREFIXES: readonly string[] = HIDDEN_COMMENT_TOOLS.flatMap(
  (tool) => tool.prefixes,
);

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

import DOMPurify from 'dompurify';

let mermaidModule: typeof import('mermaid') | null = null;
let initTheme: string | null = null;
let themeChangePromise: Promise<void> | null = null;
let renderQueue: Promise<unknown> = Promise.resolve();

const FLOWCHART_CONFIG = {
  useMaxWidth: true,
  wrappingWidth: 200,
  rankSpacing: 70,
} as const;

const VALID_MERMAID_THEMES = new Set(['default', 'dark', 'forest', 'neutral', 'base']);

async function getMermaid() {
  if (!mermaidModule) {
    mermaidModule = await import('mermaid');
    mermaidModule.default.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      // A diagram that can't be drawn leaves no error graphic on the page.
      // The caller shows its own message from the error render returns.
      suppressErrorRendering: true,
      theme: 'default',
      // Flowchart labels render as plain SVG <text> (not HTML inside
      // foreignObject) so they survive DOMPurify's strict SVG profile, which
      // strips foreignObject for XSS reasons. SVG <text> labels are styled
      // for comment highlights via applyMermaidSvgTextHighlight.
      htmlLabels: false,
      flowchart: FLOWCHART_CONFIG,
    });
    initTheme = 'default';
  }
  return mermaidModule.default;
}

// Maps the page's themes to mermaid theme names.
const THEME_MAP: Record<string, string> = {
  light: 'default',
  dark: 'dark',
};

export function getMermaidTheme(appTheme: string): string {
  if (VALID_MERMAID_THEMES.has(appTheme)) return appTheme;
  return THEME_MAP[appTheme] || 'default';
}

let renderCounter = 0;

export async function renderMermaidBlock(
  source: string,
  appTheme: string,
): Promise<{ svg: string } | { error: string }> {
  const run = async (): Promise<{ svg: string } | { error: string }> => {
    try {
      const mermaid = await getMermaid();
      const mermaidTheme = getMermaidTheme(appTheme);

      // Serialize theme changes to avoid concurrent re-initialization races.
      // After awaiting a pending promise, re-check in case a newer theme was
      // requested while we were waiting (rapid toggling).
      while (mermaidTheme !== initTheme) {
        if (!themeChangePromise) {
          const currentThemeChange = Promise.resolve().then(() => {
            mermaid.initialize({
              startOnLoad: false,
              securityLevel: 'strict',
              suppressErrorRendering: true,
              theme: mermaidTheme as Parameters<typeof mermaid.initialize>[0]['theme'],
              htmlLabels: false,
              flowchart: FLOWCHART_CONFIG,
            });
            initTheme = mermaidTheme;
          });
          const wrappedThemeChange = currentThemeChange.finally(() => {
            if (themeChangePromise === wrappedThemeChange) {
              themeChangePromise = null;
            }
          });
          themeChangePromise = wrappedThemeChange;
        }
        await themeChangePromise;
      }

      const id = `mermaid-svg-${++renderCounter}`;
      const { svg } = await mermaid.render(id, source.trim());
      // Mermaid emits sequence-diagram actor labels with `alignment-baseline`
      // on <text>, but per SVG spec that attribute only applies to <tspan>
      // and friends. Chrome ignores it on <text>, so the labels render below
      // the geometric centre of their boxes. Replace with `dominant-baseline`
      // (which Chrome honours on <text>) so labels are vertically centred.
      const baselineFixed = svg.replace(/\salignment-baseline=/g, ' dominant-baseline=');
      const cleanSvg = DOMPurify.sanitize(baselineFixed, {
        USE_PROFILES: { html: true, svg: true, svgFilters: true },
        // DOMPurify's SVG profile strips dominant-baseline by default; we need
        // it to vertically centre actor labels in sequence diagrams.
        ADD_ATTR: ['dominant-baseline'],
      });
      return { svg: cleanSvg };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  };

  const queuedRender = renderQueue.then(run, run);
  renderQueue = queuedRender.then(
    () => undefined,
    () => undefined,
  );
  return queuedRender;
}

/** Quick check if clean markdown contains any mermaid fenced code blocks */
export function hasMermaidBlocks(markdown: string): boolean {
  return /^```mermaid\s*$/m.test(markdown);
}

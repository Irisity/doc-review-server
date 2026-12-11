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

// The effect below clears the map with a setState call, as md-redline's own
// lint configuration allows.
/* eslint-disable react-hooks/set-state-in-effect */
import { useState, useEffect, useRef } from 'react';
import { getMermaidTheme, renderMermaidBlock } from '../lib/mermaid-renderer';

export interface MermaidResult {
  svg?: string;
  error?: string;
}

export const MERMAID_RENDER_DEBOUNCE_MS = 80;

/**
 * Pre-renders the Mermaid diagrams of a revision, given the code of each as
 * the server's rendered text holds it.
 * Returns a Map from trimmed source text → rendered SVG (or error).
 * Results are cached and only re-rendered when source or theme changes.
 */
export function useMermaidRenderer(
  diagramSources: readonly string[],
  theme: string,
  enabled = true,
): Map<string, MermaidResult> {
  const [svgMap, setSvgMap] = useState<Map<string, MermaidResult>>(new Map());
  const cacheRef = useRef<Map<string, { theme: string; result: MermaidResult }>>(new Map());
  const mermaidTheme = getMermaidTheme(theme);
  // The sources go through a key, so a new array with the same code renders nothing again.
  const sourcesKey = JSON.stringify(diagramSources);

  useEffect(() => {
    if (!enabled) {
      setSvgMap((prev) => (prev.size > 0 ? new Map() : prev));
      return;
    }

    const blocks = JSON.parse(sourcesKey) as string[];
    if (blocks.length === 0) {
      setSvgMap((prev) => (prev.size > 0 ? new Map() : prev));
      return;
    }

    let cancelled = false;
    let timeoutId: number | null = null;

    async function renderAll() {
      const newMap = new Map<string, MermaidResult>();
      const cache = cacheRef.current;

      for (const source of blocks) {
        // Use cache if same theme
        const cached = cache.get(source);
        if (cached && cached.theme === mermaidTheme) {
          newMap.set(source, cached.result);
          continue;
        }

        const result = await renderMermaidBlock(source, mermaidTheme);
        if (cancelled) return;

        const mermaidResult: MermaidResult =
          'svg' in result ? { svg: result.svg } : { error: result.error };
        newMap.set(source, mermaidResult);
        cache.set(source, { theme: mermaidTheme, result: mermaidResult });
      }

      if (!cancelled) {
        setSvgMap(newMap);
      }
    }

    timeoutId = window.setTimeout(() => {
      void renderAll();
    }, MERMAID_RENDER_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [sourcesKey, enabled, mermaidTheme]);

  return svgMap;
}

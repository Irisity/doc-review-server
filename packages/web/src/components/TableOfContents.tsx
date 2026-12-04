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

import { useRef, useEffect } from 'react';
/** A heading in the document, as the outline lists it. */
export interface TocHeading {
  id: string;
  text: string;
  level: number; // 1-6
}

interface Props {
  headings: TocHeading[];
  activeHeadingId: string | null;
  onHeadingClick: (id: string) => void;
}

const INDENT: Record<number, string> = {
  1: 'pl-2.5',
  2: 'pl-2.5',
  3: 'pl-6',
  4: 'pl-9',
  5: 'pl-9',
  6: 'pl-9',
};

export function TableOfContents({ headings, activeHeadingId, onHeadingClick }: Props) {
  const activeRef = useRef<HTMLButtonElement>(null);

  // Auto-scroll the active heading into view within the TOC panel
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeHeadingId]);

  if (headings.length === 0) {
    return (
      <div
        data-toc-panel
        className="flex flex-col items-center justify-center text-muted px-4 py-4"
      >
        <svg
          className="w-8 h-8 mb-2 opacity-40"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={1.5}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 12h.007v.008H3.75V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm-.375 5.25h.007v.008H3.75v-.008zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z"
          />
        </svg>
        <span className="text-xs">No headings</span>
      </div>
    );
  }

  return (
    <nav aria-label="Outline" data-toc-panel className="flex flex-col gap-px">
      {headings.map((h) => {
        const isActive = h.id === activeHeadingId;
        return (
          <button
            key={h.id}
            type="button"
            ref={isActive ? activeRef : undefined}
            aria-current={isActive ? 'location' : undefined}
            onClick={() => onHeadingClick(h.id)}
            className={`w-full text-left py-1 pr-2.5 rounded text-[13px] transition-colors ${INDENT[h.level] || 'pl-2.5'} ${
              isActive
                ? 'bg-accent-soft text-link font-semibold'
                : `${h.level <= 2 ? 'text-ink' : 'text-ink-2'} hover:bg-page-alt`
            }`}
            title={h.text}
          >
            <span className="block truncate">{h.text}</span>
          </button>
        );
      })}
    </nav>
  );
}

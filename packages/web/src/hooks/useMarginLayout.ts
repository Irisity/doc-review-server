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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolveCollisions, type MarginEntry } from '../lib/margin-layout';
import { measureAnchorTopsWithin } from '../lib/anchor-measure';

/**
 * The id the new-comment form takes in the layout. It lines up with the
 * element that carries `data-selection-mark`, the highlight of the selection
 * the form comments on.
 */
export const NEW_COMMENT_ID = 'new-comment';

export interface MarginLayout {
  tops: Map<string, number>;
  /**
   * Cards whose height has actually been measured. Everything else is placed
   * against a 120px estimate, which is shorter than a real card, so an
   * unmeasured card is positioned where it overlaps its neighbour and jumps
   * clear once the observer fires.
   *
   * Necessary but not sufficient for showing a card: a comment whose anchor has
   * not painted yet has no `anchorTops` entry, which resolveCollisions reads as
   * an orphan and stacks from 0. Pair this with `anchorTops` and the caller's
   * own set of highlights the paint pass could not place.
   */
  measuredIds: ReadonlySet<string>;
  anchorTops: Map<string, number>;
  /**
   * Whether the new-comment form's top comes from the selection that
   * `newCommentKey` names. A new selection can replace an old one directly, and
   * until the next measurement the form keeps the old selection's top.
   */
  newCommentPlaced: boolean;
  registerCardRef: (id: string, node: HTMLDivElement | null) => void;
  layerHeight: number;
}

/**
 * Owns all DOM measurement for the comment cards beside the document: anchor
 * positions, from painted highlights measured against `pageRef`, and card
 * heights. Pure layout math lives in resolveCollisions.
 *
 * `page` must hold both the document and the cards' layer, with the layer's
 * top at the page's top, and its first child must be the document's column.
 * It is null while the page shows no document.
 * `paintTick` must change each time the document repaints its highlights.
 * `newCommentKey` names the selection the new-comment form is on, and must
 * change whenever the selection does. It is null while no form is open.
 */
export function useMarginLayout(
  page: HTMLElement | null,
  ids: readonly string[],
  activeId: string | null,
  paintTick: number,
  newCommentKey: string | null,
): MarginLayout {
  const [anchorTops, setAnchorTops] = useState<Map<string, number>>(new Map());
  const [newCommentMeasuredFor, setNewCommentMeasuredFor] = useState<string | null>(null);
  const [heights, setHeights] = useState<Map<string, number>>(new Map());
  const cardNodes = useRef(new Map<string, HTMLDivElement>());
  const heightObserver = useRef<ResizeObserver | null>(null);
  const [remeasureTick, setRemeasureTick] = useState(0);
  const lastProseHeightRef = useRef<number | null>(null);
  const lastProseWidthRef = useRef<number | null>(null);

  // Reads the height of every card the rail shows, and keeps the old map when
  // none changed.
  const readHeights = useCallback(() => {
    const read = new Map<string, number>();
    for (const [id, node] of cardNodes.current) read.set(id, node.offsetHeight);
    setHeights((prev) => {
      let next: Map<string, number> | null = null;
      for (const [id, h] of read) {
        if (prev.get(id) === h) continue;
        next ??= new Map(prev);
        next.set(id, h);
      }
      return next ?? prev;
    });
  }, []);

  // Anchor measurement: one pass over painted highlights per trigger (paint
  // tick, card set change, or a late-reflow remeasure tick). Measured against
  // the page, which scrolls together with the highlights, so no scrollTop term
  // is needed.
  //
  // The pass reads the cards' heights too. A card can change height in the
  // same render that opens the form, such as an active card that collapses,
  // and the ResizeObserver reports that only after the rail has placed the
  // form. A placement from the old height would scroll the page to the wrong
  // place.
  useEffect(() => {
    if (!page) return;
    // The heights and positions come from the DOM that the page painted, so
    // they can only reach state from an effect that runs after the paint.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    readHeights();
    const next = measureAnchorTopsWithin(page);
    const selectionMark = page.querySelector('[data-selection-mark]');
    if (selectionMark) {
      next.set(
        NEW_COMMENT_ID,
        selectionMark.getBoundingClientRect().top - page.getBoundingClientRect().top,
      );
    }
    setAnchorTops((prev) => {
      if (prev.size === next.size) {
        let same = true;
        for (const [k, v] of next) {
          if (prev.get(k) !== v) {
            same = false;
            break;
          }
        }
        if (same) return prev;
      }
      return next;
    });
    // The document paints the selection's highlight before this effect runs,
    // so the measurement above belongs to the current selection. A selection
    // the document could not highlight counts too, and its form stacks at the
    // top.
    setNewCommentMeasuredFor(newCommentKey);
  }, [page, ids, paintTick, remeasureTick, newCommentKey, readHeights]);

  // Diagrams arriving and images loading can shift prose height after the
  // paint signal already fired. Watch the prose column itself and bump a
  // tick when its box actually changes, so the anchor-measurement effect
  // above re-runs and catches the late reflow.
  useEffect(() => {
    const prose = page?.firstElementChild;
    if (!prose) return;
    const ro = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (!box) return;
      if (box.height === lastProseHeightRef.current && box.width === lastProseWidthRef.current) {
        return;
      }
      lastProseHeightRef.current = box.height;
      lastProseWidthRef.current = box.width;
      setRemeasureTick((t) => t + 1);
    });
    ro.observe(prose);
    return () => ro.disconnect();
  }, [page]);

  // Card height measurement via one ResizeObserver over registered card nodes.
  const registerCardRef = useCallback((id: string, node: HTMLDivElement | null) => {
    const existing = cardNodes.current.get(id);
    if (existing && heightObserver.current) heightObserver.current.unobserve(existing);
    if (node) {
      cardNodes.current.set(id, node);
      heightObserver.current?.observe(node);
      setHeights((prev) => {
        const h = node.offsetHeight;
        if (prev.get(id) === h) return prev;
        const next = new Map(prev);
        next.set(id, h);
        return next;
      });
    } else {
      cardNodes.current.delete(id);
      setHeights((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
    }
  }, []);

  useEffect(() => {
    const ro = new ResizeObserver(readHeights);
    heightObserver.current = ro;
    for (const node of cardNodes.current.values()) ro.observe(node);
    return () => {
      ro.disconnect();
      heightObserver.current = null;
    };
  }, [readHeights]);

  const { tops, layerHeight, measuredIds } = useMemo(() => {
    const entries: MarginEntry[] = ids.map((id) => ({
      id,
      anchorTop: anchorTops.get(id) ?? null,
      height: heights.get(id) ?? 120, // estimate until measured
    }));
    const resolved = resolveCollisions(entries, activeId);
    let bottom = 0;
    for (const e of entries) {
      const top = resolved.get(e.id);
      if (top !== undefined) bottom = Math.max(bottom, top + e.height);
    }
    const measured = new Set(entries.filter((e) => heights.has(e.id)).map((e) => e.id));
    return { tops: resolved, layerHeight: bottom + 24, measuredIds: measured };
  }, [ids, anchorTops, heights, activeId]);

  const newCommentPlaced = newCommentKey !== null && newCommentMeasuredFor === newCommentKey;
  return { tops, anchorTops, newCommentPlaced, registerCardRef, layerHeight, measuredIds };
}

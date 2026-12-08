import type { ReviewDocument } from '../lib/api';
import { documentMark } from '../lib/checkpoints';
import { groupByRepository, splitPath } from '../lib/documents';

interface Props {
  documents: ReviewDocument[];
  currentId: string;
  /** How many open threads each document has, by document id. */
  openCounts?: ReadonlyMap<string, number>;
  onOpen: (documentId: string) => void;
}

/** The review's documents, grouped by repository, for the left panel. */
export function DocumentList({ documents, currentId, openCounts, onOpen }: Props) {
  const groups = groupByRepository(documents);
  return (
    <nav aria-label="Documents in this review" className="flex flex-col text-[13px]">
      {groups.map((group) => (
        <section key={group.repository} aria-label={group.repository}>
          <h3 className="px-2 pt-2.5 pb-1 text-[11px] font-semibold text-muted">
            {group.repository}
          </h3>
          <ul className="flex flex-col gap-px">
            {group.documents.map((document) => {
              const current = document.id === currentId;
              const { name, folder } = splitPath(document.path);
              const open = openCounts?.get(document.id) ?? 0;
              const mark = documentMark(document);
              return (
                <li key={document.id}>
                  <button
                    type="button"
                    title={`${document.repository} ${document.path}`}
                    aria-current={current ? 'page' : undefined}
                    onClick={() => onOpen(document.id)}
                    // The open document wears the colours of the document card's
                    // header, with an accent bar, so the entry reads as the tab
                    // that the card belongs to.
                    className={`w-full flex items-baseline gap-1.5 px-2 py-[5px] rounded text-left text-ink ${
                      current
                        ? 'bg-page-alt ring-1 ring-inset ring-line shadow-[inset_3px_0_0_var(--primary)]'
                        : 'hover:bg-page-alt'
                    }`}
                  >
                    <span className="truncate">
                      <span className={current ? 'font-semibold' : 'font-medium'}>{name}</span>
                      {folder && <span className="ml-1.5 text-[11px] text-muted">{folder}</span>}
                    </span>
                    {mark === 'reviewed' && (
                      <span
                        title="You marked the latest revision as reviewed."
                        className="flex-none text-open-ink"
                      >
                        <span aria-hidden="true">✓</span>
                        <span className="sr-only">, reviewed</span>
                      </span>
                    )}
                    {mark === 'new' && (
                      <span
                        title="This document has revisions newer than the one you marked as reviewed."
                        className="flex-none px-1.5 rounded-full bg-accent-soft text-link text-[10px] font-semibold uppercase"
                      >
                        New
                      </span>
                    )}
                    {open > 0 && (
                      <span className="ml-auto flex-none text-[11px] text-muted">
                        <span aria-hidden="true">{open}</span>
                        <span className="sr-only">
                          , {open} open {open === 1 ? 'comment' : 'comments'}
                        </span>
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </nav>
  );
}

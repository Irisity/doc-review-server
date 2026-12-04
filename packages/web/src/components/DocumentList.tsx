import type { ReviewDocument } from '../lib/api';
import { groupByRepository, splitPath } from '../lib/documents';

interface Props {
  documents: ReviewDocument[];
  currentId: string;
  onOpen: (documentId: string) => void;
}

/** The review's documents, grouped by repository, for the left panel. */
export function DocumentList({ documents, currentId, onOpen }: Props) {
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
              return (
                <li key={document.id}>
                  <button
                    type="button"
                    title={`${document.repository} ${document.path}`}
                    aria-current={current ? 'page' : undefined}
                    onClick={() => onOpen(document.id)}
                    className={`w-full flex items-baseline gap-1.5 px-2 py-[5px] rounded text-left ${
                      current ? 'bg-accent-soft text-link' : 'text-ink hover:bg-page-alt'
                    }`}
                  >
                    <span className="truncate">
                      <span className={current ? 'font-semibold' : 'font-medium'}>{name}</span>
                      {folder && <span className="ml-1.5 text-[11px] text-muted">{folder}</span>}
                    </span>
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

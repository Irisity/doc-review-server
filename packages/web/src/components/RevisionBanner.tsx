import type { Banner, BannerAction } from '../lib/checkpoints';

interface Props {
  banner: Banner;
  onAction: (action: BannerAction) => void;
  onDismiss: () => void;
}

function label(action: BannerAction): string {
  switch (action.kind) {
    case 'show-changes':
      return 'Show the changes';
    case 'open-latest':
      return `Open revision ${action.revision}`;
    case 'include-new':
      return 'Include the new changes';
    case 'only-new':
      return 'Show only the new changes';
  }
}

/**
 * The page's one banner about newer revisions. It never replaces the text
 * under the reader. It only offers the diff, the latest revision, or, in a
 * diff, a diff that reaches the latest revision from either of its sides.
 */
export function RevisionBanner({ banner, onAction, onDismiss }: Props) {
  return (
    <div
      role="status"
      aria-label="Newer revisions"
      className="flex flex-wrap items-center gap-x-3.5 gap-y-2 px-5 py-2 bg-accent-soft border-t border-accent-line text-ink"
    >
      <span>{banner.text}</span>
      {banner.actions.map((action) => (
        <button
          key={action.kind}
          type="button"
          className="text-link font-semibold underline"
          onClick={() => onAction(action)}
        >
          {label(action)}
        </button>
      ))}
      <button type="button" className="ml-auto text-muted underline" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

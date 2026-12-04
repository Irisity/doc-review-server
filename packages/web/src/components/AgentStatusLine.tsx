import type { AgentStatus } from '../lib/review-events';
import { formatSinceTime } from '../lib/revision-time';

interface Props {
  /** Null until the event stream gives the first status, and then the line shows nothing. */
  status: AgentStatus | null;
  now: Date;
}

/** Says whether the agent watches the review, and since when. */
export function AgentStatusLine({ status, now }: Props) {
  if (!status) return null;
  const since = formatSinceTime(status.since, now);
  return (
    <span className="flex items-center gap-1.5 text-muted text-[13px]">
      <span
        aria-hidden="true"
        className={`w-2 h-2 rounded-full ${status.watching ? 'bg-open-ink' : 'bg-line-input'}`}
      />
      {status.watching ? `Agent watching since ${since}` : `Agent not watching since ${since}`}
    </span>
  );
}

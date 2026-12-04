/**
 * Word a revision's time for the revision picker, such as "Today 10:42",
 * "Yesterday 17:48" or "1 Dec 09:05". Days and times are the reader's local
 * ones, and `locale` sets how the date and time are written.
 */
export function formatRevisionTime(iso: string, now: Date, locale?: string): string {
  return wordTime(iso, now, locale, { today: 'Today ', yesterday: 'Yesterday ' });
}

/**
 * Word a time to follow "since" in a sentence, such as "10:42" for a time
 * today, "yesterday 17:48" or "1 Dec 09:05". Days and times are the reader's
 * local ones, and `locale` sets how the date and time are written.
 */
export function formatSinceTime(iso: string, now: Date, locale?: string): string {
  return wordTime(iso, now, locale, { today: '', yesterday: 'yesterday ' });
}

function wordTime(
  iso: string,
  now: Date,
  locale: string | undefined,
  words: { today: string; yesterday: string },
): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const days = dayNumber(now) - dayNumber(at);
  if (days === 0) return `${words.today}${time}`;
  if (days === 1) return `${words.yesterday}${time}`;
  const date = at.toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    ...(at.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
  return `${date} ${time}`;
}

/** Days since the epoch in local time, so two times on one local day get the same number. */
function dayNumber(date: Date): number {
  return Math.round(
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() / 86_400_000,
  );
}

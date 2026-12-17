import { createContext } from 'react';

/** The text of a comment form that the reader has not posted yet. */
export interface Draft {
  text: string;
  sendToAgent: boolean;
  /** Whether the reader set Send to agent by hand, so the page leaves it alone. */
  chosen?: boolean;
}

/**
 * The page's unposted comment texts, by form, such as `reply:<thread id>`.
 * A form that unmounts while the page loads another revision finds its text
 * here when it mounts again, so a draft survives the switch.
 */
export type Drafts = Map<string, Draft>;

/** The drafts of the page. Without a provider, each form keeps its text only while it is mounted. */
export const DraftsContext = createContext<Drafts>(new Map());

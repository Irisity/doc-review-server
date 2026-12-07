import { createContext } from 'react';

/** What the page knows about the agent's progress on the review. */
export interface AgentProgress {
  watching: boolean;
  /** The newest sequence number the agent has read. */
  received: number;
}

/**
 * The agent's progress, for the thread cards that wait on it. Null while the
 * page doesn't know, such as before its event stream opens.
 */
export const AgentProgressContext = createContext<AgentProgress | null>(null);

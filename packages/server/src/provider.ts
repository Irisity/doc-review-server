import { userInfo } from 'node:os';
import type { User } from './user';

/**
 * Turns a request into a user. The server reaches identity only through this
 * interface, so a later provider, such as `devtunnels`, adds an
 * implementation and changes nothing else.
 */
export interface SignInProvider {
  /** The name that the server's `--provider` option selects it by. */
  readonly name: string;
  /**
   * The author. The agent acts for the author, so a request that carries the
   * agent token acts as this user.
   */
  readonly author: User;
  /** The user who sent a browser request, or null to reject the request. */
  identify(request: Request): User | null;
}

/**
 * The `local` provider. It treats every request as the operating system user,
 * so it serves only the author. The server binds to 127.0.0.1, so only
 * programs on the author's machine reach it.
 */
export function localProvider(username: string = userInfo().username): SignInProvider {
  const author: User = { id: `local:${username}`, name: username };
  return {
    name: 'local',
    author,
    identify: () => author,
  };
}

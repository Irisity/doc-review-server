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

import type { MiddlewareHandler } from 'hono';
import { problem } from './problem';

/**
 * Normalize a Host header value or an allowlist entry to a bare, comparable
 * hostname: strip an optional port, unwrap a bracketed IPv6 literal, drop the
 * trailing dot of an absolute FQDN, and lowercase.
 *
 * Both sides of the Host allowlist check go through this, which is the point.
 */
export function normalizeHostname(value: string): string {
  // Accept a whole URL. Strip the scheme, then everything from the first
  // path, query or fragment delimiter, so a trailing slash does not survive
  // into the comparison and silently never match.
  //
  // Truncating at `/` is safe on the Host-header side too. This check exists
  // only to stop browser-driven DNS rebinding, and a browser builds Host from
  // the URL authority, which cannot contain a path. A non-browser client could
  // send anything, but it could equally send `Host: localhost`, so there is
  // nothing here for it to bypass.
  let host = value
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/^\/\//, '');
  // Cut the path, query and fragment before anything else, so an `@` or `:`
  // appearing later in a URL cannot be mistaken for userinfo or a port.
  host = host.split(/[/?#]/)[0];
  // Drop userinfo. Browsers already strip userinfo before building the Host
  // header, so doing the same here just matches them.
  const at = host.lastIndexOf('@');
  if (at !== -1) host = host.slice(at + 1);
  if (host.startsWith('[')) {
    // Bracketed IPv6 literal, e.g. `[::1]:3001`.
    const close = host.indexOf(']');
    host = close === -1 ? host.slice(1) : host.slice(1, close);
  } else {
    host = host.split(':')[0];
  }
  return host.replace(/\.+$/, '').toLowerCase();
}

/** The loopback names that every provider accepts in the Host header. */
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '::1'];

/**
 * Reject a request whose Host header names a host the server doesn't list.
 * The server binds to 127.0.0.1, so a request reaching it either came from a
 * program on this machine, or from a browser whose DNS resolver returned
 * 127.0.0.1 for an attacker's host name. Checking the Host header closes that
 * DNS rebinding gap.
 *
 * `extraHosts` must already be normalized with `normalizeHostname`. The
 * `local` provider passes none, so requests that arrive through a tunnel are
 * turned away.
 */
export function hostCheck(extraHosts: readonly string[] = []): MiddlewareHandler {
  return async (c, next) => {
    const host = c.req.header('host');
    // A missing Host header can only come from an in-process caller, such as
    // a test calling `app.request`, never from a browser, which always sets
    // Host. An in-process caller already runs code on this machine, so it
    // passes. A header that is present but empty still gets checked, and
    // fails.
    if (host !== undefined) {
      const hostname = normalizeHostname(host);
      if (!LOOPBACK_HOSTS.includes(hostname) && !extraHosts.includes(hostname)) {
        return problem(
          c,
          400,
          'Unknown host',
          'The Host header names a host this server does not serve.',
        );
      }
    }
    await next();
  };
}

/**
 * Reject a request that the browser itself labels cross-site, using Fetch
 * Metadata. This is defence in depth only. It fails open when the header is
 * absent, as it is from the tool and from older browsers. The JSON body check
 * below is what guards the requests that change state.
 */
export function fetchSiteCheck(): MiddlewareHandler {
  return async (c, next) => {
    const site = c.req.header('sec-fetch-site');
    if (site && site !== 'same-origin' && site !== 'none') {
      return problem(c, 403, 'Cross-site request', 'This server accepts no cross-site requests.');
    }
    await next();
  };
}

/** The methods that change state. Each of them must carry a JSON body. */
const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];

/**
 * Require `application/json` on every method that changes state. A
 * cross-site page can send a form or a `text/plain` body without a CORS
 * preflight, but never a JSON one, so this check blocks cross-site request
 * forgery.
 */
export function jsonBodyCheck(): MiddlewareHandler {
  return async (c, next) => {
    if (WRITE_METHODS.includes(c.req.method)) {
      const mediaType = (c.req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (mediaType !== 'application/json') {
        return problem(
          c,
          415,
          'Unsupported media type',
          'A request that changes state must have the Content-Type application/json.',
        );
      }
    }
    await next();
  };
}

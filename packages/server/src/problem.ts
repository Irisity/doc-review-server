import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

/** One request parameter that a 400 response rejects, and why. */
export interface InvalidParam {
  name: string;
  reason: string;
}

/**
 * An RFC 9457 Problem Details response. Every error the API returns uses
 * this shape, as the REST API guide requires of a new API.
 */
export function problem(
  c: Context,
  status: ContentfulStatusCode,
  title: string,
  detail: string,
  invalidParams?: InvalidParam[],
): Response {
  return c.body(
    JSON.stringify({ title, status, detail, ...(invalidParams && { invalidParams }) }),
    status,
    { 'Content-Type': 'application/problem+json' },
  );
}

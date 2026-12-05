/**
 * `fetch` that gives up when no response arrives in time.
 *
 * Every gateway call goes through this. Without it, a request the browser
 * queued and never sent, or one sent to a server that accepts the connection
 * and never answers, leaves a promise pending forever: a medium switch sits
 * on its transition screen indefinitely, with no error and no way back.
 *
 * The clock covers waiting for the response HEADERS only. Once they arrive
 * the timer is cleared, so a streamed body (a chat turn padded with keepalive
 * whitespace while the agent works) is never cut off part-way. A
 * reply that has started arriving is a working reply.
 */

/** `/handoff`, `/escalate`, `/say`, chat `log` and `end`: quick server work. */
export const GATEWAY_TIMEOUT_MS = 15_000;
/** A chat turn. The gateway streams these, so headers come early. */
export const CHAT_TURN_TIMEOUT_MS = 30_000;
/**
 * Opening a conversation. Not streamed: the gateway answers only once the
 * agent's config is fetched and its greeting composed, so this one waits for
 * a whole model turn.
 */
export const CHAT_START_TIMEOUT_MS = 45_000;

export class FetchTimeoutError extends Error {
  constructor(ms: number) {
    super(`No response after ${Math.round(ms / 1000)}s`);
    this.name = 'FetchTimeoutError';
  }
}

export async function fetchWithTimeout(
  input: string,
  init: RequestInit,
  ms: number
): Promise<Response> {
  if (!(ms > 0) || typeof AbortController === 'undefined') return fetch(input, init);

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut) throw new FetchTimeoutError(ms);
    throw err;
  } finally {
    // Headers are in (or the request failed). Leave the body alone.
    clearTimeout(timer);
  }
}

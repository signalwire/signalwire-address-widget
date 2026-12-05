/**
 * How the widget behaves when the gateway doesn't cooperate.
 *
 * Two failures reached production. A voice-to-chat switch whose /handoff
 * request never got an answer left the transition screen up indefinitely; the
 * caller pressed Chat again, then gave up and closed the widget. And a
 * conversation the chat service no longer had answered 404, which the widget
 * didn't count as "this handle is dead", so every later message failed the
 * same way. These tests pin the fixes: every gateway request gives up, and a
 * 404 drops the handle so the next message starts fresh.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import './AddressWidget';
import type { AddressWidget } from './AddressWidget';
import {
  fetchWithTimeout,
  FetchTimeoutError,
  GATEWAY_TIMEOUT_MS,
  CHAT_TURN_TIMEOUT_MS,
  CHAT_START_TIMEOUT_MS
} from './lib/fetch-timeout';
import { ChatClient, GatewayError } from './lib/chat-client';
import { ChatSession, CONVERSATION_GONE_ERROR } from './lib/chat-session';
import type { ChatSessionCallbacks } from './lib/chat-session';

const HANDLE_KEY = 'sw-chat-handle';

/** A fetch that never answers but, like the real one, rejects when aborted. */
function hangingFetch() {
  return vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        );
      })
  );
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers }
  });
}

/** Answers each call with the next response in the list. */
function scriptedFetch(...responses: Response[]) {
  const queue = [...responses];
  return vi.fn(async () => {
    const next = queue.shift();
    if (!next) throw new Error('unexpected extra request');
    return next;
  });
}

function bodyOf(call: unknown[]): Record<string, unknown> {
  return JSON.parse(String((call[1] as RequestInit).body));
}

beforeEach(() => {
  sessionStorage.clear();
  document.body.innerHTML = '';
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('fetchWithTimeout', () => {
  it('gives up when no response arrives in time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('fetch', hangingFetch());
    const pending = fetchWithTimeout('https://gw.test/', {}, 1000);
    const outcome = expect(pending).rejects.toBeInstanceOf(FetchTimeoutError);
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
  });

  it('does not abort a response whose headers arrived in time', async () => {
    // A streamed chat turn keeps arriving long after its headers; cutting it
    // off at the deadline would kill a reply that is working.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        signal = init?.signal ?? undefined;
        return json({ ok: true });
      })
    );
    await fetchWithTimeout('https://gw.test/', {}, 1000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(signal?.aborted).toBe(false);
  });

  it('passes other failures through unchanged', async () => {
    const boom = new TypeError('Failed to fetch');
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(boom)));
    await expect(fetchWithTimeout('https://gw.test/', {}, 1000)).rejects.toBe(boom);
  });
});

describe('GatewayError.isHandleGone', () => {
  it('is decided by status alone: 401, 403 and 404 mean the handle is dead', () => {
    for (const s of [401, 403, 404]) expect(new GatewayError(s, 'x').isHandleGone).toBe(true);
    for (const s of [0, 200, 400, 409, 429, 500, 502]) {
      expect(new GatewayError(s, 'x').isHandleGone).toBe(false);
    }
  });
});

describe('ChatClient timeouts', () => {
  const client = () => new ChatClient({ gatewayUrl: 'https://gw.test/chat/', key: 'pk' });

  it('a log that gets no answer fails as "never reached", not a hang', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('fetch', hangingFetch());
    const pending = client().log();
    const outcome = expect(pending).rejects.toMatchObject({ status: 0 });
    await vi.advanceTimersByTimeAsync(GATEWAY_TIMEOUT_MS);
    await outcome;
  });

  it('a chat turn gets longer than the quick routes before it gives up', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fetchMock = hangingFetch();
    vi.stubGlobal('fetch', fetchMock);
    let settled = false;
    const pending = client()
      .chat('hello')
      .catch((e) => {
        settled = true;
        return e;
      });
    await vi.advanceTimersByTimeAsync(GATEWAY_TIMEOUT_MS);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(CHAT_TURN_TIMEOUT_MS - GATEWAY_TIMEOUT_MS);
    const err = await pending;
    expect(err).toBeInstanceOf(GatewayError);
    expect(err.status).toBe(0);
    expect(err.isHandleGone).toBe(false);
  });

  it('opening a conversation waits for a whole greeting turn', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('fetch', hangingFetch());
    let settled = false;
    const pending = client()
      .start()
      .catch((e) => {
        settled = true;
        return e;
      });
    await vi.advanceTimersByTimeAsync(CHAT_TURN_TIMEOUT_MS);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(CHAT_START_TIMEOUT_MS - CHAT_TURN_TIMEOUT_MS);
    expect((await pending).status).toBe(0);
  });
});

describe('ChatSession on a conversation the service no longer has', () => {
  function session() {
    const cb = {
      onAssistant: vi.fn(),
      onUser: vi.fn(),
      onRestored: vi.fn(),
      onNotice: vi.fn(),
      onLoading: vi.fn(),
      onError: vi.fn(),
      onResumed: vi.fn()
    } satisfies ChatSessionCallbacks;
    const s = new ChatSession({ gatewayUrl: 'https://gw.test/chat/', key: 'pk' }, cb);
    return { s, cb };
  }

  it('a 404 on a message drops the handle, says so, and the next message starts fresh', async () => {
    sessionStorage.setItem(HANDLE_KEY, 'old-handle');
    const fetchMock = scriptedFetch(
      json({ messages: [{ role: 'assistant', content: 'hi', timestamp: 1 }] }),
      json({ error: 'conversation not found' }, 404),
      json({ result: { response: 'new conversation' } }, 200, { 'X-Chat-Handle': 'new-handle' })
    );
    vi.stubGlobal('fetch', fetchMock);
    const { s, cb } = session();

    await s.restore();
    await s.send('first');
    expect(bodyOf(fetchMock.mock.calls[1]).handle).toBe('old-handle');
    expect(sessionStorage.getItem(HANDLE_KEY)).toBeNull();
    expect(cb.onError).toHaveBeenLastCalledWith(CONVERSATION_GONE_ERROR);

    await s.send('again');
    expect(bodyOf(fetchMock.mock.calls[2]).handle).toBeUndefined();
    expect(sessionStorage.getItem(HANDLE_KEY)).toBe('new-handle');
    expect(cb.onAssistant).toHaveBeenLastCalledWith('new conversation', undefined);
  });

  it('transient refusals keep the handle', async () => {
    for (const [status, reason] of [
      [409, 'chat in progress'],
      [429, 'rate limited'],
      [502, 'chat service unavailable']
    ] as const) {
      sessionStorage.setItem(HANDLE_KEY, 'live-handle');
      vi.stubGlobal(
        'fetch',
        scriptedFetch(
          json({ messages: [{ role: 'assistant', content: 'hi', timestamp: 1 }] }),
          json({ error: reason }, status)
        )
      );
      const { s, cb } = session();
      await s.restore();
      await s.send('hello');
      expect(sessionStorage.getItem(HANDLE_KEY)).toBe('live-handle');
      expect(cb.onError).toHaveBeenLastCalledWith(reason);
    }
  });

  it('a 404 on restore drops the stored handle without showing an error', async () => {
    sessionStorage.setItem(HANDLE_KEY, 'old-handle');
    vi.stubGlobal('fetch', scriptedFetch(json({ error: 'conversation not found' }, 404)));
    const { s, cb } = session();
    await s.restore();
    expect(sessionStorage.getItem(HANDLE_KEY)).toBeNull();
    expect(cb.onError).not.toHaveBeenCalledWith(expect.any(String));
  });

  it('a 404 opening a handed-over conversation drops that handle', async () => {
    vi.stubGlobal('fetch', scriptedFetch(json({ error: 'conversation not found' }, 404)));
    const { s } = session();
    await s.adoptHandle('handed-over');
    expect(sessionStorage.getItem(HANDLE_KEY)).toBeNull();
    expect(s.currentHandle).toBeNull();
  });
});

describe('switching a call to chat', () => {
  type Internals = {
    _handoffNonce: string | null;
    _switchingMedium: boolean;
    _switchTarget: string | null;
    _banner: { text: string } | null;
  };

  async function widget(): Promise<AddressWidget> {
    const el = document.createElement('signalwire-address') as AddressWidget;
    Object.assign(el, {
      token: 't',
      destination: '/public/agent',
      mode: 'both',
      gatewayUrl: 'https://gw.test/chat/',
      chatKey: 'pk',
      consentRequired: false
    });
    document.body.appendChild(el);
    await el.updateComplete;
    (el as unknown as Internals)._handoffNonce = 'nonce-1';
    return el;
  }

  it('gives up on a /handoff that never answers and stays on the call', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('fetch', hangingFetch());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const el = await widget();
    const i = el as unknown as Internals;

    const switching = el.switchToChat();
    expect(i._switchTarget).toBe('chat');
    await vi.advanceTimersByTimeAsync(GATEWAY_TIMEOUT_MS);
    await switching;

    expect(i._switchTarget).toBeNull();
    expect(i._switchingMedium).toBe(false);
    expect(i._banner?.text).toContain("Couldn't switch to text");
    // The nonce survives, so the caller can try again.
    expect(i._handoffNonce).toBe('nonce-1');
  });

  it('ignores a second press while the first is in flight', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fetchMock = hangingFetch();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const el = await widget();

    const first = el.switchToChat();
    await el.switchToChat();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://gw.test/chat/handoff');

    await vi.advanceTimersByTimeAsync(GATEWAY_TIMEOUT_MS);
    await first;
  });
});

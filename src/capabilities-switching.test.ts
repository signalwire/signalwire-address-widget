/**
 * `capabilities.type_to_talk` and `capabilities.voice_handoff`: what an agent
 * reads to decide whether to say "you can type that instead" or "press Start
 * a call". A flag that says yes when the caller has no such control sends
 * them looking for something that isn't there, so each one is pinned to the
 * same check the UI uses, not just to a list of options.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import './AddressWidget';
import type { AddressWidget } from './AddressWidget';

type Bag = Record<string, any>;
type Internals = {
  _buildCapabilities(medium?: 'voice' | 'chat'): Bag;
  _buildChatVariables(): Bag;
  _typeToTalkAvailable(): boolean;
  _call: unknown;
  _handoffNonce: string | null;
  _activeMedium: 'voice' | 'chat';
  _overlayState: string;
};

/** Everything both flags need; each test removes one piece. */
const FULL = {
  token: 'fake-sat',
  destination: '/public/agent',
  mode: 'both',
  gatewayUrl: 'https://gw.test/chat/',
  chatKey: 'pk_test',
  typeToTalk: true
};

async function make(props: Partial<Record<string, unknown>> = {}): Promise<AddressWidget> {
  const el = document.createElement('signalwire-address') as AddressWidget;
  el.consentRequired = false;
  Object.assign(el, FULL, props);
  document.body.appendChild(el);
  await el.updateComplete;
  return el;
}

function caps(el: AddressWidget, medium: 'voice' | 'chat' = 'voice'): Bag {
  return (el as unknown as Internals)._buildCapabilities(medium);
}

function internals(el: AddressWidget): Internals {
  return el as unknown as Internals;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('capabilities.type_to_talk', () => {
  it('is true when typing during a call is set up', async () => {
    expect(caps(await make()).type_to_talk).toBe(true);
  });

  it('is false without type-to-talk', async () => {
    expect(caps(await make({ typeToTalk: false })).type_to_talk).toBe(false);
  });

  it('is false without chat-key, because no call nonce is minted', async () => {
    // /say authorizes on the nonce, but the nonce is only issued when chat is
    // configured. Without it there is no composer, so the flag must say so.
    expect(caps(await make({ chatKey: '' })).type_to_talk).toBe(false);
  });

  it('is false without gateway-url', async () => {
    expect(caps(await make({ gatewayUrl: '' })).type_to_talk).toBe(false);
  });

  it('is false for mode="voice" and mode="chat"', async () => {
    expect(caps(await make({ mode: 'voice' })).type_to_talk).toBe(false);
    // chat never places a call to type into.
    expect(caps(await make({ mode: 'chat' })).type_to_talk).toBe(false);
  });

  it('agrees with whether the composer shows on a live call', async () => {
    for (const props of [{}, { typeToTalk: false }, { chatKey: '' }, { mode: 'voice' }]) {
      const el = await make(props);
      const i = internals(el);
      // What a live call with a minted nonce looks like to the render path.
      i._call = {};
      i._handoffNonce = 'nonce';
      i._activeMedium = 'voice';
      expect(i._typeToTalkAvailable()).toBe(caps(el).type_to_talk);
    }
  });
});

describe('capabilities.voice_handoff', () => {
  it('is true when a chat can be moved to a call', async () => {
    expect(caps(await make(), 'chat').voice_handoff).toBe(true);
  });

  it('does not depend on type-to-talk', async () => {
    expect(caps(await make({ typeToTalk: false }), 'chat').voice_handoff).toBe(true);
  });

  it('is false for mode="chat", which has nothing to escalate to', async () => {
    expect(caps(await make({ mode: 'chat' }), 'chat').voice_handoff).toBe(false);
  });

  it('is false without a token or a destination', async () => {
    expect(caps(await make({ token: '' }), 'chat').voice_handoff).toBe(false);
    expect(caps(await make({ destination: '' }), 'chat').voice_handoff).toBe(false);
  });

  it('agrees with whether the Start a call button renders', async () => {
    for (const props of [{}, { mode: 'chat' }, { token: '' }]) {
      const el = await make(props);
      const i = internals(el);
      i._overlayState = 'open';
      i._activeMedium = 'chat';
      el.requestUpdate();
      await el.updateComplete;
      const button = el.shadowRoot?.querySelector('[part="switch-to-voice"]');
      expect(!!button).toBe(caps(el, 'chat').voice_handoff);
    }
  });
});

describe('both flags on the chat payload', () => {
  it('carries the same values as the voice payload', async () => {
    // Capabilities describe configuration, so the transport doesn't change
    // them; only `medium` differs.
    const el = await make({ typeToTalk: false });
    const chat = internals(el)._buildChatVariables().capabilities;
    const voice = caps(el, 'voice');
    expect(chat.medium).toBe('chat');
    expect(chat.type_to_talk).toBe(voice.type_to_talk);
    expect(chat.voice_handoff).toBe(voice.voice_handoff);
    expect(chat.chat_handoff).toBe(voice.chat_handoff);
  });
});

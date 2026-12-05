# Changelog

## 0.6.1

### Fixed

- **A switch to text could hang forever.** Pressing Chat on a call sends
  `/handoff` to the gateway and waits. In production that request never got
  an answer, so the transition screen stayed up with no error and no way back
  to the call. Every gateway request (`/handoff`, `/escalate`, `/say`, and the
  chat endpoint) now gives up when no response arrives: after 15 seconds,
  30 for a chat turn, and 45 to open a conversation, since that waits for the
  greeting. Only the wait for response headers is timed, so a streamed reply
  is never cut off. A timed-out switch shows "Couldn't switch to text —
  staying on the call" and leaves the call up.
- **A second press of Chat during a switch is ignored.** It used to start a
  second `/handoff` with the same single-use nonce. When the first one then
  succeeded, the second's failure reset the switching guard mid-handoff, and
  the call ending under it could close the widget.
- **A conversation the service no longer has no longer traps the visitor.**
  The gateway answers `404` for it, which the widget didn't count as a dead
  handle, so every later message failed the same way. `404` now joins
  `401`/`403`: the widget drops the handle and says "That conversation has
  ended. Send your message again to start a new one." On page-load restore it
  is silent. `409`, `429` and `502` still keep the handle. The decision is
  made on the status alone, never the body text.

## 0.6.0

### Added

- **`capabilities.type_to_talk`** — the caller can type into a live voice
  call, so an agent can ask for an email address or order number in writing
  instead of having it spelled aloud. True when `type-to-talk` is on with
  `mode="both"` and chat configured, which is exactly when the composer
  appears on a call. Typed text still arrives as an ordinary caller turn via
  the gateway's `/say`.
- **`capabilities.voice_handoff`** — a chat can be moved to a call: the
  mirror of `chat_handoff`. True when `mode="both"` with `token` and
  `destination`, which is exactly when the **Start a call** button renders.
  Only the caller can take this switch; the agent can suggest it but has no
  event to trigger it.

Both are computed by the same check that renders the matching control, so the
flag and the UI cannot disagree.

### Documentation

- Type-to-talk was documented as needing `gateway-url` but not `chat-key`. In
  practice it needs both: `/say` authorizes on the per-call nonce, but the
  widget only issues one when chat is configured, so without `chat-key` the
  composer never appeared. The README example and requirements now say so;
  behaviour is unchanged.

## 0.5.0

### Added

- **`metadata.visitor_id`** — a random ID assigned the first time a browser
  loads the widget and sent with every call (`userVariables`) and chat
  (`user_meta_data`), so an agent can recognise a returning caller or stitch a
  visitor's transcripts together. Kept in `localStorage` (`swaw:visitor`), so
  it survives reloads and return visits and is shared by every widget on the
  origin; the voice and chat halves of a switched conversation carry the same
  value. Generated at random, not computed from the device, and supplied by
  the browser, so agents should treat it as a hint, never as authentication.
  Set `visitor-id` (or `visitorId` to `mount()`) to send the page's own ID,
  such as a signed-in user's, instead. `auto-identify="false"` turns it off
  and never writes it.

## 0.4.1

Chat UX: discoverability and "it's thinking" feedback.

### Added

- **Typing indicator.** While the agent composes a chat reply — a sent turn,
  or the conversation opening for its greeting — the transcript tail shows an
  AI-side bubble with three bouncing dots, sized to match the real bubble so
  the reply lands where the dots were. Chat only; the voice path already
  streams a partial. Deliberately NOT shown on restore: a replayed transcript
  is history, not a reply in flight. New `ChatSession` callback
  `onAwaitingReply`, new `TranscriptContext.awaiting`, new shadow part
  `typing`.
- **Labelled medium-switch pills, both directions.** The voice↔text switch is
  now a turquoise pill with a text label and a tooltip, rather than a bare
  icon tucked at the edge of the bar — the switch-to-voice control in the
  composer and the switch-to-text control in the dock now read as one
  consistent, self-explaining affordance. Turquoise (the brand's positive
  signal) keeps them distinct from the red End pill; they collapse to an
  icon-only circle only when the dock is too narrow. They remain **absent**
  (not disabled) when a switch isn't possible, so nothing dead is ever shown.
  New shadow part `switching` for the in-flight status region.

### Changed

- `@signalwire/js` and `@signalwire/web-components` are both pinned to
  `4.0.0-rc.3` (were the floating `rc` tag), so a build is reproducible rather
  than tracking whatever `rc` points at. They must move together:
  web-components peer-requires the exact same `@signalwire/js` version, and a
  mismatch fails `npm ci` with ERESOLVE — which is why 0.4.0 never published.

## 0.2.0

Minor rather than patch: this adds public API, not only fixes.

### Added

- **Text chat transport** with live voice/chat switching — `mode`,
  `default-mode`, `gateway-url`, `chat-key`, `presentation`, `position`,
  `type-to-talk` and the `chat-*` family. Off by default: `mode` is `voice`,
  and chat additionally requires BOTH `gateway-url` and `chat-key`, so an
  existing `token` + `destination` embed reaches none of it.
- **`mic-check`** (default true) — a live level meter on the pre-call setup
  screen. A microphone that is present but silent satisfies `getUserMedia`
  completely, so the only way to reveal one is to show the samples. Set
  `mic-check="false"` to keep the permission prompt at dial time instead of
  the setup screen.
- Mid-call dead-microphone warning after five seconds of silence while
  unmuted.

### Fixed

- **A remembered device is now applied to the DeviceController**, not just
  used to shape the track. Previously `selectedAudioInputDevice$` stayed null
  and the picker highlighted "default" while a different microphone was live.
- **Mid-call device changes persist**, so a switch away from a bad device
  survives to the next call instead of being silently reverted.
- The dial constraint is a preference rather than `{ exact: … }`. An unplugged
  headset no longer fails the whole call with `OverconstrainedError`; a stored
  id that no longer resolves is dropped rather than retried forever.
- The device chevrons are no longer disabled when the list is empty — it is
  usually empty only because enumeration ran before permission was granted,
  and disabling it there strands the caller with no way to reach the picker.

## 0.3.2

First release of the chat page-context work to reach the `latest` tag. 0.3.0
and 0.3.1 were cut but never published there: npm revoked classic tokens
mid-release, the granular replacements kept minting with an empty package
scope, and the pipeline had to move to OIDC trusted publishing. 0.3.2 is that
same feature set, published over OIDC. No runtime difference between these
versions — the gap was entirely in how the package got to the registry.

### Added

- **Page context on the chat transport.** The chat path sent `{method,
  message, handle}` and nothing else, so an agent that tailored its greeting
  from `metadata.page.title` on a voice dial got nothing at all on chat. Chat
  now sends the same `capabilities` + `metadata` bag the voice path sends at
  dial time, as `user_meta_data`, reaching the agent's config request at
  `params.user_meta_data`. Same shape, same paths, one parse for both
  transports. Gated by `auto-identify` exactly as the voice block already was.
- **`capabilities.medium`** — `"voice"` or `"chat"`, so an agent can tell which
  transport a payload arrived on. The rest of `capabilities` continues to
  describe how the widget is *configured* rather than what is live, so
  `video: true` on a chat session means an escalation would bring a camera.

  Note the service reads `user_meta_data` only on the call that **creates** the
  conversation. The widget sends it every turn because it cannot know which one
  that is, but an open conversation never re-fetches its config — so this is a
  snapshot taken at the greeting, not a live feed of where the visitor is. See
  [EVENTS.md](./EVENTS.md#on-chat-this-is-a-snapshot--not-a-feed).

  Requires a gateway that forwards the field: `signalwire-python`'s
  `ChatGateway` gained that in the matching release. An older gateway ignores
  it, so nothing breaks — the context simply does not arrive.

### Fixed

- **The `VERSION` export reported `0.1.0`** through two releases. Its own
  comment said it was injected at build time; it was a hardcoded literal, so
  the one export whose entire job is reporting the version was the only thing
  in the bundle getting it wrong — the emitted `.d.ts` declared the literal
  type `"0.1.0"` along with it. `capabilities.version`, which is what agents
  actually read, has always used the build-time define and was never affected.
- **`video="false"` / `audio="false"` now actually turn those off.** Both
  properties used Lit's built-in Boolean converter, where any attribute
  presence resolves to `true` — so the audio-only mode documented since 0.1.0
  silently kept the camera on for anyone configuring it declaratively. They now
  use the same `boolDefaultTrue` converter every other default-true boolean on
  the element already used, accepting `"false"` and `"0"` as opt-outs while
  leaving bare presence (`video`) and `video=""` meaning on. Consumers who set
  `video: false` programmatically were never affected.
- **`mount()` accepts every option again.** `WidgetOptions` and `mount()` had
  drifted behind the element: the entire chat surface (`mode`, `gatewayUrl`,
  `chatKey`, `defaultMode`, `presentation`, `position`, `typeToTalk`, and the
  `chat*` family) plus `widgetId` and `autoReattach` were declared on
  `<signalwire-address>` but neither typed nor forwarded, so a programmatic
  consumer could only reach them by assigning properties after mounting.
- `token` and `destination` are now optional in `WidgetOptions`. They are still
  required for voice, but `mode: 'chat'` never dials, and requiring them made a
  chat-only `mount()` call a type error.

### Documentation

- README rewritten as a comprehensive usage guide: all three modes, the full
  option reference, medium switching, type-to-talk, persistence and reattach,
  consent, troubleshooting. Twenty-one previously undocumented options added,
  along with the complete CSS custom property and shadow part lists.
- EVENTS.md gained the agent-side contract for medium switching (the
  `handoff_nonce` / `chat_handle` userVariables, the three gateway routes, and
  the `chat_handoff` event) and the `capabilities` / `metadata` payloads sent
  at dial time.
- Corrected stale JSDoc: `consentRequired` defaults to `true` (not `false`),
  `consentVersion` to `2` (not `1`), and `hangup()` closes the overlay and ends
  any chat session rather than "keeping the overlay open".

## 0.1.0 — initial release

First scaffold of `@signalwire/address-widget`. Embeddable call widget that
attaches to any `<div>` and opens a full-viewport overlay to a SignalWire
address.

### Included

- `<signalwire-address>` custom element plus `mount()` / `unmount()` APIs
- Self-contained UMD + ESM bundles (`address-widget.umd.js`, `address-widget.mjs`)
- Full-viewport overlay with entry/exit motion anchored to the launcher
- Video frame wrapping `<sw-call-media>` with pre-call poster and live-state rings
- Mobile layout: video anchored top, transcript below, controls dock floating
- Custom controls dock: split mic + camera buttons (toggle mute + device picker)
  and a destructive end-call pill
- Transcript panel driven by a partial-reconciliation FSM covering AI and user
  speech events (`ai.partial_result`, `ai.speech_detect`, `ai.response_utterance`,
  `ai.completion`)
- Content drawer for `display_content` user events with text, markdown, code
  (Prism highlighter), and sanitized HTML formats
- Outbound CustomEvents: `signalwire-address:beforedial` (cancelable with
  `setUserVariables`), `:call-joined`, `:call-left`, `:event`
- Brand tokens mapped to `--sw-address-*` CSS custom properties; shadow parts
  for launcher, overlay, video frame, controls, transcript, bubbles, content
  drawer, close, hangup
- Dark mode default; opt-in light mode via `theme="light"` attribute
- Audio-only mode via `video="false"` / `video: false`: camera control hidden,
  video area collapses entirely unless a `poster` image URL is provided
- New `layout` option accepting `"auto"` (default) or `"stacked"` — stacked
  forces a top-to-bottom layout on every screen size with a capped smaller
  video above and transcript flowing beneath
- New `showLocalVideo` option (attribute `show-local-video`, default true) to
  suppress the local self-view overlay inside the video frame
- Local self-preview is rendered by the widget directly (own `<video>` bound
  to `call.localStream$`) rather than via `<sw-self-media>`; the web-component
  variant relies on MCU `layoutLayers$` that 1:1 calls don't populate, so the
  previous implementation never drew anything on ordinary direct calls
- Mute / unmute click flips state optimistically so the UI reflects the
  intended mute even when the server rejects `call.mute` (e.g. 403 Permission
  denied on tokens without the scope). The SDK's own local-track fallback
  handles actually disabling the track; the widget just keeps the icon in sync
- Desktop overlay uses a flex-row layout so the transcript pushes the video
  frame narrower when it appears, instead of overlaying the right edge of
  the video and clipping the self-preview
- Audio-processing options exposed at mount time: `echoCancellation`,
  `noiseSuppression`, `autoGainControl` (all default `true`, applied via
  `getUserMedia` constraints at dial), plus `inputVolume` (0–100, applied
  via `self.setAudioInputVolume` once the call has joined). Demo pages
  default to `autoGainControl: false, inputVolume: 75`.
- New `autoIdentify` option (default `true`): page-context fields
  (`page_url`, `referrer`, `page_title`, `user_agent`, `widget_opened_at`)
  are merged into `userVariables` at dial time. Consumer-supplied values
  override auto values; `beforedial.setUserVariables` wins last. Set
  `auto-identify="false"` / `autoIdentify: false` to opt out.
- In stacked layout, the content drawer now overlays the transcript area
  (absolute inset:0 inside a `.chat-region` wrapper) until the user closes
  it, instead of splitting the column with the transcript.

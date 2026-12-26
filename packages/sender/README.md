# @johnhenry/oat-sender

[![npm version](https://img.shields.io/npm/v/%40johnhenry%2Foat-sender.svg)](https://www.npmjs.com/package/@johnhenry/oat-sender)
[![license](https://img.shields.io/npm/l/%40johnhenry%2Foat-sender.svg)](LICENSE)

`<optical-send>` — a custom element that builds a signed `OatArtifact` from
whatever you hand it and renders it as an endless, independently-decodable
sequence of fountain-coded QR frames for a camera on another device to pick
up.

```sh
npm install @johnhenry/oat-sender
```

## Quick start

```js
import { defineOpticalSend } from '@johnhenry/oat-sender';
defineOpticalSend(); // registers <optical-send>
```

```html
<optical-send id="sender" controls autostart></optical-send>
```

```js
const sender = document.querySelector('#sender');
sender.source = 'hello from across the room'; // string, Blob, File, Uint8Array, ...
```

A `Blob`/`File` carries its own `type` into the artifact's `mediaType`
automatically. To sign (required for anything the receiver treats as
security-sensitive — bootstrap payloads, the M6 unsafe-HTML tier):

```js
import { generateSigningKey } from '@johnhenry/oat-protocol';

const { secretKey } = generateSigningKey();
sender.signingKey = { secretKey, keyId: 'demo-key' };
sender.source = file;
```

## The traps

- **Setting `.source` prepares; it does not start.** Assigning `source`
  triggers `prepare()`, which builds and encodes the artifact. Frames are
  shown only with the `autostart` attribute or after `start()` (a sender
  that is already transmitting carries on with the new payload). Set
  attributes, `signingKey` and `metadata` *before* `source`, or you'll
  transmit an unsigned artifact.
- **Transmission never ends on its own.** Fountain coding is rateless —
  frames cycle until you `pause()`/`stop()`. `framesSent` climbing past
  100% of the theoretical minimum is normal and is what makes lossy capture
  work.
- **Throughput is slower than you think.** At the defaults (12fps, 200-byte
  blocks) expect roughly 110–140 KB/min for payloads of 100 KB and up, as
  measured with `@johnhenry/oat-sim` and no frame loss; dropped camera
  frames make it slower. Design the UI around that number.
- **There is a hard size ceiling.** Receivers reject transfers of more than
  65,536 blocks (about 13 MB at the default `block-size`) or 100 MiB. Above
  that the sender fires `oat-error` instead of transmitting.
- **Artifacts expire after one hour** unless you set `ttl-ms`. A sender left
  on screen longer than that is showing an artifact receivers will reject.
- **UI proposals are authored in light DOM but don't cross the wire as
  DOM.** `buildUiProposal` reads `<template slot="proposal">` /
  `<template slot="fallback">` children of the element and converts them
  into a portable, signable `UiProposalEnvelope` — the receiver re-renders
  (and sanitizes) on its own terms; your markup is a proposal, never an
  instruction.

## API surface

**Element** — states: `idle → preparing → manifest-ready → transmitting ⇄
paused → complete | error`.

| Member | Notes |
| --- | --- |
| `source` (set/get) | `Blob`, `File`, `Uint8Array`, `ArrayBuffer`, string, `ReadableStream`, or async iterable — setting it starts preparation; if it is set again before that is done, only the last one is sent |
| `signingKey` | `{ secretKey, keyId? }` (Ed25519, from `@johnhenry/oat-protocol`'s `generateSigningKey`) |
| `metadata` | Arbitrary record embedded in the artifact envelope |
| `frameRate`, `blockSize` | Read from attributes; frame pacing and fountain block size |
| `session-id` (attribute) | Binds the artifact to a session; required to reach a receiver that has its own `session-id` |
| `ttl-ms` (attribute) | Artifact lifetime in milliseconds (default: one hour) |
| `prepare()`, `sendArtifact(artifact)` | Build from `source`, or transmit an already-built artifact (how a `ui.decision` travels back) |
| `start()` / `pause()` / `stop()` / `toggle()` | Frame loop control; `start()` resumes after `pause()` or `stop()` |
| `state`, `artifact`, `framesSent` | Read-only introspection |

**Events**: `oat-state-change`, `oat-manifest-ready` (artifact built),
`oat-error` (check `e.detail.error`).

**Also exported**: `buildSenderArtifact`, `resolveSource` (the source
adapters), `buildUiProposal`, `defineOpticalSend(tagName?)`.

## Docs

Full documentation: <https://opensource.johnhenry.me/oat/> — see the
[elements page](https://opensource.johnhenry.me/oat/elements/). The repo's
`examples/file-transfer` app wires this element against
`@johnhenry/oat-receiver` end to end.

## License

MIT

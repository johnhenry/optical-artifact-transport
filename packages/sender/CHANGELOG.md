# @johnhenry/oat-sender

## 0.3.0

### Minor Changes

- 4536ede: Needs Node 26 or newer. In browsers nothing changes.

### Patch Changes

- Updated dependencies [4536ede]
  - @johnhenry/oat-protocol@0.3.0
  - @johnhenry/oat-qr-fountain@0.2.0

## 0.2.1

### Patch Changes

- `<optical-send>`: when `source` is set again while the first one is still loading, the last one is sent. The slower first one used to replace it, or put the element in the state `error`. The same applies to `sendArtifact()` called while a source is loading.

### Upgrading

- Nothing to change. A source that was replaced before it was ready no longer fires `oat-manifest-ready` or `oat-error`.

## 0.2.0

### Minor Changes

- a6fddcc: Add `session-id` and `ttl-ms` attributes. Fix the frame timer stacking when `source` changes, `stop()` (and moving the element) leaving a sender that could not be restarted, and undecodably large payloads transmitting forever (they now raise `oat-error`). `ui-mode="sandboxed-html"` now builds a `sandboxed-html` preferred view, and the controls button reads "Start" before transmission.

### Patch Changes

- Updated dependencies [095cf33]
  - @johnhenry/oat-protocol@0.2.1

### Upgrading

- Listen to `oat-error`: a payload that no receiver accepts (more than 65,536 blocks, blocks above the size limit, or more than 100 MiB) is now refused there. It used to transmit without ever arriving.
- `stop()` while transmitting now goes to the state `paused`, like `pause()`, and `start()` carries on. The state used to stay `transmitting`.
- `ui-mode="sandboxed-html"` now sends a `sandboxed-html` view, which a receiver shows only from a trusted sender with a valid signature and with its own opt-in to unsafe HTML. Everybody else sees the fallback. Use the default `safe-html` if you relied on the old behavior.
- Receivers with a `session-id` accept only artifacts with the same one: set `session-id` on the sender.

## 0.1.2

### Patch Changes

- Updated dependencies [8d70df4]
- Updated dependencies [7d9096c]
  - @johnhenry/oat-protocol@0.2.0

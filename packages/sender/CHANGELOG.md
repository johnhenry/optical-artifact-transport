# @johnhenry/oat-sender

## 0.2.0

### Minor Changes

- a6fddcc: Add `session-id` and `ttl-ms` attributes. Fix the frame timer stacking when `source` changes, `stop()` (and moving the element) leaving a sender that could not be restarted, and undecodably large payloads transmitting forever (they now raise `oat-error`). `ui-mode="sandboxed-html"` now builds a `sandboxed-html` preferred view, and the controls button reads "Start" before transmission.

### Patch Changes

- Updated dependencies [095cf33]
- Updated dependencies [eca086d]
  - @johnhenry/oat-protocol@0.2.1
  - @johnhenry/oat-qr-fountain@0.1.2

## 0.1.2

### Patch Changes

- Updated dependencies [8d70df4]
- Updated dependencies [7d9096c]
  - @johnhenry/oat-protocol@0.2.0

---
"@johnhenry/oat-sender": minor
---

Add `session-id` and `ttl-ms` attributes. Fix the frame timer stacking when `source` changes, `stop()` (and moving the element) leaving a sender that could not be restarted, and undecodably large payloads transmitting forever (they now raise `oat-error`). `ui-mode="sandboxed-html"` now builds a `sandboxed-html` preferred view, and the controls button reads "Start" before transmission.

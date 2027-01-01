# @johnhenry/oat-receiver

## 0.3.0

### Minor Changes

- 4536ede: Needs Node 26 or newer. In browsers nothing changes.

### Patch Changes

- Updated dependencies [4536ede]
  - @johnhenry/oat-protocol@0.3.0
  - @johnhenry/oat-qr-fountain@0.2.0

## 0.2.2

### Patch Changes

- `<optical-receive>`: the camera no longer turns on, and stays on, after `stop()` was called or the element was removed while the permission prompt was open. The same applies while the video is starting.
- The camera is turned off when the video cannot start (state `error`). It used to stay on.
- `stop()` during `permission-requested` returns to `idle`, so `start()` can be called again. A second `start()` does not leave the first camera on.
- A frame that a decode worker finishes after `stop()` is dropped; it could set the state back to `receiving`.

### Upgrading

- Nothing to change. If you use `createCameraController()` directly: its `start()` now rejects with an `AbortError` when `stop()` or another `start()` was called before the camera was ready.

## 0.2.1

### Patch Changes

- 8db0929: `start()` works again after `stop()` (a scanning session returns to `idle`), and calling it from `rejected` no longer adds a second scan loop.
- Updated dependencies [095cf33]
  - @johnhenry/oat-protocol@0.2.1

### Upgrading

- After `stop()`, a session that was scanning reports the state `idle`; it used to stay `camera-ready` or `receiving`. Check code that listens to `oat-state-change` or reads `state` after `stop()`. A finished session still needs `reset()`.

## 0.2.0

### Minor Changes

- eaa1070: Optional off-main-thread QR decoding: `<optical-receive>.decodeWorker = new Worker(...)` (entry point `@johnhenry/oat-receiver/decode-worker-entry`) moves jsQR into a worker, transferring the pixel buffer and dropping frames while a decode is in flight; falls back to inline decoding if the worker fails. Adds `processFrameAsync`, `createWorkerDecodeClient`, `handleDecodeRequest`. Inline decoding remains the default (with the 1280px scan cap).
- 7d9096c: Security: implement the three replay controls named in the design doc. `expiresAt` is now mandatory (`buildArtifact` defaults to one hour, `verifyArtifact` rejects a missing one unless `requireExpiry: false`); artifacts carry a signed `nonce` and a receiver-side bounded `ReplayGuard` rejects repeats (`<optical-receive>` enables one by default); an optional signed `sessionId` is checked against `expectedSessionId` / the `session-id` attribute. Artifacts lacking expiry or nonce from older senders are now rejected by default.

### Patch Changes

- 8d70df4: `mountSandboxedHtml` now enforces `checkSandboxEligibility` itself and fails closed (throws, mounts nothing) unless the new required `eligibility` option is fully satisfied. Previously the gate was enforced only by the receiver's policy engine, although the docblock claimed both layers enforced it. Callers must pass `eligibility: { signatureValid, senderTrusted, allowUnsafeHtml }`. Fixes the `checkSandboxEligibility` docblock.
- Updated dependencies [8d70df4]
- Updated dependencies [7d9096c]
  - @johnhenry/oat-protocol@0.2.0

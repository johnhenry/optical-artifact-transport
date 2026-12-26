import { createCanvas } from '@napi-rs/canvas';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  buildArtifact,
  encodeCanonical,
  computeDigest,
  generateSigningKey,
  createCapabilityPolicy,
  type UiProposalEnvelope
} from '@johnhenry/oat-protocol';
import { prepareSource, generatePackets, renderPacketToCanvas, type ImageDataLike } from '@johnhenry/oat-qr-fountain';
import { defineOpticalReceive, OpticalReceiveElement } from '../src/optical-receive.js';

/**
 * Exercises the full capture -> decode -> fountain-reassemble -> verify ->
 * policy pipeline with *real* rendered QR frames (via @napi-rs/canvas, the
 * same approach `@johnhenry/oat-qr-fountain`'s own tests use), fed straight into
 * `processFrame()`. This deliberately bypasses `getUserMedia`, which no
 * headless test environment provides — but nothing else about the pipeline
 * is mocked.
 */
async function renderFrames(envelopeBytes: Uint8Array, blockSize: number, frameCount: number): Promise<ImageDataLike[]> {
  const artifactId = computeDigest(envelopeBytes.subarray(0, Math.min(16, envelopeBytes.length))).value.slice(0, 16);
  const source = prepareSource(envelopeBytes, blockSize, artifactId);
  const gen = generatePackets(source);

  const canvas = createCanvas(500, 500);
  const ctx = canvas.getContext('2d');
  const frames: ImageDataLike[] = [];
  for (let i = 0; i < frameCount; i++) {
    const packet = gen.next().value;
    await renderPacketToCanvas(canvas as unknown as Parameters<typeof renderPacketToCanvas>[0], packet, {
      errorCorrectionLevel: 'M'
    });
    frames.push(ctx.getImageData(0, 0, 500, 500));
  }
  return frames;
}

beforeAll(() => {
  defineOpticalReceive();
});

function mount(): OpticalReceiveElement {
  const el = document.createElement('optical-receive') as OpticalReceiveElement;
  document.body.appendChild(el);
  return el;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('<optical-receive> end-to-end (synthetic QR frames)', () => {
  it('reconstructs, verifies, and delivers an unsigned artifact with no UI proposal', async () => {
    const payload = crypto.getRandomValues(new Uint8Array(1500));
    const artifact = await buildArtifact({ mediaType: 'application/octet-stream', payload });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    // Which blocks a frame carries is random: 40 frames were not enough about one time in ten.
    const frames = await renderFrames(envelopeBytes, 120, 120);

    const el = mount();
    const artifactEvent = new Promise<CustomEvent>((resolve) =>
      el.addEventListener('oat-artifact', (e) => resolve(e as CustomEvent), { once: true })
    );

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'accepted') break;
    }

    const evt = await artifactEvent;
    expect(el.state).toBe('accepted');
    expect(evt.detail.verification.valid).toBe(true);
    expect(el.artifact?.mediaType).toBe('application/octet-stream');
  });

  it('rejects when a signature is required but the artifact is unsigned', async () => {
    const payload = new TextEncoder().encode('no signature here');
    const artifact = await buildArtifact({ mediaType: 'text/plain', payload });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 64, 30);

    const el = mount();
    el.setAttribute('verify', 'signature');
    const rejectedEvent = new Promise<CustomEvent>((resolve) =>
      el.addEventListener('oat-rejected', (e) => resolve(e as CustomEvent), { once: true })
    );

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'rejected') break;
    }

    const evt = await rejectedEvent;
    expect(el.state).toBe('rejected');
    expect(evt.detail.verification.reasons).toContain('signature-required');
  });

  it('accepts and verifies a signed artifact', async () => {
    const { secretKey } = generateSigningKey();
    const payload = new TextEncoder().encode('signed payload for receiver test');
    const artifact = await buildArtifact({
      mediaType: 'text/plain',
      payload,
      sign: { secretKey, keyId: 'test' }
    });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 64, 30);

    const el = mount();
    el.setAttribute('verify', 'signature');
    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'accepted') break;
    }

    expect(el.state).toBe('accepted');
    expect(el.verification?.signatureValid).toBe(true);
  });

  it('rejects an artifact whose media type is not in the accept list', async () => {
    const payload = new TextEncoder().encode('image bytes pretend');
    const artifact = await buildArtifact({ mediaType: 'image/png', payload });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 64, 30);

    const el = mount();
    el.setAttribute('accept', 'application/json,text/plain');
    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'rejected') break;
    }

    expect(el.state).toBe('rejected');
    expect(el.verification?.mediaTypeAccepted).toBe(false);
  });

  it('downgrades a sandboxed-html proposal by default (allowUnsafeHtml defaults closed)', async () => {
    const uiProposal: UiProposalEnvelope = {
      type: 'ui.proposal',
      version: 1,
      proposalId: 'p1',
      origin: { id: 'sender-1' },
      title: 'Untrusted UI',
      preferredView: { kind: 'sandboxed-html', html: '<script>alert(1)</script>' },
      fallbackView: { kind: 'text', body: 'fallback' },
      requestedCapabilities: [],
      requestedProfile: 'sandboxed-html'
    };
    const { secretKey } = generateSigningKey();
    const artifact = await buildArtifact({
      mediaType: 'application/json',
      payload: new TextEncoder().encode('{}'),
      uiProposal,
      sign: { secretKey } // even a validly signed proposal must downgrade with the receiver's default policy
    });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 96, 40);

    const el = mount();
    let proposalEvent: CustomEvent | null = null;
    el.addEventListener('oat-ui-proposal', (e) => (proposalEvent = e as CustomEvent));

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'downgraded') break;
    }

    expect(el.state).toBe('downgraded');
    expect(el.uiDecision?.outcome).toBe('downgrade');
    expect(el.uiDecision?.reasons).toContain('receiver-policy-disallows-unsafe-html');
    expect(proposalEvent).not.toBeNull();
  });

  it('still downgrades an unsigned sandboxed-html proposal even when allowUnsafeHtml is opted in', async () => {
    const uiProposal: UiProposalEnvelope = {
      type: 'ui.proposal',
      version: 1,
      proposalId: 'p1b',
      origin: { id: 'sender-1' },
      title: 'Untrusted UI',
      preferredView: { kind: 'sandboxed-html', html: '<script>alert(1)</script>' },
      fallbackView: { kind: 'text', body: 'fallback' },
      requestedCapabilities: [],
      requestedProfile: 'sandboxed-html'
    };
    const artifact = await buildArtifact({ mediaType: 'application/json', payload: new TextEncoder().encode('{}'), uiProposal });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 96, 40);

    const el = mount();
    el.allowUnsafeHtml = true;

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'downgraded') break;
    }

    expect(el.state).toBe('downgraded');
    expect(el.uiDecision?.reasons).toContain('signature-required');
  });

  it('reaches accept-unsafe only for a signed sandboxed-html proposal with allowUnsafeHtml opted in', async () => {
    const uiProposal: UiProposalEnvelope = {
      type: 'ui.proposal',
      version: 1,
      proposalId: 'p1c',
      origin: { id: 'sender-1' },
      title: 'Break glass demo',
      preferredView: { kind: 'sandboxed-html', html: '<button>go</button>' },
      fallbackView: { kind: 'text', body: 'fallback' },
      requestedCapabilities: [],
      requestedProfile: 'sandboxed-html'
    };
    const { secretKey, publicKey } = generateSigningKey();
    const artifact = await buildArtifact({
      mediaType: 'application/json',
      payload: new TextEncoder().encode('{}'),
      uiProposal,
      sign: { secretKey }
    });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 96, 40);

    const el = mount();
    el.allowUnsafeHtml = true;
    el.trustedPublicKeys = [toHex(publicKey)];

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'unsafe-proposed') break;
    }

    expect(el.state).toBe('unsafe-proposed');
    expect(el.uiDecision?.outcome).toBe('accept-unsafe');
    expect(el.uiDecision?.reasons).toEqual([]);
  });

  it('allowUnsafeHtml is inert without a configured trust list, even for a validly signed proposal', async () => {
    const uiProposal: UiProposalEnvelope = {
      type: 'ui.proposal',
      version: 1,
      proposalId: 'p1d',
      origin: { id: 'sender-1' },
      title: 'Break glass demo',
      preferredView: { kind: 'sandboxed-html', html: '<button>go</button>' },
      fallbackView: { kind: 'text', body: 'fallback' },
      requestedCapabilities: [],
      requestedProfile: 'sandboxed-html'
    };
    const { secretKey } = generateSigningKey();
    const artifact = await buildArtifact({
      mediaType: 'application/json',
      payload: new TextEncoder().encode('{}'),
      uiProposal,
      sign: { secretKey }
    });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 96, 40);

    const el = mount();
    el.allowUnsafeHtml = true; // opted in, but trustedPublicKeys was never set

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'downgraded') break;
    }

    expect(el.state).toBe('downgraded');
    expect(el.uiDecision?.outcome).toBe('downgrade');
  });

  it('computes accept-safe with granted capabilities intersecting policy and user approval', async () => {
    const uiProposal: UiProposalEnvelope = {
      type: 'ui.proposal',
      version: 1,
      proposalId: 'p2',
      origin: { id: 'sender-1' },
      title: 'Import handoff',
      preferredView: { kind: 'safe-html', html: '<button data-optical-capability="agent.session.import">Go</button>', sanitizationProfile: 'forms' },
      fallbackView: { kind: 'text', body: 'fallback' },
      requestedCapabilities: [{ capability: 'agent.session.import' }, { capability: 'html.script' }],
      requestedProfile: 'safe-html'
    };
    const artifact = await buildArtifact({
      mediaType: 'application/json',
      payload: new TextEncoder().encode('{}'),
      uiProposal
    });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 96, 40);

    const el = mount();
    el.capabilityPolicy = createCapabilityPolicy(['agent.session.import', 'html.script']);
    el.approveCapabilities(['agent.session.import']); // user approves only the import capability, not html.script

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'ui-proposed') break;
    }

    expect(el.state).toBe('ui-proposed');
    expect(el.uiDecision?.outcome).toBe('accept-safe');
    expect(el.uiDecision?.effectiveCapabilities).toEqual(['agent.session.import']);

    const { verifyArtifact, extractUiDecision } = await import('@johnhenry/oat-protocol');
    const { secretKey } = generateSigningKey();
    const decisionArtifact = await el.buildDecisionArtifact({ secretKey, keyId: 'receiver-key' });
    const decisionVerification = verifyArtifact(decisionArtifact, { requireSignature: true });
    const decision = await extractUiDecision(decisionArtifact, decisionVerification);

    expect(decision).toMatchObject({
      type: 'ui.decision',
      proposalId: 'p2',
      status: 'accepted',
      profile: 'safe-html',
      grantedCapabilities: ['agent.session.import'],
      sanitized: true,
      fallbackUsed: false
    });
    expect(decision.deniedCapabilities).toEqual([{ capability: 'html.script', reason: 'not granted by receiver policy' }]);
    expect(decision.capabilityToken).toBeTruthy();
  });

  it('buildDecisionArtifact() throws when there is no pending UI decision', async () => {
    const el = mount();
    await expect(el.buildDecisionArtifact()).rejects.toThrow(/no pending UI decision/);
  });

  it("an accept-safe decision with approvalMode 'prompt' withholds oat-ui-proposal until confirmProposal()", async () => {
    const uiProposal: UiProposalEnvelope = {
      type: 'ui.proposal',
      version: 1,
      proposalId: 'p3',
      origin: { id: 'sender-1' },
      title: 'Gated proposal',
      preferredView: { kind: 'text', body: 'gated content' },
      fallbackView: { kind: 'text', body: 'fallback' },
      requestedCapabilities: [],
      requestedProfile: 'safe-view'
    };
    const artifact = await buildArtifact({ mediaType: 'application/json', payload: new TextEncoder().encode('{}'), uiProposal });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 96, 40);

    const el = mount();
    el.approvalPolicy = { 'safe-view': 'prompt' };

    let proposalFired = false;
    el.addEventListener('oat-ui-proposal', () => (proposalFired = true));
    let consentRequired: CustomEvent | null = null;
    el.addEventListener('oat-consent-required', (e) => (consentRequired = e as CustomEvent));

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'awaiting-consent') break;
    }

    expect(el.state).toBe('awaiting-consent');
    expect(proposalFired).toBe(false);
    expect(consentRequired).not.toBeNull();
    expect(el.uiDecision?.approvalMode).toBe('prompt');

    el.confirmProposal();
    expect(el.state).toBe('ui-proposed');
    expect(proposalFired).toBe(true);
  });

  it('dismissProposal() rejects a pending awaiting-consent proposal without ever emitting oat-ui-proposal', async () => {
    const uiProposal: UiProposalEnvelope = {
      type: 'ui.proposal',
      version: 1,
      proposalId: 'p4',
      origin: { id: 'sender-1' },
      title: 'Gated proposal',
      preferredView: { kind: 'text', body: 'gated content' },
      fallbackView: { kind: 'text', body: 'fallback' },
      requestedCapabilities: [],
      requestedProfile: 'safe-view'
    };
    const artifact = await buildArtifact({ mediaType: 'application/json', payload: new TextEncoder().encode('{}'), uiProposal });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 96, 40);

    const el = mount();
    el.approvalPolicy = { 'safe-view': 'prompt' };
    let proposalFired = false;
    el.addEventListener('oat-ui-proposal', () => (proposalFired = true));

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'awaiting-consent') break;
    }

    el.dismissProposal('user-said-no');
    expect(el.state).toBe('rejected');
    expect(proposalFired).toBe(false);
  });

  it('requireSignatureFor downgrades an unsigned safe-view proposal end to end', async () => {
    const uiProposal: UiProposalEnvelope = {
      type: 'ui.proposal',
      version: 1,
      proposalId: 'p5',
      origin: { id: 'sender-1' },
      title: 'Needs signature',
      preferredView: { kind: 'text', body: 'x' },
      fallbackView: { kind: 'text', body: 'fallback' },
      requestedCapabilities: [],
      requestedProfile: 'safe-view'
    };
    const artifact = await buildArtifact({ mediaType: 'application/json', payload: new TextEncoder().encode('{}'), uiProposal }); // unsigned
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 96, 40);

    const el = mount();
    el.requireSignatureFor = ['safe-view'];

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'downgraded') break;
    }

    expect(el.state).toBe('downgraded');
    expect(el.uiDecision?.reasons).toContain('signature-required-for-profile');
  });

  it('fires oat-unknown-sender (not oat-rejected) for a validly signed artifact from an untrusted key under requireExplicitTrust', async () => {
    const { secretKey, publicKey } = generateSigningKey();
    const artifact = await buildArtifact({ mediaType: 'text/plain', payload: new TextEncoder().encode('hi'), sign: { secretKey } });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 96, 40);

    const el = mount();
    el.requireExplicitTrust = true; // trust list starts empty — nothing is trusted yet

    let rejected = false;
    el.addEventListener('oat-rejected', () => (rejected = true));
    const unknownSenderEvent = new Promise<CustomEvent>((resolve) =>
      el.addEventListener('oat-unknown-sender', (e) => resolve(e as CustomEvent), { once: true })
    );

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'unknown-sender') break;
    }

    const evt = await unknownSenderEvent;
    expect(el.state).toBe('unknown-sender');
    expect(rejected).toBe(false);
    expect(evt.detail.publicKeyHex).toBe(toHex(publicKey));
  });

  it('trustSenderAndContinue() re-verifies and delivers without any new frames', async () => {
    const { secretKey } = generateSigningKey();
    const artifact = await buildArtifact({ mediaType: 'text/plain', payload: new TextEncoder().encode('hi'), sign: { secretKey } });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 96, 40);

    const el = mount();
    el.requireExplicitTrust = true;

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'unknown-sender') break;
    }
    expect(el.state).toBe('unknown-sender');

    const artifactEvent = new Promise<CustomEvent>((resolve) =>
      el.addEventListener('oat-artifact', (e) => resolve(e as CustomEvent), { once: true })
    );
    el.trustSenderAndContinue();

    const evt = await artifactEvent;
    expect(el.state).toBe('accepted');
    expect(evt.detail.verification.valid).toBe(true);
    expect(evt.detail.verification.senderTrusted).toBe(true);
  });

  it('trustSenderAndContinue() makes the newly-trusted sender immediately eligible for accept-unsafe, not just the current frame', async () => {
    const uiProposal: UiProposalEnvelope = {
      type: 'ui.proposal',
      version: 1,
      proposalId: 'p-tofu-unsafe',
      origin: { id: 'sender-1' },
      title: 'Break glass demo',
      preferredView: { kind: 'sandboxed-html', html: '<button>go</button>' },
      fallbackView: { kind: 'text', body: 'fallback' },
      requestedCapabilities: [],
      requestedProfile: 'sandboxed-html'
    };
    const { secretKey } = generateSigningKey();
    const artifact = await buildArtifact({
      mediaType: 'application/json',
      payload: new TextEncoder().encode('{}'),
      uiProposal,
      sign: { secretKey }
    });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 96, 40);

    const el = mount();
    el.allowUnsafeHtml = true;
    el.requireExplicitTrust = true; // starts with an empty trust list — first send is an unknown sender

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'unknown-sender') break;
    }
    expect(el.state).toBe('unknown-sender');

    // trustSenderAndContinue() mutates the trust list directly (not via the
    // trustedPublicKeys setter) — this must still rebuild the policy engine,
    // or allowUnsafeHtml's trust-list-length check stays stale from before
    // anyone was trusted, and this proposal (still pending, no new frames)
    // downgrades instead of reaching accept-unsafe.
    el.trustSenderAndContinue();

    expect(el.state).toBe('unsafe-proposed');
    expect(el.uiDecision?.outcome).toBe('accept-unsafe');
    expect(el.uiDecision?.reasons).toEqual([]);
  });

  it('a second artifact from the same now-trusted sender no longer triggers unknown-sender', async () => {
    const { secretKey } = generateSigningKey();
    const el = mount();
    el.requireExplicitTrust = true;

    const first = await buildArtifact({ mediaType: 'text/plain', payload: new TextEncoder().encode('one'), sign: { secretKey } });
    const firstFrames = await renderFrames(encodeCanonical(first) as Uint8Array, 96, 40);
    for (const frame of firstFrames) {
      el.processFrame(frame);
      if (el.state === 'unknown-sender') break;
    }
    el.trustSenderAndContinue();
    expect(el.state).toBe('accepted');

    el.reset();
    const second = await buildArtifact({ mediaType: 'text/plain', payload: new TextEncoder().encode('two'), sign: { secretKey } });
    const secondFrames = await renderFrames(encodeCanonical(second) as Uint8Array, 96, 40);
    for (const frame of secondFrames) {
      el.processFrame(frame);
      if (el.state === 'accepted') break;
    }

    expect(el.state).toBe('accepted');
  });

  it('rejectUnknownSender() rejects without adding the key to the trust list', async () => {
    const { secretKey } = generateSigningKey();
    const artifact = await buildArtifact({ mediaType: 'text/plain', payload: new TextEncoder().encode('hi'), sign: { secretKey } });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 96, 40);

    const el = mount();
    el.requireExplicitTrust = true;

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'unknown-sender') break;
    }

    el.rejectUnknownSender();
    expect(el.state).toBe('rejected');

    // Confirm the key really wasn't added: resending the same artifact hits unknown-sender again.
    el.reset();
    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state !== 'idle' && el.state !== 'camera-ready' && el.state !== 'receiving' && el.state !== 'verifying') break;
    }
    expect(el.state).toBe('unknown-sender');
  });

  it('an unsigned artifact is rejected outright under requireExplicitTrust, not routed through unknown-sender', async () => {
    const artifact = await buildArtifact({ mediaType: 'text/plain', payload: new TextEncoder().encode('hi') }); // unsigned
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 96, 40);

    const el = mount();
    el.requireExplicitTrust = true;

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'rejected') break;
    }

    expect(el.state).toBe('rejected');
  });

  it('processFrame ignores frames with no decodable QR code', async () => {
    const el = mount();
    const blank: ImageDataLike = { data: new Uint8ClampedArray(400 * 400 * 4).fill(255), width: 400, height: 400 };

    expect(() => el.processFrame(blank)).not.toThrow();
    expect(el.state).toBe('idle');
  });

  it('reset() clears an in-progress session', async () => {
    const payload = crypto.getRandomValues(new Uint8Array(600)); // k=~19 blocks at blockSize 32
    const artifact = await buildArtifact({ mediaType: 'application/octet-stream', payload });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 32, 3); // far fewer frames than blocks: guaranteed incomplete

    const el = mount();
    for (const frame of frames) el.processFrame(frame);
    expect(el.framesSeen).toBeGreaterThan(0);
    expect(el.state).not.toBe('accepted'); // too few frames to have completed

    el.reset();
    expect(el.framesSeen).toBe(0);
    expect(el.progress).toBe(0);
    expect(el.state).toBe('idle');
  });

  it("setting the ui-policy attribute after construction is reactive (downgrades the next proposal) without any other setter being called", async () => {
    const uiProposal: UiProposalEnvelope = {
      type: 'ui.proposal',
      version: 1,
      proposalId: 'p-ui-policy',
      origin: { id: 'sender-1' },
      title: 'Import handoff',
      preferredView: { kind: 'text', body: 'preferred' },
      fallbackView: { kind: 'text', body: 'fallback' },
      requestedCapabilities: [],
      requestedProfile: 'safe-view'
    };
    const artifact = await buildArtifact({
      mediaType: 'application/json',
      payload: new TextEncoder().encode('{}'),
      uiProposal
    });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 96, 40);

    const el = mount();
    el.setAttribute('ui-policy', 'none'); // no other setter is ever called on this element

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'downgraded') break;
    }

    expect(el.state).toBe('downgraded');
    expect(el.uiDecision?.reasons).toContain('ui-policy-none');
  });

  it('autoApprove grants a capability without a capability prompt or approveCapabilities() call', async () => {
    const uiProposal: UiProposalEnvelope = {
      type: 'ui.proposal',
      version: 1,
      proposalId: 'p-auto-approve',
      origin: { id: 'sender-1' },
      title: 'Import handoff',
      preferredView: { kind: 'text', body: 'preferred' },
      fallbackView: { kind: 'text', body: 'fallback' },
      requestedCapabilities: [{ capability: 'agent.session.import' }],
      requestedProfile: 'safe-view'
    };
    const artifact = await buildArtifact({
      mediaType: 'application/json',
      payload: new TextEncoder().encode('{}'),
      uiProposal
    });
    const envelopeBytes = encodeCanonical(artifact) as Uint8Array;
    const frames = await renderFrames(envelopeBytes, 96, 40);

    const el = mount();
    el.capabilityPolicy = createCapabilityPolicy(['agent.session.import']);
    el.autoApprove = ['agent.session.import']; // no approveCapabilities() call anywhere in this test

    for (const frame of frames) {
      el.processFrame(frame);
      if (el.state === 'ui-proposed') break;
    }

    expect(el.state).toBe('ui-proposed');
    expect(el.uiDecision?.outcome).toBe('accept-safe');
    expect(el.uiDecision?.effectiveCapabilities).toEqual(['agent.session.import']);
  });
});

describe('<optical-receive> replay controls', () => {
  const frameCache = new WeakMap<object, ImageDataLike[]>();
  async function framesFor(artifact: Awaited<ReturnType<typeof buildArtifact>>): Promise<ImageDataLike[]> {
    let frames = frameCache.get(artifact);
    if (!frames) {
      frames = await renderFrames(encodeCanonical(artifact) as Uint8Array, 120, 40);
      frameCache.set(artifact, frames);
    }
    return frames;
  }
  async function deliver(el: OpticalReceiveElement, artifact: Awaited<ReturnType<typeof buildArtifact>>): Promise<void> {
    const frames = await framesFor(artifact);
    for (const frame of frames) {
      el.processFrame(frame);
      if (['accepted', 'rejected', 'error'].includes(el.state)) break;
    }
    await new Promise((r) => setTimeout(r, 20));
  }

  it('rejects a captured artifact replayed to the same receiver after reset()', { timeout: 60_000 }, async () => {
    const artifact = await buildArtifact({ mediaType: 'application/octet-stream', payload: crypto.getRandomValues(new Uint8Array(300)) });
    const el = mount();
    await deliver(el, artifact);
    expect(el.state).toBe('accepted');

    el.reset();
    await deliver(el, artifact);
    expect(el.state).toBe('rejected');
    expect(el.verification?.reasons).toContain('replayed');
  });

  it('rejects an artifact bound to a different session than session-id', { timeout: 60_000 }, async () => {
    const artifact = await buildArtifact({ mediaType: 'application/octet-stream', payload: new Uint8Array(200), sessionId: 'other' });
    const el = mount();
    el.setAttribute('session-id', 'mine');
    await deliver(el, artifact);
    expect(el.state).toBe('rejected');
    expect(el.verification?.reasons).toContain('session-mismatch');
  });

  it('accepts an artifact bound to the matching session-id', { timeout: 60_000 }, async () => {
    const artifact = await buildArtifact({ mediaType: 'application/octet-stream', payload: new Uint8Array(200), sessionId: 'mine' });
    const el = mount();
    el.setAttribute('session-id', 'mine');
    await deliver(el, artifact);
    expect(el.state).toBe('accepted');
  });

  it('rejects an expired artifact', { timeout: 60_000 }, async () => {
    const artifact = await buildArtifact({ mediaType: 'application/octet-stream', payload: new Uint8Array(200), expiresAt: '2000-01-01T00:00:00Z' });
    const el = mount();
    await deliver(el, artifact);
    expect(el.state).toBe('rejected');
    expect(el.verification?.reasons).toContain('expired');
  });
});

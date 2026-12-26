import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { verifyArtifact, generateSigningKey, decodeCanonical, isOatArtifact, buildArtifact } from '@johnhenry/oat-protocol';
import { defineOpticalSend, OpticalSendElement } from '../src/optical-send.js';

/**
 * happy-dom (this package's test environment) has no real 2D canvas — QR
 * rendering itself is exercised end to end with a genuine canvas in
 * `@johnhenry/oat-qr-fountain`'s test suite. These tests cover everything the sender
 * element controls that doesn't require actual pixels: artifact
 * construction, the slots -> UiProposalEnvelope authoring pipeline,
 * lifecycle state, and event wiring. `#tick()`'s render failures under
 * happy-dom are expected and asserted on directly, as a proof the sender
 * degrades to an `oat-error` event rather than crashing the transmit loop.
 */
beforeAll(() => {
  defineOpticalSend();
});

function mount(html: string): OpticalSendElement {
  const el = document.createElement('optical-send') as OpticalSendElement;
  document.body.appendChild(el);
  if (html) el.innerHTML = html;
  return el;
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('<optical-send> artifact preparation', () => {
  it('builds a manifest-ready artifact from a literal text source', async () => {
    const el = mount('');
    const readyEvent = new Promise<CustomEvent>((resolve) =>
      el.addEventListener('oat-manifest-ready', (e) => resolve(e as CustomEvent), { once: true })
    );

    el.source = 'hello optical world';
    await readyEvent;

    expect(el.state).toBe('manifest-ready');
    expect(el.artifact).not.toBeNull();
    expect(el.artifact?.mediaType).toBe('text/plain');
    expect(verifyArtifact(el.artifact!).valid).toBe(true);
  });

  it('signs the artifact when a signingKey is provided and verify="signature" is set', async () => {
    const el = mount('');
    el.setAttribute('verify', 'signature');
    const { secretKey } = generateSigningKey();
    el.signingKey = { secretKey, keyId: 'sender-key' };

    const readyEvent = new Promise<void>((resolve) =>
      el.addEventListener('oat-manifest-ready', () => resolve(), { once: true })
    );
    el.source = 'sign me';
    await readyEvent;

    expect(el.artifact?.signature).toBeDefined();
    expect(verifyArtifact(el.artifact!, { requireSignature: true }).valid).toBe(true);
  });

  it('errors when verify="signature" is set without a signingKey', async () => {
    const el = mount('');
    el.setAttribute('verify', 'signature');

    const errorEvent = new Promise<CustomEvent>((resolve) =>
      el.addEventListener('oat-error', (e) => resolve(e as CustomEvent), { once: true })
    );
    el.source = 'unsigned attempt';
    await errorEvent;

    expect(el.state).toBe('error');
  });

  it('builds a UiProposalEnvelope from slotted <template> markup', async () => {
    const el = mount(`
      <template slot="proposal">
        <form>
          <button data-optical-action="submit" data-optical-capability="agent.session.import">Go</button>
        </form>
      </template>
      <template slot="fallback"><p>Fallback text</p></template>
    `);
    el.setAttribute('title', 'Agent handoff');

    const readyEvent = new Promise<void>((resolve) =>
      el.addEventListener('oat-manifest-ready', () => resolve(), { once: true })
    );
    el.source = 'payload bytes';
    await readyEvent;

    const proposal = el.artifact?.uiProposal;
    expect(proposal).toBeDefined();
    expect(proposal?.title).toBe('Agent handoff');
    expect(proposal?.requestedCapabilities).toEqual([{ capability: 'agent.session.import' }]);
    expect(proposal?.preferredView.kind).toBe('safe-html');
    expect(proposal?.fallbackView).toEqual({ kind: 'text', body: '<p>Fallback text</p>' });
  });

  it('parses proposal markup for capability extraction via DOMParser, not a live-document element (issue #22)', async () => {
    // happy-dom (this suite's environment) doesn't actually attempt image
    // loads, so an <img onerror> repro can't be observed as a side effect
    // here the way it is in a real browser -- instead, assert the
    // implementation property the fix actually relies on: parsing goes
    // through DOMParser (whose output document is never attached to, or
    // sharing an ownerDocument with, the live page), not
    // `document.createElement('div')` (whose output IS live-document-owned
    // and would start loading images / running inline handlers in a real
    // browser even while detached).
    const createElementSpy = vi.spyOn(document, 'createElement');
    const parseFromStringSpy = vi.spyOn(DOMParser.prototype, 'parseFromString');

    const el = mount(`
      <template slot="proposal">
        <img src="x" onerror="window.__oat_issue22_probe = true">
        <button data-optical-action="submit" data-optical-capability="agent.session.import">Go</button>
      </template>
    `);
    const readyEvent = new Promise<void>((resolve) =>
      el.addEventListener('oat-manifest-ready', () => resolve(), { once: true })
    );
    el.source = 'payload bytes';
    await readyEvent;

    // Capability extraction still works correctly through the new parser.
    expect(el.artifact?.uiProposal?.requestedCapabilities).toEqual([
      { capability: 'agent.session.import' }
    ]);
    // The hostile inline handler never ran.
    expect((window as unknown as { __oat_issue22_probe?: boolean }).__oat_issue22_probe).toBeUndefined();
    // And the mechanism is the inert one, not a live `<div>`.
    expect(parseFromStringSpy).toHaveBeenCalled();
    expect(createElementSpy).not.toHaveBeenCalledWith('div');

    createElementSpy.mockRestore();
    parseFromStringSpy.mockRestore();
  });

  it('produces no uiProposal when no proposal template is slotted', async () => {
    const el = mount('');
    const readyEvent = new Promise<void>((resolve) =>
      el.addEventListener('oat-manifest-ready', () => resolve(), { once: true })
    );
    el.source = 'plain transfer';
    await readyEvent;

    expect(el.artifact?.uiProposal).toBeUndefined();
  });

  it('the prepared artifact envelope round-trips through canonical CBOR (what the wire actually carries)', async () => {
    const el = mount('');
    const readyEvent = new Promise<void>((resolve) =>
      el.addEventListener('oat-manifest-ready', () => resolve(), { once: true })
    );
    el.source = 'round trip me';
    await readyEvent;

    const { encodeCanonical } = await import('@johnhenry/oat-protocol');
    const bytes = encodeCanonical(el.artifact) as Uint8Array;
    const decoded = decodeCanonical(bytes);
    expect(isOatArtifact(decoded)).toBe(true);
  });
});

describe('<optical-send>.sendArtifact()', () => {
  it('transmits a pre-built artifact directly, bypassing envelope construction', async () => {
    const el = mount('');
    const prebuilt = await buildArtifact({
      mediaType: 'application/vnd.oat.release-manifest+json',
      payload: new TextEncoder().encode('{"hello":"bootstrap"}')
    });

    const readyEvent = new Promise<CustomEvent>((resolve) =>
      el.addEventListener('oat-manifest-ready', (e) => resolve(e as CustomEvent), { once: true })
    );
    el.sendArtifact(prebuilt);
    const evt = await readyEvent;

    expect(el.state).toBe('manifest-ready');
    expect(el.artifact).toBe(prebuilt);
    expect(evt.detail.artifact.id).toBe(prebuilt.id);
  });
});

describe('<optical-send> transmit lifecycle', () => {
  it('transitions idle -> transmitting -> paused -> transmitting via toggle()', async () => {
    const el = mount('');
    const readyEvent = new Promise<void>((resolve) =>
      el.addEventListener('oat-manifest-ready', () => resolve(), { once: true })
    );
    el.source = new Uint8Array(500);
    await readyEvent;

    expect(el.state).toBe('manifest-ready');
    el.start();
    expect(el.state).toBe('transmitting');
    el.toggle();
    expect(el.state).toBe('paused');
    el.toggle();
    expect(el.state).toBe('transmitting');
    el.stop();
  });

  it('increments framesSent on a timer and stops cleanly', async () => {
    vi.useFakeTimers();
    const el = mount('');
    el.setAttribute('frame-rate', '10');
    const readyEvent = new Promise<void>((resolve) =>
      el.addEventListener('oat-manifest-ready', () => resolve(), { once: true })
    );
    el.source = new Uint8Array(300);
    await readyEvent;

    el.start();
    expect(el.framesSent).toBe(1); // first frame renders immediately
    vi.advanceTimersByTime(350); // ~3-4 more ticks at 10fps
    expect(el.framesSent).toBeGreaterThan(1);

    el.stop();
    const framesAtStop = el.framesSent;
    vi.advanceTimersByTime(500);
    expect(el.framesSent).toBe(framesAtStop);
    vi.useRealTimers();
  });

  it('dispatches oat-error for a per-frame render failure without stopping the loop', async () => {
    const el = mount('');
    const readyEvent = new Promise<void>((resolve) =>
      el.addEventListener('oat-manifest-ready', () => resolve(), { once: true })
    );
    el.source = new Uint8Array(200);
    await readyEvent;

    const errorEvent = new Promise<CustomEvent>((resolve) =>
      el.addEventListener('oat-error', (e) => resolve(e as CustomEvent), { once: true })
    );
    el.start();
    const evt = await errorEvent;

    expect(evt.detail.phase).toBe('render');
    expect(el.framesSent).toBeGreaterThanOrEqual(1); // counting continued despite the render failure
    el.stop();
  });
});

/** Resolves on the next `oat-manifest-ready`. */
function ready(el: OpticalSendElement): Promise<void> {
  return new Promise((resolve) => el.addEventListener('oat-manifest-ready', () => resolve(), { once: true }));
}

/** Frames sent during one second of fake time. */
function framesPerSecond(el: OpticalSendElement): number {
  const before = el.framesSent;
  vi.advanceTimersByTime(1000);
  return el.framesSent - before;
}

describe('<optical-send> frame timer', () => {
  afterEach(() => vi.useRealTimers());

  async function transmitting(attributes: Record<string, string> = {}): Promise<OpticalSendElement> {
    vi.useFakeTimers();
    const el = mount('');
    for (const [name, value] of Object.entries({ 'frame-rate': '10', ...attributes })) el.setAttribute(name, value);
    const prepared = ready(el);
    el.source = new Uint8Array(300);
    await prepared;
    el.start();
    return el;
  }

  it('keeps a single frame timer when source changes while transmitting', async () => {
    const el = await transmitting({ autostart: '' });
    for (let i = 0; i < 3; i++) {
      const prepared = ready(el);
      el.source = new Uint8Array(300 + i);
      await prepared;
    }
    expect(el.state).toBe('transmitting');
    expect(framesPerSecond(el)).toBe(10);
    el.pause();
    expect(framesPerSecond(el)).toBe(0);
  });

  it('keeps transmitting the new source without autostart if it was already transmitting', async () => {
    const el = await transmitting();
    const prepared = ready(el);
    el.source = new Uint8Array(400);
    await prepared;
    expect(el.state).toBe('transmitting');
    expect(framesPerSecond(el)).toBe(10);
    el.stop();
  });

  it('does not add a second timer when start() is called while a new source is preparing', async () => {
    const el = await transmitting();
    const prepared = ready(el);
    el.source = new Uint8Array(400);
    el.start();
    await prepared;
    expect(framesPerSecond(el)).toBe(10);
    el.stop();
    expect(framesPerSecond(el)).toBe(0);
  });

  it('stop() leaves a state that start() can resume from', async () => {
    const el = await transmitting();
    el.stop();
    expect(el.state).toBe('paused');
    el.start();
    expect(framesPerSecond(el)).toBe(10);
    el.stop();
  });

  it('resumes after being moved in the DOM', async () => {
    const el = await transmitting();
    const container = document.createElement('div');
    document.body.appendChild(container);
    container.appendChild(el);
    expect(el.state).toBe('transmitting');
    expect(framesPerSecond(el)).toBe(10);
    el.remove();
    expect(framesPerSecond(el)).toBe(0);
  });

  it('labels the toggle button by what a click will do', async () => {
    vi.useFakeTimers();
    const el = mount('');
    el.setAttribute('controls', '');
    const button = el.shadowRoot!.querySelector('button')!;
    expect(button.textContent).toBe('Start');
    const prepared = ready(el);
    el.source = 'label';
    await prepared;
    expect(button.textContent).toBe('Start');
    el.start();
    expect(button.textContent).toBe('Pause');
    el.pause();
    expect(button.textContent).toBe('Resume');
    const again = ready(el);
    el.source = 'another';
    await again;
    expect(button.textContent).toBe('Start');
  });
});

describe('<optical-send> limits and envelope options', () => {
  it('errors instead of transmitting a payload no receiver can decode', async () => {
    const el = mount('');
    el.setAttribute('block-size', '1');
    el.setAttribute('autostart', '');
    const failed = new Promise<CustomEvent>((resolve) =>
      el.addEventListener('oat-error', (e) => resolve(e as CustomEvent), { once: true })
    );
    const outcome = Promise.race([failed.then(() => 'error'), ready(el).then(() => 'ready')]);
    el.source = new Uint8Array(70_000);
    expect(await outcome).toBe('error');
    expect(el.state).toBe('error');
    expect(((await failed).detail.error as Error).message).toMatch(/too large/);
    expect(el.artifact).toBeNull();
    el.stop();
  });

  it('binds the artifact to the session-id attribute', async () => {
    const el = mount('');
    el.setAttribute('session-id', 'room-1');
    const prepared = ready(el);
    el.source = 'bound';
    await prepared;
    expect(el.artifact?.sessionId).toBe('room-1');
    expect(verifyArtifact(el.artifact!, { expectedSessionId: 'room-1' }).valid).toBe(true);
  });

  it('sets the artifact lifetime from the ttl-ms attribute', async () => {
    const el = mount('');
    el.setAttribute('ttl-ms', String(24 * 60 * 60 * 1000));
    const prepared = ready(el);
    el.source = 'long lived';
    await prepared;
    const { createdAt, expiresAt } = el.artifact!;
    expect(Date.parse(expiresAt!) - Date.parse(createdAt)).toBe(24 * 60 * 60 * 1000);
  });

  it('keeps the one hour default for a missing or invalid ttl-ms', async () => {
    const el = mount('');
    el.setAttribute('ttl-ms', 'soon');
    const prepared = ready(el);
    el.source = 'default lifetime';
    await prepared;
    const { createdAt, expiresAt } = el.artifact!;
    expect(Date.parse(expiresAt!) - Date.parse(createdAt)).toBe(60 * 60 * 1000);
  });

  it('builds a sandboxed-html view when ui-mode="sandboxed-html"', async () => {
    const el = mount('<template slot="proposal"><p>hi</p></template>');
    el.setAttribute('ui-mode', 'sandboxed-html');
    const prepared = ready(el);
    el.source = 'payload';
    await prepared;
    expect(el.artifact?.uiProposal?.requestedProfile).toBe('sandboxed-html');
    expect(el.artifact?.uiProposal?.preferredView).toEqual({
      kind: 'sandboxed-html',
      title: 'Optical transfer',
      html: '<p>hi</p>'
    });
  });
});

describe('<optical-send> source changes while an artifact is being built', () => {
  /** A Blob whose content arrives (or fails) when the test says so. */
  function slowBlob() {
    const blob = new Blob(['slow'], { type: 'text/slow' });
    let arrive!: () => void;
    let fail!: () => void;
    const content = new Promise<ArrayBuffer>((resolve, reject) => {
      arrive = () => resolve(new TextEncoder().encode('slow').buffer as ArrayBuffer);
      fail = () => reject(new Error('gone'));
    });
    blob.arrayBuffer = () => content;
    return { blob, arrive, fail };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

  it.each(['arrive', 'fail'] as const)('sends the last source when the first one is slower (%s)', async (end) => {
    const el = mount('');
    const events: string[] = [];
    for (const type of ['oat-manifest-ready', 'oat-error']) el.addEventListener(type, () => events.push(type));
    const slow = slowBlob();
    el.source = slow.blob;
    el.source = 'second';
    await settle();
    expect(el.artifact?.mediaType).toBe('text/plain');
    const second = el.artifact;

    slow[end]();
    await settle();
    expect(el.artifact).toBe(second);
    expect(el.state).toBe('manifest-ready');
    expect(events).toEqual(['oat-manifest-ready']);
  });

  it('sendArtifact() is not replaced by a source that was still loading', async () => {
    const el = mount('');
    const slow = slowBlob();
    el.source = slow.blob;
    const artifact = await buildArtifact({ mediaType: 'text/own', payload: new Uint8Array([1]) });
    el.sendArtifact(artifact);
    slow.arrive();
    await settle();
    expect(el.artifact).toBe(artifact);
  });

  it('prepare() right after setting a stream still sends the stream', async () => {
    const el = mount('');
    el.source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.close();
      }
    });
    await el.prepare();
    await settle();
    expect(el.artifact).not.toBeNull();
    expect(el.state).toBe('manifest-ready');
  });
});

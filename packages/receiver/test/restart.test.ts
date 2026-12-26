import { createCanvas } from '@napi-rs/canvas';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildArtifact, encodeCanonical } from '@johnhenry/oat-protocol';
import { prepareSource, generatePackets, renderPacketToCanvas, type ImageDataLike } from '@johnhenry/oat-qr-fountain';
import { defineOpticalReceive, OpticalReceiveElement } from '../src/optical-receive.js';

/** The camera and `<video>.play()` are stubbed; no test environment has a camera. */
const getUserMedia = vi.fn();
const stoppedTracks = vi.fn();

async function renderFrames(bytes: Uint8Array): Promise<ImageDataLike[]> {
  const generator = generatePackets(prepareSource(bytes, 200, new Uint8Array(16)));
  const canvas = createCanvas(500, 500);
  const frames: ImageDataLike[] = [];
  for (let i = 0; i < 20; i++) {
    await renderPacketToCanvas(canvas as unknown as Parameters<typeof renderPacketToCanvas>[0], generator.next().value);
    frames.push(canvas.getContext('2d').getImageData(0, 0, 500, 500));
  }
  return frames;
}

beforeAll(() => {
  defineOpticalReceive();
});

beforeEach(() => {
  vi.useFakeTimers();
  getUserMedia.mockReset();
  stoppedTracks.mockReset();
  getUserMedia.mockImplementation(async () => {
    const stream = new MediaStream();
    stream.getTracks = () => [{ stop: stoppedTracks } as unknown as MediaStreamTrack];
    return stream;
  });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function mount(): OpticalReceiveElement {
  const el = document.createElement('optical-receive') as OpticalReceiveElement;
  document.body.appendChild(el);
  return el;
}

describe('<optical-receive> camera lifecycle', () => {
  it('can start again after stop()', async () => {
    const el = mount();
    await el.start();
    expect(el.state).toBe('camera-ready');

    el.stop();
    expect(el.state).toBe('idle');
    expect(vi.getTimerCount()).toBe(0);

    await el.start();
    expect(el.state).toBe('camera-ready');
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);
    el.stop();
  });

  it('start() from rejected with the camera on keeps one scan loop and releases the old stream', async () => {
    const el = mount();
    await el.start();
    // Deliver an artifact that is rejected (unsigned, signature required) while the camera runs.
    el.setAttribute('require-signature', '');
    const artifact = await buildArtifact({ mediaType: 'text/plain', payload: new TextEncoder().encode('unsigned') });
    const rejected = new Promise((resolve) => el.addEventListener('oat-rejected', resolve, { once: true }));
    for (const frame of await renderFrames(encodeCanonical(artifact) as Uint8Array)) el.processFrame(frame);
    await rejected;
    expect(el.state).toBe('rejected');
    expect(vi.getTimerCount()).toBe(1);

    await el.start();
    expect(vi.getTimerCount()).toBe(1);
    expect(stoppedTracks).toHaveBeenCalledTimes(1);
    el.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('<optical-receive> stopped while the camera is starting', () => {
  /** Answers each camera request by hand, like a user in front of the permission prompt. */
  function promptedCamera() {
    const requests: { allow: () => ReturnType<typeof vi.fn>; deny: () => void }[] = [];
    getUserMedia.mockImplementation(
      () =>
        new Promise<MediaStream>((resolve, reject) => {
          requests.push({
            allow: () => {
              const stop = vi.fn();
              const stream = new MediaStream();
              stream.getTracks = () => [{ stop } as unknown as MediaStreamTrack];
              resolve(stream);
              return stop;
            },
            deny: () => reject(new DOMException('denied', 'NotAllowedError'))
          });
        })
    );
    return requests;
  }

  function expectOff(el: OpticalReceiveElement): void {
    expect(el.shadowRoot!.querySelector('video')!.srcObject).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  }

  it.each([
    ['stop()', (el: OpticalReceiveElement) => el.stop()],
    ['removal from the page', (el: OpticalReceiveElement) => el.remove()]
  ])('%s during the permission prompt keeps the camera off', async (_name, end) => {
    const requests = promptedCamera();
    const el = mount();
    const errors = vi.fn();
    el.addEventListener('oat-error', errors);
    const started = el.start();
    expect(el.state).toBe('permission-requested');
    end(el);
    expect(el.state).toBe('idle');

    const stopped = requests[0]!.allow();
    await started;
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(el.state).toBe('idle');
    expect(errors).not.toHaveBeenCalled();
    expectOff(el);
  });

  it('a denied prompt after stop() is not reported', async () => {
    const requests = promptedCamera();
    const el = mount();
    const errors = vi.fn();
    el.addEventListener('oat-error', errors);
    const started = el.start();
    el.stop();
    requests[0]!.deny();
    await started;
    expect(el.state).toBe('idle');
    expect(errors).not.toHaveBeenCalled();
  });

  it.each([[[0, 1]], [[1, 0]]])('start, stop, start keeps only the second camera (answers in order %j)', async (order) => {
    const requests = promptedCamera();
    const el = mount();
    const first = el.start();
    el.stop();
    const second = el.start();
    const stops: ReturnType<typeof vi.fn>[] = [];
    for (const i of order) {
      stops[i] = requests[i]!.allow();
      await [first, second][i];
    }
    expect(stops[0]).toHaveBeenCalledTimes(1);
    expect(stops[1]).not.toHaveBeenCalled();
    expect(el.state).toBe('camera-ready');
    expect(vi.getTimerCount()).toBe(1);
    el.stop();
    expect(stops[1]).toHaveBeenCalledTimes(1);
    expectOff(el);
  });

  it('stop() while the video is starting keeps the camera off', async () => {
    let playing!: () => void;
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockReturnValue(new Promise<void>((resolve) => (playing = resolve)));
    const el = mount();
    const started = el.start();
    await vi.waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalled());
    el.stop();
    playing();
    await started;
    expect(stoppedTracks).toHaveBeenCalledTimes(1);
    expect(el.state).toBe('idle');
    expectOff(el);
  });

  it('turns the camera off when the video cannot start', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new Error('no video'));
    const el = mount();
    await el.start();
    expect(el.state).toBe('error');
    expect(stoppedTracks).toHaveBeenCalledTimes(1);
    expectOff(el);
  });

  it.each(['permission-requested', 'camera-ready'])('stop() in a listener for %s is respected', async (state) => {
    const el = mount();
    el.addEventListener('oat-state-change', (e) => {
      if ((e as CustomEvent).detail.state === state) el.stop();
    });
    await el.start();
    expect(getUserMedia).toHaveBeenCalledTimes(state === 'camera-ready' ? 1 : 0);
    expect(stoppedTracks).toHaveBeenCalledTimes(state === 'camera-ready' ? 1 : 0);
    expect(el.state).toBe('idle');
    expectOff(el);
  });

  it('reset() during the prompt does not lose track of the request', async () => {
    const requests = promptedCamera();
    const el = mount();
    const started = el.start();
    el.reset();
    expect(el.state).toBe('permission-requested');
    void el.start();
    expect(requests).toHaveLength(1);
    el.stop();
    const stopped = requests[0]!.allow();
    await started;
    expect(stopped).toHaveBeenCalledTimes(1);
  });

  it('a frame that a worker still decodes after stop() is dropped', async () => {
    const el = mount();
    const listeners: Record<string, (e: unknown) => void> = {};
    let posted: { id?: number } = {};
    el.decodeWorker = {
      postMessage: (message: unknown) => { posted = message as typeof posted; },
      addEventListener: (type: string, fn: (e: unknown) => void) => { listeners[type] = fn; },
      removeEventListener: () => {},
      terminate: () => {}
    } as never;
    await el.start();
    const frames = vi.fn();
    el.addEventListener('oat-frame', frames);
    const done = el.processFrameAsync({ data: new Uint8ClampedArray(4), width: 1, height: 1 } as ImageDataLike);
    el.stop();
    listeners.message?.({ data: { type: 'result', id: posted.id, packet: null } });
    await done;
    expect(frames).not.toHaveBeenCalled();
    expect(el.state).toBe('idle');
  });
});

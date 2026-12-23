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

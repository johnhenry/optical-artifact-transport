export type FacingMode = 'environment' | 'user';

/**
 * Thin `getUserMedia` wrapper. Deliberately minimal — hardware access can't
 * be exercised in a headless test environment, so this stays a small,
 * obviously-correct seam rather than something with logic worth unit
 * testing. See `optical-receive.ts` for how the decode loop is structured
 * to be tested independently of this module (via `processFrame()`).
 */
export interface CameraController {
  readonly stream: MediaStream | null;
  /**
   * Requests the camera. Rejects with an `AbortError` if `stop()` or another
   * `start()` was called while the request was pending; the late stream is
   * stopped, so the camera does not stay on.
   */
  start(facingMode?: FacingMode): Promise<MediaStream>;
  stop(): void;
}

export function createCameraController(): CameraController {
  let stream: MediaStream | null = null;
  // Counts start() and stop() calls: a request that is no longer the latest
  // must not keep the stream it gets.
  let latest = 0;
  const release = () => {
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
  };
  return {
    get stream() {
      return stream;
    },
    async start(facingMode: FacingMode = 'environment') {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        throw new Error('optical-receive: camera access (getUserMedia) is not available in this environment');
      }
      const request = ++latest;
      release();
      const granted = await navigator.mediaDevices.getUserMedia({ video: { facingMode } });
      if (request !== latest) {
        granted.getTracks().forEach((track) => track.stop());
        throw new DOMException('optical-receive: the camera request was cancelled', 'AbortError');
      }
      stream = granted;
      return granted;
    },
    stop() {
      latest++;
      release();
    }
  };
}

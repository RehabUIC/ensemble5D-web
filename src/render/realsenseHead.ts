// realsenseHead.ts — HeadCAVE mode: the head from a RealSense depth camera (L515 or D435).
// The camera runs on this PC in scripts/realsense_head.py, which finds the face, measures how far it is with the
// depth camera and sends the head over a WebSocket (ws://localhost:8765) as JSON {x, y, z} in meters from the
// middle of the screen: x right, y up, z toward the viewer (the same frame as the webcam tracker).
// Same interface as HeadTracker, so the viewer uses either.
import * as THREE from 'three';

const DEFAULT_PORT = 8765;

export class RealSenseHead {
  /** the head, meters from the screen's middle (smoothed); null until the camera sends one */
  head: THREE.Vector3 | null = null;
  status = 'Head tracking off';
  onStatus: (text: string) => void = () => {};
  /** not used: the script places the camera itself (its --cam-y) */
  screenHeightM = 0.3;

  private ws: WebSocket | null = null;
  private running = false;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private raw = new THREE.Vector3();
  private lastMsg = 0;

  /** ?rsport=… on the page changes the port */
  private url(): string {
    const p = Number(new URL(window.location.href).searchParams.get('rsport')) || DEFAULT_PORT;
    return `ws://localhost:${p}`;
  }

  start(): Promise<void> {
    if (this.running) return Promise.resolve();
    this.running = true;
    this.connect();
    return Promise.resolve();
  }

  stop(): void {
    this.running = false;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.ws?.close();
    this.ws = null;
    this.head = null;
    this.setStatus('Head tracking off');
  }

  private connect(): void {
    if (!this.running) return;
    this.setStatus(`Connecting to the RealSense script (${this.url()}) …`);
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url());
    } catch {
      this.again();
      return;
    }
    this.ws = ws;
    ws.onopen = () => this.setStatus('RealSense connected: looking for a face…');
    ws.onmessage = (ev) => {
      try {
        const m = JSON.parse(String(ev.data)) as {
          x?: number;
          y?: number;
          z?: number;
          ok?: boolean;
          device?: string;
        };
        if (m.ok === false || m.x === undefined || m.y === undefined || m.z === undefined) {
          if (this.head) this.setStatus('No face seen: holding the last position');
          return;
        }
        this.raw.set(m.x, m.y, THREE.MathUtils.clamp(m.z, 0.2, 3));
        if (!this.head) this.head = this.raw.clone();
        this.lastMsg = performance.now();
        const name = m.device ? ` (${m.device})` : '';
        if (!this.status.startsWith('Tracking')) this.setStatus(`Tracking the head with the RealSense${name}`);
      } catch {
        // not a head message: ignore
      }
    };
    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      if (this.running) {
        this.setStatus('RealSense script not running: start scripts/realsense_head.py (retrying…)');
        this.again();
      }
    };
  }

  private again(): void {
    if (!this.running || this.retry) return;
    this.retry = setTimeout(() => {
      this.retry = null;
      this.connect();
    }, 2000);
  }

  /** call once per frame: moves `head` toward the newest position */
  update(dt: number): void {
    if (!this.running || !this.head) return;
    if (performance.now() - this.lastMsg > 1500 && this.status.startsWith('Tracking'))
      this.setStatus('No head data: holding the last position');
    // the camera sends 30 times a second: a light smoothing over ~0.05 s
    this.head.lerp(this.raw, 1 - Math.exp(-dt / 0.05));
  }

  private setStatus(text: string): void {
    if (text === this.status) return;
    this.status = text;
    this.onStatus(text);
  }
}

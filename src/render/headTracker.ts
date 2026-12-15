// headTracker.ts — HeadCAVE mode: where the viewer's head is, from the webcam.
// A MediaPipe face detector finds the two eyes in each video frame. Their distance in the picture gives how far
// the head is (real eyes are about 63 mm apart); their middle gives left/right and up/down.
// The result is in meters, measured from the middle of the screen: x right, y up, z toward the viewer.
// Assumes the webcam sits at the middle of the top edge of the screen and sees about 60° across.
import type { FaceDetector } from '@mediapipe/tasks-vision';
import * as THREE from 'three';

const VERSION = '1.4.0';
const WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/wasm`;
const MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
const REAL_EYES_M = 0.063; // average distance between the pupils
const WEBCAM_FOV_DEG = 60; // horizontal field of view of a usual laptop / desk webcam

export class HeadTracker {
  /** the head, meters from the screen's middle (smoothed); null while no face is seen */
  head: THREE.Vector3 | null = null;
  status = 'Head tracking off';
  onStatus: (text: string) => void = () => {};

  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private detector: FaceDetector | null = null;
  private running = false;
  private lastVideoTime = -1;
  private raw = new THREE.Vector3();

  /** screen height in meters, to move the webcam (top edge) to the screen's middle */
  screenHeightM = 0.3;

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.setStatus('Starting the webcam…');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, facingMode: 'user' },
        audio: false,
      });
      if (!this.running) return this.release();
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.srcObject = this.stream;
      await v.play();
      this.video = v;
      this.setStatus('Loading the face detector…');
      const vision = await import('@mediapipe/tasks-vision');
      const files = await vision.FilesetResolver.forVisionTasks(WASM);
      this.detector = await vision.FaceDetector.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        minDetectionConfidence: 0.5,
      });
      if (!this.running) return this.release();
      this.setStatus('Looking for a face…');
    } catch (err) {
      this.running = false;
      this.release();
      const why = err instanceof Error ? err.message : String(err);
      this.setStatus(`Head tracking failed: ${why}`);
    }
  }

  stop(): void {
    this.running = false;
    this.release();
    this.head = null;
    this.setStatus('Head tracking off');
  }

  /** call once per frame: reads the newest video frame and moves `head` toward it */
  update(dt: number): void {
    const v = this.video;
    const det = this.detector;
    if (!this.running || !v || !det || v.readyState < 2) return;
    if (v.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = v.currentTime;
      const found = det.detectForVideo(v, performance.now()).detections[0];
      const k = found?.keypoints;
      if (!k || k.length < 2) {
        if (this.head) this.setStatus('No face seen: holding the last position');
      } else {
        const aspect = v.videoWidth / Math.max(v.videoHeight, 1);
        const f = 0.5 / Math.tan(THREE.MathUtils.degToRad(WEBCAM_FOV_DEG / 2)); // focal length, picture widths
        // eyes 0 and 1; distance in picture widths
        const dx = k[1].x - k[0].x;
        const dy = (k[1].y - k[0].y) / aspect;
        const eyes = Math.max(Math.hypot(dx, dy), 1e-3);
        const z = (f * REAL_EYES_M) / eyes;
        const cx = (k[0].x + k[1].x) / 2;
        const cy = (k[0].y + k[1].y) / 2;
        // the picture is a mirror of the viewer: moving right moves the face to the left of the picture
        const x = ((0.5 - cx) * z) / f;
        const y = ((0.5 - cy) * z) / (f * aspect) + this.screenHeightM / 2;
        this.raw.set(x, y, THREE.MathUtils.clamp(z, 0.2, 2));
        if (!this.head) this.head = this.raw.clone();
        if (!this.status.startsWith('Tracking')) this.setStatus('Tracking the head');
      }
    }
    // smooth: follow the newest position over about 0.1 s
    if (this.head) this.head.lerp(this.raw, 1 - Math.exp(-dt / 0.1));
  }

  private setStatus(text: string): void {
    this.status = text;
    this.onStatus(text);
  }

  private release(): void {
    this.detector?.close();
    this.detector = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.video) this.video.srcObject = null;
    this.video = null;
    this.lastVideoTime = -1;
  }
}

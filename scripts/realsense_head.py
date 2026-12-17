"""realsense_head.py — head tracking for the Ensemble 5D web viewer with an Intel RealSense L515 or D435.

Finds the face in the colour picture, reads how far it is from the depth camera, and sends the head position to
the web viewer over a WebSocket (ws://localhost:8765), about 30 times a second.

The position is sent as JSON {"x", "y", "z"} in meters from the MIDDLE OF THE (CENTRE) SCREEN:
x to the right, y up, z toward the viewer — the frame the viewer's HeadCAVE mode uses.

Setup (Anaconda Prompt, once):
    conda create -n realsense python=3.11
    conda activate realsense
    pip install pyrealsense2==2.54.2.5684 mediapipe==0.10.14 opencv-python websockets numpy
  (2.54.2 is the last RealSense version that still knows the L515; it works for the D435 too.)

Run (camera plugged in):
    conda activate realsense
    python realsense_head.py                     # camera at the middle of the screen's bottom edge
    python realsense_head.py --cam-y -0.20 --tilt -10 --show
Then in the web viewer: View mode = HeadCAVE, Head tracker = RealSense, tick Head tracking.

Where the camera is: --cam-x / --cam-y / --cam-z = the camera's position from the middle of the screen, meters
(x right, y up, z toward you). Default: centred, 0.17 m down (the bottom edge of a ~34 cm tall screen), in the
screen's plane. --tilt = how far the camera looks down, degrees (negative = looks up).
On top of the screen instead: --cam-y 0.17. Check: sit centred in front of the screen; the printed
x should be ~0 and y about your eye height above the screen's middle.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import threading
import time

import numpy as np

try:
    import pyrealsense2 as rs
except ImportError:  # pragma: no cover
    raise SystemExit("pyrealsense2 is missing: pip install pyrealsense2==2.54.2.5684")
try:
    import websockets
except ImportError:  # pragma: no cover
    raise SystemExit("websockets is missing: pip install websockets")
import cv2


# ---------------------------------------------------------------------------------------------- face finder
class FaceFinder:
    """The point between the eyes, in pixels. MediaPipe if installed, else OpenCV's Haar face detector."""

    def __init__(self) -> None:
        self.mp = None
        try:
            import mediapipe as mp

            self.mp = mp.solutions.face_detection.FaceDetection(model_selection=0, min_detection_confidence=0.5)
            self.name = "MediaPipe"
        except Exception:
            path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
            self.haar = cv2.CascadeClassifier(path)
            self.name = "OpenCV Haar"

    def find(self, bgr: np.ndarray) -> tuple[float, float, float] | None:
        """(x, y) between the eyes and the face's width, pixels; None if no face."""
        h, w = bgr.shape[:2]
        if self.mp is not None:
            res = self.mp.process(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
            if not res.detections:
                return None
            d = max(res.detections, key=lambda d: d.location_data.relative_bounding_box.width)
            k = d.location_data.relative_keypoints  # 0 right eye, 1 left eye
            box = d.location_data.relative_bounding_box
            return ((k[0].x + k[1].x) / 2 * w, (k[0].y + k[1].y) / 2 * h, box.width * w)
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        faces = self.haar.detectMultiScale(gray, 1.2, 5, minSize=(60, 60))
        if len(faces) == 0:
            return None
        x, y, fw, fh = max(faces, key=lambda f: f[2])
        return (x + fw / 2, y + fh * 0.4, float(fw))  # the eyes sit ~40 % down the face box


# ---------------------------------------------------------------------------------------------- camera
def open_camera() -> tuple[rs.pipeline, rs.align, float, str]:
    """Starts colour + depth (sizes the camera supports), depth aligned to colour."""
    ctx = rs.context()
    if len(ctx.query_devices()) == 0:
        raise SystemExit("No RealSense camera found (L515 needs pyrealsense2 2.54.2 or older).")
    dev = ctx.query_devices()[0]
    name = dev.get_info(rs.camera_info.name)
    # D435: 640x480 colour and depth; L515: 960x540 colour, 640x480 depth; else: the camera's defaults
    tries = [((640, 480), (640, 480)), ((960, 540), (640, 480)), ((1280, 720), (1024, 768)), None]
    pipe = rs.pipeline()
    for t in tries:
        cfg = rs.config()
        if t is None:
            cfg.enable_stream(rs.stream.color, rs.format.bgr8)
            cfg.enable_stream(rs.stream.depth)
        else:
            (cw, ch), (dw, dh) = t
            cfg.enable_stream(rs.stream.color, cw, ch, rs.format.bgr8, 30)
            cfg.enable_stream(rs.stream.depth, dw, dh, rs.format.z16, 30)
        try:
            profile = pipe.start(cfg)
            break
        except RuntimeError:
            continue
    else:
        raise SystemExit("Could not start the camera's colour and depth streams.")
    scale = profile.get_device().first_depth_sensor().get_depth_scale()
    return pipe, rs.align(rs.stream.color), scale, name


def depth_at(depth: np.ndarray, scale: float, x: float, y: float, r: int) -> float | None:
    """The median depth (meters) of the valid pixels in a small square around (x, y)."""
    h, w = depth.shape
    x0, x1 = max(0, int(x) - r), min(w, int(x) + r + 1)
    y0, y1 = max(0, int(y) - r), min(h, int(y) + r + 1)
    patch = depth[y0:y1, x0:x1].astype(np.float32) * scale
    good = patch[(patch > 0.15) & (patch < 3.0)]
    return float(np.median(good)) if good.size >= 5 else None


# ---------------------------------------------------------------------------------------------- tracking
class Tracker:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.latest: dict = {"ok": False}
        self.lock = threading.Lock()
        self.running = True

    def to_screen(self, p: list[float]) -> tuple[float, float, float]:
        """Camera point (x right, y down, z forward, as the camera sees) → meters from the screen's middle."""
        a = self.args
        t = math.radians(a.tilt)
        X, Y, Z = p
        # the camera looks at the viewer: its right is the viewer's left (−x); down tilted by `tilt`
        sx = a.cam_x - X
        sy = a.cam_y - Y * math.cos(t) - Z * math.sin(t)
        sz = a.cam_z - Y * math.sin(t) + Z * math.cos(t)
        return sx, sy, sz

    def run(self) -> None:
        try:
            self._run()
        except BaseException as err:  # the camera failed: say why and stop the server too
            print(f"Camera stopped: {err}")
            self.running = False

    def _run(self) -> None:
        pipe, align, scale, name = open_camera()
        finder = FaceFinder()
        print(f"Camera: {name}   face finder: {finder.name}")
        intr = None
        smooth = None
        last_print = 0.0
        try:
            while self.running:
                frames = align.process(pipe.wait_for_frames())
                color, depth_f = frames.get_color_frame(), frames.get_depth_frame()
                if not color or not depth_f:
                    continue
                if intr is None:
                    intr = color.profile.as_video_stream_profile().intrinsics
                img = np.asanyarray(color.get_data())
                depth = np.asanyarray(depth_f.get_data())
                face = finder.find(img)
                msg: dict = {"ok": False, "device": name}
                if face:
                    fx, fy, fw = face
                    r = max(3, int(fw * 0.06))
                    d = depth_at(depth, scale, fx, fy, r)
                    if d is None:  # the eyes can read badly (glasses): try the forehead and the cheeks
                        for ox, oy in ((0, -0.25), (-0.2, 0.25), (0.2, 0.25)):
                            d = depth_at(depth, scale, fx + ox * fw, fy + oy * fw, r)
                            if d is not None:
                                break
                    if d is not None:
                        p = rs.rs2_deproject_pixel_to_point(intr, [fx, fy], d)
                        pos = np.array(self.to_screen(p))
                        smooth = pos if smooth is None else smooth + 0.6 * (pos - smooth)
                        msg = {
                            "ok": True,
                            "x": round(float(smooth[0]), 4),
                            "y": round(float(smooth[1]), 4),
                            "z": round(float(smooth[2]), 4),
                            "device": name,
                        }
                with self.lock:
                    self.latest = msg
                now = time.time()
                if now - last_print > 1:
                    last_print = now
                    if msg["ok"]:
                        print(f"head  x {msg['x']:+.3f}  y {msg['y']:+.3f}  z {msg['z']:.3f} m")
                    else:
                        print("no face")
                if self.args.show:
                    if face:
                        cv2.circle(img, (int(face[0]), int(face[1])), 6, (0, 255, 255), 2)
                    cv2.imshow("RealSense head (q to quit)", img)
                    if cv2.waitKey(1) & 0xFF == ord("q"):
                        self.running = False
        finally:
            pipe.stop()
            cv2.destroyAllWindows()


# ---------------------------------------------------------------------------------------------- WebSocket
async def serve(tracker: Tracker, port: int) -> None:
    clients: set = set()

    async def handler(ws, *_):
        clients.add(ws)
        print(f"web viewer connected ({len(clients)})")
        try:
            await ws.wait_closed()
        finally:
            clients.discard(ws)
            print(f"web viewer left ({len(clients)})")

    async with websockets.serve(handler, "localhost", port):
        print(f"Sending the head on ws://localhost:{port}  (Ctrl+C to stop)")
        while tracker.running:
            with tracker.lock:
                text = json.dumps(tracker.latest)
            for ws in list(clients):
                try:
                    await ws.send(text)
                except Exception:
                    clients.discard(ws)
            await asyncio.sleep(1 / 30)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8765, help="WebSocket port (default 8765)")
    ap.add_argument("--cam-x", type=float, default=0.0, help="camera right of the screen's middle, m")
    ap.add_argument(
        "--cam-y", type=float, default=-0.17, help="camera above the screen's middle, m (negative = below)"
    )
    ap.add_argument("--cam-z", type=float, default=0.0, help="camera in front of the screen, m")
    ap.add_argument("--tilt", type=float, default=0.0, help="camera looking down, degrees (negative = up)")
    ap.add_argument("--show", action="store_true", help="show the camera picture with the found face")
    args = ap.parse_args()

    tracker = Tracker(args)
    cam = threading.Thread(target=tracker.run, daemon=True)
    cam.start()
    try:
        asyncio.run(serve(tracker, args.port))
    except KeyboardInterrupt:
        pass
    finally:
        tracker.running = False
        cam.join(timeout=2)


if __name__ == "__main__":
    main()

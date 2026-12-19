/**
 * AirCanvas AI — Real-Time Hand Gesture Tracker (MediaPipe Hands via Tasks Vision)
 * Lazy-loads @mediapipe/tasks-vision from jsDelivr when the user clicks Start Camera.
 */

const VISION_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export class HandGestureTracker {
  constructor() {
    this.landmarker = null;
    this.loading = false;
    this.smoothX = null;
    this.smoothY = null;
    this.smoothing = 0.45;
    this.lastGesture = 'none';
    this.gestureStability = 0;
  }

  async init() {
    if (this.landmarker) return;
    this.loading = true;
    try {
      const vision = await import(/* @vite-ignore */ `${VISION_CDN}/vision_bundle.mjs`);
      const fileset = await vision.FilesetResolver.forVisionTasks(`${VISION_CDN}/wasm`);
      this.landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: MODEL_URL,
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numHands: 1,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.6,
        minTrackingConfidence: 0.55,
      });
    } finally {
      this.loading = false;
    }
  }

  resetSmoothing() {
    this.smoothX = null;
    this.smoothY = null;
    this.lastGesture = 'none';
    this.gestureStability = 0;
  }

  /**
   * Detects hand landmarks & classifies the active AirCanvas gesture.
   * Returns { gesture, x, y, landmarks, palmSpan } or null if no hand.
   */
  detect(videoEl, timestampMs, viewportW, viewportH) {
    if (!this.landmarker || !videoEl || videoEl.readyState < 2) return null;

    const result = this.landmarker.detectForVideo(videoEl, timestampMs);
    if (!result.landmarks || result.landmarks.length === 0) {
      this.smoothX = null;
      this.smoothY = null;
      this.lastGesture = 'none';
      return null;
    }

    const lm = result.landmarks[0];
    const rawGesture = classifyGesture(lm);

    // Debounce noisy single-frame flips
    if (rawGesture === this.lastGesture) {
      this.gestureStability = Math.min(this.gestureStability + 1, 20);
    } else {
      this.lastGesture = rawGesture;
      this.gestureStability = 1;
    }

    // Choose tracking anchor landmark based on active gesture
    const anchor = getGestureAnchor(lm, rawGesture);
    const targetX = (1 - anchor.x) * viewportW;
    const targetY = anchor.y * viewportH;

    if (this.smoothX === null) {
      this.smoothX = targetX;
      this.smoothY = targetY;
    } else {
      const a = this.smoothing;
      this.smoothX = this.smoothX + (targetX - this.smoothX) * a;
      this.smoothY = this.smoothY + (targetY - this.smoothY) * a;
    }

    const palmSpan = dist(lm[0], lm[9]) * Math.min(viewportW, viewportH);

    return {
      gesture: rawGesture,
      stable: this.gestureStability >= 2,
      stability: this.gestureStability,
      x: this.smoothX,
      y: this.smoothY,
      landmarks: lm,
      palmSpan,
    };
  }
}

function getGestureAnchor(lm, gesture) {
  if (gesture === 'redo') {
    return { x: (lm[4].x + lm[8].x) * 0.5, y: (lm[4].y + lm[8].y) * 0.5 };
  }
  if (gesture === 'erase' || gesture === 'clear' || gesture === 'recognize' || gesture === 'theme' || gesture === 'laser' || gesture === 'undo') {
    return lm[9];
  }
  return lm[8];
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Robust scale-invariant finger extension classifier using wrist-to-tip distance
 * compared to wrist-to-PIP joint distance. Works regardless of hand tilt or size.
 *
 * Recognized gestures (9 total):
 *  - draw      : Index finger up only
 *  - hover     : Index + middle fingers up (peace sign)
 *  - erase     : Open palm (4 fingers up)
 *  - clear     : Closed fist
 *  - recognize : Thumbs up
 *  - undo      : Three fingers up (index, middle, ring)
 *  - redo      : Thumb and index finger pinch
 *  - laser     : Pinky and thumb extended (shaka)
 *  - theme     : Thumbs down
 */
export function classifyGesture(lm) {
  const wrist = lm[0];
  const palmSize = dist(wrist, lm[9]) || 0.001;

  const isExtended = (tipIdx, pipIdx) =>
    dist(wrist, lm[tipIdx]) > dist(wrist, lm[pipIdx]) * 1.14;

  const indexUp = isExtended(8, 6);
  const middleUp = isExtended(12, 10);
  const ringUp = isExtended(16, 14);
  const pinkyUp = isExtended(20, 18);

  const upCount = [indexUp, middleUp, ringUp, pinkyUp].filter(Boolean).length;

  // Thumb geometry relative to palm landmarks
  const thumbOut =
    dist(lm[4], lm[17]) > dist(lm[3], lm[17]) * 1.14 ||
    dist(lm[4], lm[5]) > palmSize * 0.45;

  const thumbDx = lm[4].x - lm[2].x;
  const thumbDy = lm[4].y - lm[2].y;
  const thumbMostlyVertical = Math.abs(thumbDy) > Math.abs(thumbDx) * 0.78;

  // In MediaPipe image space, smaller Y = higher (upward), larger Y = lower (downward)
  const thumbUpward =
    thumbOut &&
    thumbMostlyVertical &&
    lm[4].y < lm[3].y - palmSize * 0.12 &&
    lm[4].y < lm[2].y - palmSize * 0.2 &&
    lm[4].y < lm[5].y;

  const thumbDownward =
    thumbOut &&
    thumbMostlyVertical &&
    lm[4].y > lm[3].y + palmSize * 0.12 &&
    lm[4].y > lm[2].y + palmSize * 0.2 &&
    dist(lm[4], lm[6]) > palmSize * 0.28;

  // Thumb-index pinch detection (disambiguated from tight fist, thumbs up/down & open draw)
  const pinchDist = dist(lm[4], lm[8]);
  const thumbToIndexPip = dist(lm[4], lm[6]);
  const indexTipFromMcp = dist(lm[8], lm[5]);
  const isPinch =
    pinchDist < palmSize * 0.34 &&
    indexTipFromMcp > palmSize * 0.34 &&
    pinchDist < thumbToIndexPip * 1.08;

  // 1. Open palm (4 fingers up) → Erase
  if (upCount === 4) return 'erase';

  // 2. Three fingers up (index, middle, ring; pinky down) → Undo
  if (indexUp && middleUp && ringUp && !pinkyUp) return 'undo';

  // 3. Pinky + thumb extended (shaka) → Switch to Laser Pointer mode
  if (!indexUp && !middleUp && !ringUp && pinkyUp && thumbOut) return 'laser';

  // 4. Thumb + index pinch (OK-pinch or isolated pinch) → Redo
  if (isPinch && !(indexUp && middleUp && !ringUp && !pinkyUp)) return 'redo';

  // 5. Thumbs up (other 4 curled, thumb extended upward) → AI Recognize
  if (upCount === 0 && thumbUpward) return 'recognize';

  // 6. Thumbs down (other 4 curled, thumb extended downward) → Change background
  if (upCount === 0 && thumbDownward) return 'theme';

  // 7. Closed fist (no fingers up, thumb tucked / horizontal) → Clear
  if (upCount === 0) return 'clear';

  // 8. Index + middle (peace sign) → Hover / pen up
  if (indexUp && middleUp && !ringUp && !pinkyUp) return 'hover';

  // 9. Index only → Draw
  if (indexUp && !middleUp && !ringUp && !pinkyUp) return 'draw';

  // Neutral fallback lifts pen safely instead of leaving stray marks
  return 'hover';
}

/**
 * AirCanvas AI — Main Application Controller
 * Connects CanvasEngine, HandGestureTracker, OCR/Gemini recognizer, and HUD UI.
 */

import { CanvasEngine } from './canvas-engine.js';
import { HandGestureTracker } from './gestures.js';
import { recognizeWriting, trySolveMath } from './recognizer.js';

const STORAGE_KEY = 'aircanvas_ai_prefs_v1';
const HISTORY_KEY = 'aircanvas_ai_history_v1';

// DOM references
const els = {
  body: document.body,
  webcam: document.getElementById('webcam'),
  inkCanvas: document.getElementById('ink-canvas'),
  overlayCanvas: document.getElementById('overlay-canvas'),
  emptyState: document.getElementById('empty-state'),
  camStatusChip: document.getElementById('cam-status-chip'),
  fpsCounter: document.getElementById('fps-counter'),

  statusDot: document.getElementById('status-dot'),
  gestureLabel: document.getElementById('gesture-label'),
  gestureHint: document.getElementById('gesture-hint'),

  btnCamera: document.getElementById('btn-camera'),
  cameraBtnLabel: document.getElementById('camera-btn-label'),
  btnSettings: document.getElementById('btn-settings'),
  btnPanel: document.getElementById('btn-panel'),
  sidePanel: document.getElementById('side-panel'),

  btnRecognize: document.getElementById('btn-recognize'),
  btnBeautify: document.getElementById('btn-beautify'),
  ocrEngineBadge: document.getElementById('ocr-engine-badge'),
  strokeCount: document.getElementById('stroke-count'),
  ocrProgressWrap: document.getElementById('ocr-progress-wrap'),
  ocrProgressFill: document.getElementById('ocr-progress-fill'),
  ocrProgressText: document.getElementById('ocr-progress-text'),

  recognizedText: document.getElementById('recognized-text'),
  btnCopyText: document.getElementById('btn-copy-text'),
  btnDownloadTxt: document.getElementById('btn-download-txt'),
  btnClearText: document.getElementById('btn-clear-text'),

  mathCard: document.getElementById('math-card'),
  mathExpr: document.getElementById('math-expr'),
  mathAns: document.getElementById('math-ans'),

  captureHistory: document.getElementById('capture-history'),
  historyCount: document.getElementById('history-count'),

  brushSize: document.getElementById('brush-size'),
  sizeDot: document.getElementById('size-dot'),
  btnGlow: document.getElementById('btn-glow'),
  btnAutoShape: document.getElementById('btn-autoshape'),
  btnUndo: document.getElementById('btn-undo'),
  btnRedo: document.getElementById('btn-redo'),
  btnClear: document.getElementById('btn-clear'),
  btnExport: document.getElementById('btn-export'),

  settingsModal: document.getElementById('settings-modal'),
  btnCloseSettings: document.getElementById('btn-close-settings'),
  btnSaveSettings: document.getElementById('btn-save-settings'),
  settingSmoothing: document.getElementById('setting-smoothing'),
  smoothingVal: document.getElementById('smoothing-val'),
  settingCamOpacity: document.getElementById('setting-cam-opacity'),
  camOpacityVal: document.getElementById('cam-opacity-val'),
  settingSkeleton: document.getElementById('setting-skeleton'),
  settingGeminiKey: document.getElementById('setting-gemini-key'),

  toastContainer: document.getElementById('toast-container'),
};

// State
const prefs = loadPrefs();
const engine = new CanvasEngine(els.inkCanvas, els.overlayCanvas);
const tracker = new HandGestureTracker();

let currentTool = 'pen';
let currentColor = '#22d3ee';
let currentSize = 6;
let cameraActive = false;
let mediaStream = null;
let pointerDown = false;
let handIsDrawing = false;
let isRecognizing = false;

// Gesture hold state & cooldowns (prevents accidental repeated triggers)
const DISCRETE_GESTURES = {
  clear: { holdMs: 1100, cooldownMs: 1500, minStability: 4, color: '#fb7185', label: 'Hold to Clear', cooldownLabel: 'Cleared' },
  recognize: { holdMs: 900, cooldownMs: 2200, minStability: 4, color: '#34d399', label: 'Hold for AI OCR', cooldownLabel: 'AI OCR Triggered' },
  undo: { holdMs: 550, cooldownMs: 1000, minStability: 4, color: '#38bdf8', label: 'Hold to Undo', cooldownLabel: 'Undo Triggered' },
  redo: { holdMs: 550, cooldownMs: 1000, minStability: 4, color: '#a78bfa', label: 'Hold to Redo', cooldownLabel: 'Redo Triggered' },
  laser: { holdMs: 500, cooldownMs: 1200, minStability: 4, color: '#f472b6', label: 'Laser Mode', cooldownLabel: 'Laser Mode Active' },
  theme: { holdMs: 750, cooldownMs: 1400, minStability: 4, color: '#fb923c', label: 'Switch Background', cooldownLabel: 'Background Changed' },
};
const SURFACE_ORDER = ['dark', 'grid', 'white'];
const SURFACE_LABELS = { dark: 'Slate', grid: 'Grid', white: 'Paper' };

let activeHold = { gesture: null, start: 0 };
const actionCooldowns = { clear: 0, recognize: 0, undo: 0, redo: 0, laser: 0, theme: 0 };
let globalCooldownUntil = 0;

// FPS measurement
let frameCount = 0;
let lastFpsTime = performance.now();
let lastVideoTime = -1;
let lastHandState = null;

// History
let historyItems = loadHistory();

/* ------------------------------------------------------------------ */
/* Initialization                                                     */
/* ------------------------------------------------------------------ */

function init() {
  applyPrefsToUI();
  els.body.classList.add('panel-open');

  engine.onChange = syncCanvasUI;
  syncCanvasUI();
  updateSizePreview();
  renderHistory();
  updateEngineBadge();

  bindUIEvents();
  window.addEventListener('resize', () => engine.resize());

  requestAnimationFrame(mainLoop);
}

function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return {
        surface: 'dark',
        smoothing: 0.45,
        camOpacity: 45,
        showSkeleton: true,
        geminiApiKey: '',
        ...JSON.parse(raw),
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    surface: 'dark',
    smoothing: 0.45,
    camOpacity: 45,
    showSkeleton: true,
    geminiApiKey: '',
  };
}

function savePrefs() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

function applyPrefsToUI() {
  setSurface(prefs.surface, false);
  tracker.smoothing = prefs.smoothing;
  els.settingSmoothing.value = String(prefs.smoothing);
  els.smoothingVal.textContent = prefs.smoothing.toFixed(2);
  els.settingCamOpacity.value = String(prefs.camOpacity);
  els.camOpacityVal.textContent = `${prefs.camOpacity}%`;
  document.documentElement.style.setProperty('--cam-opacity', String(prefs.camOpacity / 100));
  els.settingSkeleton.checked = prefs.showSkeleton;
  els.settingGeminiKey.value = prefs.geminiApiKey;
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveHistory() {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(historyItems.slice(0, 15)));
  } catch {
    // ignore
  }
}

/* ------------------------------------------------------------------ */
/* Event Bindings                                                     */
/* ------------------------------------------------------------------ */

function bindUIEvents() {
  // Pointer drawing (mouse / trackpad / stylus / touch)
  els.inkCanvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);

  // Surface switcher
  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => setSurface(btn.dataset.surface, true));
  });

  // Tools
  document.querySelectorAll('[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });

  // Colors
  document.querySelectorAll('.swatch').forEach((btn) => {
    btn.addEventListener('click', () => setColor(btn.dataset.color));
  });

  // Brush size & toggles
  els.brushSize.addEventListener('input', () => {
    currentSize = Number(els.brushSize.value);
    updateSizePreview();
  });

  els.btnGlow.addEventListener('click', () => {
    engine.glowEnabled = !engine.glowEnabled;
    els.btnGlow.classList.toggle('active', engine.glowEnabled);
    showToast(engine.glowEnabled ? 'Neon ink glow enabled' : 'Neon ink glow disabled');
  });

  els.btnAutoShape.addEventListener('click', () => {
    engine.autoShape = !engine.autoShape;
    els.btnAutoShape.classList.toggle('active', engine.autoShape);
    showToast(engine.autoShape ? 'Auto-Shape snapping ON' : 'Auto-Shape snapping OFF');
  });

  // Canvas actions
  els.btnUndo.addEventListener('click', () => engine.undo());
  els.btnRedo.addEventListener('click', () => engine.redo());
  els.btnClear.addEventListener('click', handleClearCanvas);
  els.btnExport.addEventListener('click', handleExportPNG);
  els.btnBeautify.addEventListener('click', handleBeautify);

  // AI Recognition
  els.btnRecognize.addEventListener('click', handleRecognize);

  els.recognizedText.addEventListener('input', () => {
    const math = trySolveMath(els.recognizedText.value);
    showMathResult(math);
  });

  els.btnCopyText.addEventListener('click', async () => {
    const text = els.recognizedText.value.trim();
    if (!text) return showToast('Nothing to copy yet.');
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied recognized text to clipboard', 'success');
    } catch {
      els.recognizedText.select();
      document.execCommand('copy');
      showToast('Copied text', 'success');
    }
  });

  els.btnDownloadTxt.addEventListener('click', () => {
    const text = els.recognizedText.value.trim();
    if (!text) return showToast('Nothing to download yet.');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aircanvas-notes-${timestampSlug()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Downloaded .txt notes', 'success');
  });

  els.btnClearText.addEventListener('click', () => {
    els.recognizedText.value = '';
    showMathResult(null);
  });

  // Panel tabs
  document.querySelectorAll('.panel-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.panel-tab').forEach((t) => {
        t.classList.remove('active');
        t.setAttribute('aria-selected', 'false');
      });
      document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
      tab.classList.add('active');
      tab.setAttribute('aria-selected', 'true');
      document.getElementById(`tab-${tab.dataset.tab}`).classList.add('active');
    });
  });

  // Toggle side panel
  els.btnPanel.addEventListener('click', () => {
    const collapsed = els.sidePanel.classList.toggle('collapsed');
    els.btnPanel.classList.toggle('active', !collapsed);
    els.body.classList.toggle('panel-open', !collapsed);
  });

  // Camera toggle
  els.btnCamera.addEventListener('click', toggleCamera);

  // Settings modal
  els.btnSettings.addEventListener('click', () => els.settingsModal.classList.remove('hidden'));
  els.btnCloseSettings.addEventListener('click', () => els.settingsModal.classList.add('hidden'));
  els.settingsModal.addEventListener('click', (e) => {
    if (e.target === els.settingsModal) els.settingsModal.classList.add('hidden');
  });

  els.settingSmoothing.addEventListener('input', () => {
    els.smoothingVal.textContent = Number(els.settingSmoothing.value).toFixed(2);
  });

  els.settingCamOpacity.addEventListener('input', () => {
    const val = Number(els.settingCamOpacity.value);
    els.camOpacityVal.textContent = `${val}%`;
    document.documentElement.style.setProperty('--cam-opacity', String(val / 100));
  });

  els.btnSaveSettings.addEventListener('click', () => {
    prefs.smoothing = Number(els.settingSmoothing.value);
    prefs.camOpacity = Number(els.settingCamOpacity.value);
    prefs.showSkeleton = els.settingSkeleton.checked;
    prefs.geminiApiKey = els.settingGeminiKey.value.trim();
    tracker.smoothing = prefs.smoothing;
    document.documentElement.style.setProperty('--cam-opacity', String(prefs.camOpacity / 100));
    savePrefs();
    updateEngineBadge();
    els.settingsModal.classList.add('hidden');
    showToast('Preferences saved', 'success');
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) engine.redo();
      else engine.undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      engine.redo();
      return;
    }

    switch (e.key.toLowerCase()) {
      case 'p': setTool('pen'); break;
      case 'e': setTool('eraser'); break;
      case 'l': setTool('laser'); break;
      case 'b': handleBeautify(); break;
      case 'r': handleRecognize(); break;
      case 'c': handleClearCanvas(); break;
      case 'm': toggleCamera(); break;
      case 's':
        if (!e.ctrlKey && !e.metaKey) handleExportPNG();
        break;
    }
  });
}

/* ------------------------------------------------------------------ */
/* Pointer Fallback Handlers                                          */
/* ------------------------------------------------------------------ */

function onPointerDown(e) {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  if (handIsDrawing) return;

  pointerDown = true;
  els.inkCanvas.setPointerCapture?.(e.pointerId);
  engine.beginStroke({
    x: e.clientX,
    y: e.clientY,
    color: currentColor,
    size: currentSize,
    tool: currentTool,
  });

  if (currentTool === 'pen') {
    els.emptyState.classList.add('fade-out');
  }
}

function onPointerMove(e) {
  if (!pointerDown) return;
  engine.appendPoint(e.clientX, e.clientY, currentTool);
}

function onPointerUp() {
  if (!pointerDown) return;
  pointerDown = false;
  const snapped = engine.endStroke();
  if (snapped) showToast(`Snapped to ${snapped}`);
}

/* ------------------------------------------------------------------ */
/* Camera & MediaPipe Hand Tracking Loop                              */
/* ------------------------------------------------------------------ */

async function toggleCamera() {
  if (cameraActive) {
    stopCamera();
    return;
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast('Camera API unavailable in this browser context. Use mouse/touch instead.', 'error');
    return;
  }

  els.btnCamera.disabled = true;
  els.cameraBtnLabel.textContent = 'Starting...';
  setGestureHUD('hover', 'Loading Tracker', 'Initializing MediaPipe hand model');

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
      audio: false,
    });
    els.webcam.srcObject = mediaStream;
    await els.webcam.play();

    await tracker.init();

    cameraActive = true;
    els.webcam.classList.add('active');
    els.body.classList.add('camera-on');
    els.camStatusChip.classList.remove('hidden');
    els.btnCamera.classList.add('active-cam');
    els.cameraBtnLabel.textContent = 'Stop Camera';
    setGestureHUD('hover', 'Tracking Active', 'Show one hand to the camera');
    showToast('Hand tracking ready! Hold ☝️ index finger to write.', 'success');
  } catch (err) {
    stopCamera();
    const msg =
      err?.name === 'NotAllowedError'
        ? 'Camera permission denied. Allow access or keep drawing with mouse.'
        : `Could not start hand tracking: ${err?.message || 'Check camera & internet'}`;
    showToast(msg, 'error');
  } finally {
    els.btnCamera.disabled = false;
  }
}

function stopCamera() {
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
  els.webcam.srcObject = null;
  els.webcam.classList.remove('active');
  els.body.classList.remove('camera-on');
  els.camStatusChip.classList.add('hidden');
  els.btnCamera.classList.remove('active-cam');
  els.cameraBtnLabel.textContent = 'Start Camera';

  if (handIsDrawing) {
    engine.endStroke();
    handIsDrawing = false;
  }

  cameraActive = false;
  lastHandState = null;
  resetGestureHold();
  tracker.resetSmoothing();
  highlightGestureCard(null);
  setGestureHUD('idle', 'Pointer Mode', 'Draw with mouse or start camera');
}

function mainLoop(now) {
  let overlayOpts = {};

  if (cameraActive && els.webcam.readyState >= 2) {
    // Only re-run MediaPipe when a fresh video frame arrives
    if (els.webcam.currentTime !== lastVideoTime) {
      lastVideoTime = els.webcam.currentTime;
      lastHandState = tracker.detect(els.webcam, now, engine.width, engine.height);

      frameCount++;
      if (now - lastFpsTime >= 1000) {
        els.fpsCounter.textContent = `${frameCount} fps`;
        frameCount = 0;
        lastFpsTime = now;
      }
    }

    if (lastHandState) {
      overlayOpts = processHandGesture(lastHandState, now);
    } else {
      if (handIsDrawing) {
        engine.endStroke();
        handIsDrawing = false;
      }
      resetGestureHold();
      highlightGestureCard(null);
      setGestureHUD('hover', 'No Hand Seen', 'Raise your hand inside the frame');
    }
  }

  engine.renderOverlay(overlayOpts);
  requestAnimationFrame(mainLoop);
}

function resetGestureHold() {
  activeHold.gesture = null;
  activeHold.start = 0;
}

function processHandGesture(state, now) {
  const { gesture, stable, stability = 0, x, y, landmarks, palmSpan } = state;
  const eraserDiameter = Math.max(38, Math.min(84, palmSpan * 0.48));
  let holdProgress = 0;
  let holdColor = '#fb7185';

  highlightGestureCard(gesture);

  // Manage drawing / erasing transitions
  if (stable && gesture === 'draw') {
    resetGestureHold();

    const activeTool = currentTool === 'laser' ? 'laser' : 'pen';
    if (!handIsDrawing) {
      handIsDrawing = true;
      engine.beginStroke({ x, y, color: currentColor, size: currentSize, tool: activeTool });
      if (activeTool === 'pen') els.emptyState.classList.add('fade-out');
    } else {
      engine.appendPoint(x, y, activeTool);
    }
    setGestureHUD('draw', activeTool === 'laser' ? 'Laser Pointer' : 'Drawing', 'Index finger active');
  } else if (stable && gesture === 'erase') {
    resetGestureHold();

    if (!handIsDrawing || engine.activeStroke?.tool !== 'eraser') {
      if (handIsDrawing) engine.endStroke();
      handIsDrawing = true;
      engine.beginStroke({ x, y, color: '#000', size: eraserDiameter / 4.2, tool: 'eraser' });
    } else {
      engine.appendPoint(x, y, 'eraser');
    }
    setGestureHUD('erase', 'Erasing', 'Open palm eraser');
  } else {
    if (handIsDrawing) {
      const snapped = engine.endStroke();
      if (snapped) showToast(`Snapped to ${snapped}`);
      handIsDrawing = false;
    }

    const cfg = DISCRETE_GESTURES[gesture];
    if (cfg && stability >= cfg.minStability) {
      const inCooldown = now < actionCooldowns[gesture] || now < globalCooldownUntil;
      holdColor = cfg.color;

      if (inCooldown) {
        resetGestureHold();
        setGestureHUD(gesture, cfg.cooldownLabel, 'Lower hand or wait a moment');
      } else {
        if (activeHold.gesture !== gesture) {
          activeHold.gesture = gesture;
          activeHold.start = now;
        }
        holdProgress = (now - activeHold.start) / cfg.holdMs;
        setGestureHUD(gesture, cfg.label, `${Math.min(100, Math.round(holdProgress * 100))}%`);

        if (holdProgress >= 1) {
          runGestureAction(gesture);
          resetGestureHold();
          actionCooldowns[gesture] = now + cfg.cooldownMs;
          globalCooldownUntil = now + 450;
          holdProgress = 0;
        }
      }
    } else if (cfg) {
      // Brief stabilization wait so single-frame flickers never fire actions
      setGestureHUD(gesture, 'Stabilizing...', `Hold ${cfg.label.toLowerCase()}`);
    } else {
      resetGestureHold();
      const toolHint = currentTool === 'laser' ? 'Laser ready · ☝️ Point' : '✌️ Pen up · ☝️ Draw';
      setGestureHUD('hover', 'Hovering', toolHint);
    }
  }

  return {
    pointer: {
      x,
      y,
      mode: gesture,
      size: gesture === 'erase' ? eraserDiameter / 4.2 : currentSize,
      color: currentColor,
    },
    landmarks,
    showSkeleton: prefs.showSkeleton,
    holdProgress,
    holdColor,
  };
}

function runGestureAction(gesture) {
  switch (gesture) {
    case 'clear':
      handleClearCanvas();
      break;
    case 'recognize':
      handleRecognize();
      break;
    case 'undo':
      if (engine.undo()) showToast('Undid last stroke', 'info');
      else showToast('Nothing to undo');
      break;
    case 'redo':
      if (engine.redo()) showToast('Redid stroke', 'info');
      else showToast('Nothing to redo');
      break;
    case 'laser':
      if (currentTool !== 'laser') {
        setTool('laser');
        showToast('Switched to Laser Pointer mode', 'success');
      } else {
        showToast('Already in Laser Pointer mode');
      }
      break;
    case 'theme':
      handleCycleSurface();
      break;
  }
}

function handleCycleSurface() {
  const idx = SURFACE_ORDER.indexOf(engine.surfaceMode);
  const next = SURFACE_ORDER[(idx + 1) % SURFACE_ORDER.length];
  setSurface(next, true);
  showToast(`Background: ${SURFACE_LABELS[next]}`, 'success');
}

/* ------------------------------------------------------------------ */
/* Feature Actions                                                    */
/* ------------------------------------------------------------------ */

async function handleRecognize() {
  if (isRecognizing) return;
  if (!engine.hasInk()) {
    showToast('Draw or write something on the canvas first.');
    return;
  }

  const dataUrl = engine.getOCRDataURL();
  if (!dataUrl) {
    showToast('No visible ink found to recognize.');
    return;
  }

  isRecognizing = true;
  els.btnRecognize.disabled = true;
  els.ocrProgressWrap.classList.remove('hidden');
  els.ocrProgressFill.style.width = '10%';
  els.ocrProgressText.textContent = 'Preparing ink snapshot...';

  // Ensure AI Output panel is open & on AI tab
  if (els.sidePanel.classList.contains('collapsed')) {
    els.sidePanel.classList.remove('collapsed');
    els.btnPanel.classList.add('active');
    els.body.classList.add('panel-open');
  }
  document.querySelector('.panel-tab[data-tab="ai"]')?.click();

  try {
    const result = await recognizeWriting({
      dataUrl,
      geminiApiKey: prefs.geminiApiKey,
      onProgress: (p, msg) => {
        els.ocrProgressFill.style.width = `${Math.round(p * 100)}%`;
        els.ocrProgressText.textContent = msg;
      },
    });

    if (result.text) {
      els.recognizedText.value = result.text;
      showMathResult(result.math);
      pushHistory({
        text: result.text,
        math: result.math ? `${result.math.expr} = ${result.math.value}` : '',
        engine: result.engine,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
      showToast(`Converted via ${result.engine}`, 'success');
    } else {
      showToast('No clear text detected. Try writing larger with thicker strokes.', 'error');
    }
  } catch (err) {
    showToast(err?.message || 'Recognition failed', 'error');
  } finally {
    isRecognizing = false;
    els.btnRecognize.disabled = false;
    setTimeout(() => els.ocrProgressWrap.classList.add('hidden'), 650);
  }
}

function handleBeautify() {
  const count = engine.beautifyAll();
  if (count > 0) {
    showToast(`Beautified ${count} shape${count > 1 ? 's' : ''}`, 'success');
  } else {
    showToast('Draw a line, circle, triangle, or rectangle to beautify.');
  }
}

function handleClearCanvas() {
  if (engine.clear()) {
    showToast('Canvas cleared');
  }
}

function handleExportPNG() {
  if (!engine.hasInk()) {
    showToast('Draw something before exporting.');
    return;
  }
  const url = engine.exportPNG();
  const a = document.createElement('a');
  a.href = url;
  a.download = `aircanvas-${timestampSlug()}.png`;
  a.click();
  showToast('Exported canvas as PNG', 'success');
}

/* ------------------------------------------------------------------ */
/* UI Helpers                                                         */
/* ------------------------------------------------------------------ */

function setSurface(mode, persist = true) {
  const valid = ['dark', 'grid', 'white'].includes(mode) ? mode : 'dark';
  els.body.classList.remove('mode-dark', 'mode-grid', 'mode-white');
  els.body.classList.add(`mode-${valid}`);
  engine.surfaceMode = valid;

  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.surface === valid);
  });

  // Smart default ink contrast when switching to/from paper mode
  if (valid === 'white' && currentColor === '#f8fafc') {
    setColor('#0f172a');
  } else if (valid !== 'white' && currentColor === '#0f172a') {
    setColor('#22d3ee');
  }

  engine.redrawAll();
  if (persist) {
    prefs.surface = valid;
    savePrefs();
  }
}

function setTool(tool) {
  currentTool = tool;
  document.querySelectorAll('[data-tool]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tool === tool);
  });
}

function setColor(hex) {
  currentColor = hex;
  document.querySelectorAll('.swatch').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.color === hex);
  });
  updateSizePreview();
  if (currentTool === 'eraser') setTool('pen');
}

function updateSizePreview() {
  const px = Math.min(18, Math.max(4, currentSize));
  els.sizeDot.style.width = `${px}px`;
  els.sizeDot.style.height = `${px}px`;
  els.sizeDot.style.background = currentColor;
}

function syncCanvasUI() {
  const count = engine.getStrokeCount();
  els.strokeCount.textContent = `${count} stroke${count === 1 ? '' : 's'}`;
  els.btnUndo.disabled = !engine.canUndo();
  els.btnRedo.disabled = !engine.canRedo();
  els.emptyState.classList.toggle('fade-out', engine.hasInk());
}

function setGestureHUD(mode, label, hint) {
  els.statusDot.className = `status-dot dot-${mode}`;
  els.gestureLabel.textContent = label;
  els.gestureHint.textContent = hint;
}

function highlightGestureCard(gesture) {
  document.querySelectorAll('.gesture-item').forEach((item) => {
    item.classList.toggle('live', item.dataset.gestureCard === gesture);
  });
}

function showMathResult(math) {
  if (!math) {
    els.mathCard.classList.add('hidden');
    return;
  }
  els.mathExpr.textContent = math.expr;
  els.mathAns.textContent = math.value;
  els.mathCard.classList.remove('hidden');
}

function updateEngineBadge() {
  const hasGemini = Boolean(prefs.geminiApiKey && prefs.geminiApiKey.trim());
  els.ocrEngineBadge.textContent = hasGemini ? 'Gemini Vision AI' : 'Local OCR · Tesseract';
  els.ocrEngineBadge.classList.toggle('gemini', hasGemini);
}

function pushHistory(entry) {
  historyItems.unshift(entry);
  historyItems = historyItems.slice(0, 15);
  saveHistory();
  renderHistory();
}

function renderHistory() {
  els.historyCount.textContent = String(historyItems.length);
  if (historyItems.length === 0) {
    els.captureHistory.innerHTML =
      '<p class="empty-history">No captures yet. Converted text snapshots appear here.</p>';
    return;
  }

  els.captureHistory.innerHTML = '';
  for (const item of historyItems) {
    const card = document.createElement('div');
    card.className = 'history-item';

    const textEl = document.createElement('div');
    textEl.className = 'history-item-text';
    textEl.textContent = item.math ? `${item.text} → ${item.math}` : item.text;

    const meta = document.createElement('div');
    meta.className = 'history-item-meta';
    const eng = document.createElement('span');
    eng.textContent = item.engine;
    const tm = document.createElement('span');
    tm.textContent = item.time;
    meta.append(eng, tm);

    card.append(textEl, meta);
    card.addEventListener('click', () => {
      els.recognizedText.value = item.text;
      showMathResult(trySolveMath(item.text));
      showToast('Loaded capture');
    });

    els.captureHistory.appendChild(card);
  }
}

function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  els.toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.25s ease';
    setTimeout(() => toast.remove(), 260);
  }, 2400);
}

function timestampSlug() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
}

init();

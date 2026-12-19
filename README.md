# AirCanvas AI — Turning Hand Gestures into Digital Writing

A real-time, browser-based spatial writing studio that turns hand gestures captured from your webcam into smooth digital ink, auto-beautified geometric shapes, editable text, and solved math expressions.

## Features

- **Real-Time Hand Tracking** — Powered by MediaPipe Tasks Vision (`HandLandmarker`) running locally in your browser with exponential smoothing to remove webcam jitter.
- **Mouse / Touch Fallback** — Draw, erase, laser-point, beautify shapes, and run AI recognition immediately even without a webcam.
- **AI Handwriting → Text (OCR)** — Works **free out of the box** via on-device **Tesseract.js** OCR with automatic tight-crop black-on-white preprocessing. Optionally add a **Gemini API key** in Settings for enhanced cursive handwriting and math solving with Gemini Vision.
- **Safe Math Solver** — Automatically detects and evaluates arithmetic expressions (`+`, `-`, `*`, `/`, `^`, parentheses) using a custom recursive-descent parser (no `eval()`).
- **Shape Auto-Beautification** — Snaps rough freehand lines, circles/ellipses, rectangles, and triangles into crisp vector geometry either live (**Shapes** toggle) or on demand (**Beautify** button / `B`).
- **Vector-Backed Canvas** — Lossless Undo/Redo, 3 canvas surfaces (**Slate**, **Grid**, **Paper**), AR webcam overlay with adjustable opacity, neon ink glow, and high-DPI PNG / `.txt` export.

## Hand Gesture Controls

| Gesture | Hand Pose | Action |
| :--- | :--- | :--- |
| ☝️ **Draw** | Index finger extended only | Write smoothly in the air (or laser-point when Laser tool is selected) |
| ✌️ **Hover** | Index + middle fingers up | Lift pen and move cursor without drawing |
| ✋ **Erase** | Open palm (4–5 fingers up) | Soft circular eraser scaled to your hand size |
| ✊ **Clear** | Closed fist (hold 1.1s, 1.5s cooldown) | Clears the canvas with a hold-progress ring |
| 👍 **Recognize** | Thumbs up (hold 0.9s, 2.2s cooldown) | Runs AI handwriting-to-text OCR and math solving |
| 3️⃣ **Undo** | Three fingers up: index, middle & ring (hold 0.55s, 1.0s cooldown) | Undoes the last drawing stroke |
| 👌 **Redo** | Thumb and index finger pinch (hold 0.55s, 1.0s cooldown) | Redoes the last undone stroke |
| 🤙 **Laser Pointer** | Pinky and thumb extended (hold 0.5s, 1.2s cooldown) | Switches active tool to Laser Pointer mode |
| 👎 **Background** | Thumbs down (hold 0.75s, 1.4s cooldown) | Cycles canvas background (Slate → Grid → Paper) |

> **Tip:** Action gestures require 4 consecutive stable frames plus a brief hold progress ring and cooldown so accidental transitions never fire repeated actions. The top status pill always shows the live detected gesture, hold percentage, and cooldown state.

## Keyboard Shortcuts

- `P` Pen · `E` Eraser · `L` Laser Pointer
- `B` Beautify Shapes · `R` Convert to Text (AI OCR)
- `C` Clear Canvas · `M` Toggle Webcam Hand Tracking
- `S` Export PNG · `Ctrl+Z` Undo · `Ctrl+Y` Redo

## Project Structure

```text
aircanvas-ai/
├── index.html        # App layout, layered canvas stage, HUD, side drawer, settings modal
├── styles.css        # Frosted-glass spatial UI & light/dark/grid canvas themes
├── app.js            # Main controller, webcam lifecycle, shortcuts & persistence
├── canvas-engine.js  # Vector stroke engine, smoothing, OCR preprocessing & shape detector
├── gestures.js       # MediaPipe HandLandmarker wrapper & scale-invariant gesture classifier
├── recognizer.js     # Tesseract.js OCR, optional Gemini Vision API & safe math evaluator
└── README.md
```

## Running Locally

Because ES modules and webcam permissions require HTTP (not `file://`), serve the folder with any local web server:

```bash
# Python 3
python -m http.server 8080

# Or Node.js
npx serve .
```

Then open `http://localhost:8080` in Chrome or Edge.

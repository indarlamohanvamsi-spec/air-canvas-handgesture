/**
 * AirCanvas AI — Handwriting Recognition & Safe Math Solver
 * Uses free on-device Tesseract.js OCR by default, or optional Gemini Vision API
 * when the user configures a key in Settings.
 */

let tesseractPromise = null;

function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractPromise) return tesseractPromise;

  tesseractPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    script.async = true;
    script.onload = () => resolve(window.Tesseract);
    script.onerror = () => reject(new Error('Failed to load Tesseract.js from CDN.'));
    document.head.appendChild(script);
  });
  return tesseractPromise;
}

export async function recognizeWriting({ dataUrl, geminiApiKey = '', onProgress = () => {} }) {
  const key = (geminiApiKey || '').trim();
  if (key) {
    return recognizeWithGemini(dataUrl, key, onProgress);
  }
  return recognizeWithTesseract(dataUrl, onProgress);
}

async function recognizeWithTesseract(dataUrl, onProgress) {
  onProgress(0.12, 'Loading Tesseract OCR engine...');
  const Tesseract = await loadTesseract();

  onProgress(0.28, 'Analyzing handwritten strokes...');
  const result = await Tesseract.recognize(dataUrl, 'eng', {
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress(0.3 + m.progress * 0.65, `Recognizing... ${Math.round(m.progress * 100)}%`);
      } else if (m.status) {
        onProgress(0.22, m.status.charAt(0).toUpperCase() + m.status.slice(1) + '...');
      }
    },
  });

  const text = (result?.data?.text || '').trim();
  const confidence = Math.round(result?.data?.confidence || 0);
  const math = trySolveMath(text);

  onProgress(1, 'Done');
  return { text, confidence, math, engine: 'Tesseract OCR' };
}

async function recognizeWithGemini(dataUrl, apiKey, onProgress) {
  onProgress(0.25, 'Sending snapshot to Gemini Vision...');
  const base64 = dataUrl.split(',')[1];
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`;

  const prompt = [
    'Transcribe the handwritten text or mathematical expression in this image accurately.',
    'Return ONLY valid JSON with two keys:',
    '{"text": "<exact transcription>", "mathResult": "<solved result string if it is a math expression, otherwise empty string>"}',
    'Do not include markdown code fences.',
  ].join(' ');

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            { inline_data: { mime_type: 'image/png', data: base64 } },
          ],
        },
      ],
      generationConfig: { temperature: 0.1 },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 120)}`);
  }

  onProgress(0.85, 'Parsing AI response...');
  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
  const cleaned = raw.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();

  let text = cleaned;
  let math = null;

  try {
    const parsed = JSON.parse(cleaned);
    text = String(parsed.text || '').trim();
    if (parsed.mathResult) {
      math = { expr: text.replace(/=\s*\??$/, '').trim(), value: String(parsed.mathResult).trim() };
    }
  } catch {
    // Fallback to raw plain text
  }

  if (!math) math = trySolveMath(text);
  onProgress(1, 'Done');
  return { text, confidence: 98, math, engine: 'Gemini Vision' };
}

/* ------------------------------------------------------------------ */
/* Safe Recursive-Descent Arithmetic Evaluator (NO eval/Function)     */
/* ------------------------------------------------------------------ */

export function trySolveMath(rawText) {
  if (!rawText) return null;
  const line = rawText
    .split('\n')[0]
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/[−–—]/g, '-')
    .replace(/=\s*\??\s*$/, '')
    .replace(/\s+/g, '');

  // Must contain at least one digit and one binary operator, and only valid math chars
  if (!/\d/.test(line) || !/[+\-*/^]/.test(line)) return null;
  if (!/^[0-9+\-*/^().]+$/.test(line)) return null;

  try {
    const value = evaluateMath(line);
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    const formatted = Number.isInteger(value)
      ? String(value)
      : Number(value.toFixed(6)).toString();
    return { expr: line, value: formatted };
  } catch {
    return null;
  }
}

function evaluateMath(expr) {
  let pos = 0;

  const peek = () => expr[pos];
  const consume = () => expr[pos++];

  function parseExpression() {
    let left = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parsePower();
    while (peek() === '*' || peek() === '/') {
      const op = consume();
      const right = parsePower();
      if (op === '/') {
        if (right === 0) throw new Error('Division by zero');
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parsePower() {
    let base = parseUnary();
    if (peek() === '^') {
      consume();
      const exp = parsePower();
      base = Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary() {
    if (peek() === '-') {
      consume();
      return -parseUnary();
    }
    if (peek() === '+') {
      consume();
      return parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary() {
    if (peek() === '(') {
      consume();
      const val = parseExpression();
      if (consume() !== ')') throw new Error('Missing closing parenthesis');
      return val;
    }
    const start = pos;
    while (pos < expr.length && /[0-9.]/.test(expr[pos])) pos++;
    if (start === pos) throw new Error('Unexpected token');
    const num = Number(expr.slice(start, pos));
    if (Number.isNaN(num)) throw new Error('Invalid number');
    return num;
  }

  const result = parseExpression();
  if (pos !== expr.length) throw new Error('Trailing characters');
  return result;
}

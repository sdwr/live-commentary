const toggleBtn = document.getElementById('toggle');
const clearBtn = document.getElementById('clear');
const statusEl = document.getElementById('status');
const meterFill = document.getElementById('meter-fill');
const feedEl = document.getElementById('feed');

const SILENCE_RMS = 0.012;
const SILENCE_MS = 1500;
const MIN_SPEECH_MS = 600;
const MAX_CHUNK_MS = 8000;

let recording = false;
let stream = null;
let audioCtx = null;
let analyser = null;
let mediaRecorder = null;
let mimeType = '';
let chunks = [];
let rafId = null;
let lastVoiceAt = 0;
let speechStartedAt = 0;
let recorderStartedAt = 0;
let entries = [];
let nextEntryId = 1;

function setStatus(label, cls) {
  statusEl.textContent = label;
  statusEl.className = `status ${cls}`;
}

function pickMimeType() {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/mpeg'];
  for (const t of candidates) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(t)) return t;
  }
  return '';
}

async function start() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (err) {
    setStatus('mic blocked', 'error');
    console.error(err);
    return;
  }

  mimeType = pickMimeType();
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const src = audioCtx.createMediaStreamSource(stream);
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 1024;
  src.connect(analyser);

  startNewRecorder();
  loopMeter();

  recording = true;
  toggleBtn.textContent = 'Stop';
  toggleBtn.classList.add('recording');
  setStatus('listening', 'listening');
}

function startNewRecorder() {
  chunks = [];
  speechStartedAt = 0;
  lastVoiceAt = 0;
  recorderStartedAt = performance.now();
  const opts = mimeType ? { mimeType } : undefined;
  mediaRecorder = new MediaRecorder(stream, opts);
  mediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  mediaRecorder.onstop = handleChunkStop;
  mediaRecorder.start();
}

async function handleChunkStop() {
  const speechDuration = lastVoiceAt - speechStartedAt;
  const blob = new Blob(chunks, { type: mimeType || 'audio/webm' });
  if (recording) startNewRecorder();

  if (speechDuration < MIN_SPEECH_MS || blob.size < 4000) return;

  setStatus('transcribing', 'thinking');
  try {
    const fd = new FormData();
    const ext = (mimeType.includes('mp4') ? 'm4a' : mimeType.includes('mpeg') ? 'mp3' : 'webm');
    fd.append('audio', blob, `chunk.${ext}`);
    const r = await fetch('/api/transcribe', { method: 'POST', body: fd });
    if (!r.ok) throw new Error(`transcribe ${r.status}`);
    const { text } = await r.json();
    if (text) addEntry(text);
    setStatus(recording ? 'listening' : 'idle', recording ? 'listening' : 'idle');
  } catch (err) {
    console.error(err);
    setStatus('error', 'error');
  }
}

function addEntry(text) {
  const entry = { id: nextEntryId++, text, insights: null, loading: true };
  entries.push(entry);
  renderEntry(entry);
  scrollFeed();
  fetchInsightsFor(entry);
}

function fullTranscript() {
  return entries.map((e) => e.text).join(' ').trim();
}

async function fetchInsightsFor(entry) {
  try {
    const r = await fetch('/api/insights', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript: fullTranscript() }),
    });
    if (!r.ok) throw new Error(`insights ${r.status}`);
    entry.insights = await r.json();
  } catch (err) {
    console.error(err);
    entry.insights = { error: err.message };
  } finally {
    entry.loading = false;
    renderEntry(entry);
    scrollFeed();
  }
}

const CARD_FIELDS = [
  ['Summary', 'sum', 'summary'],
  ['Suggestion', 'ask', 'suggestion'],
  ['Action', 'act', 'action'],
  ['Search', 'srch', 'search'],
];

function renderEntry(entry) {
  let block = document.getElementById(`entry-${entry.id}`);
  if (!block) {
    block = document.createElement('article');
    block.className = 'entry';
    block.id = `entry-${entry.id}`;
    block.innerHTML = `
      <div class="entry-text"></div>
      <div class="entry-insights"></div>
    `;
    feedEl.appendChild(block);
  }
  block.querySelector('.entry-text').textContent = entry.text;

  const ins = block.querySelector('.entry-insights');
  ins.innerHTML = '';
  if (entry.loading) {
    const pending = document.createElement('div');
    pending.className = 'pill pending';
    pending.textContent = 'thinking…';
    ins.appendChild(pending);
    return;
  }
  if (!entry.insights || entry.insights.error) {
    const err = document.createElement('div');
    err.className = 'pill error';
    err.textContent = entry.insights?.error || 'no insights';
    ins.appendChild(err);
    return;
  }
  for (const [label, cls, key] of CARD_FIELDS) {
    const value = entry.insights[key];
    if (!value) continue;
    const pill = document.createElement('div');
    pill.className = `pill ${cls}`;
    const labelEl = document.createElement('span');
    labelEl.className = 'pill-label';
    labelEl.textContent = label;
    const textEl = document.createElement('span');
    textEl.className = 'pill-text';
    textEl.textContent = value;
    pill.appendChild(labelEl);
    pill.appendChild(textEl);
    ins.appendChild(pill);
  }
}

function scrollFeed() {
  feedEl.scrollTop = feedEl.scrollHeight;
}

function loopMeter() {
  if (!analyser) return;
  const buf = new Float32Array(analyser.fftSize);
  const tick = () => {
    if (!analyser) return;
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / buf.length);
    meterFill.style.width = Math.min(100, rms * 600) + '%';

    const now = performance.now();
    if (rms > SILENCE_RMS) {
      if (!speechStartedAt) speechStartedAt = now;
      lastVoiceAt = now;
    }

    const silenceCut = lastVoiceAt && now - lastVoiceAt > SILENCE_MS && speechStartedAt;
    const maxCut = speechStartedAt && now - recorderStartedAt > MAX_CHUNK_MS;
    if ((silenceCut || maxCut) && mediaRecorder && mediaRecorder.state === 'recording') {
      mediaRecorder.stop();
    }
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
}

function stop() {
  recording = false;
  toggleBtn.textContent = 'Start';
  toggleBtn.classList.remove('recording');
  setStatus('idle', 'idle');
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    try { mediaRecorder.stop(); } catch {}
  }
  if (rafId) cancelAnimationFrame(rafId);
  rafId = null;
  if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; }
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  analyser = null;
  meterFill.style.width = '0%';
}

toggleBtn.addEventListener('click', () => {
  if (recording) stop(); else start();
});

clearBtn.addEventListener('click', () => {
  entries = [];
  feedEl.innerHTML = '';
});

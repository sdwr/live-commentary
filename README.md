# Echo AI

Live transcription + AI suggestions, runnable from your phone's browser.

Inspired by Edward Wong's Echo AI write-up — but using OpenAI Whisper for STT and DeepSeek for the insight cards.

## Stack

- **Frontend:** vanilla HTML/CSS/JS. `MediaRecorder` + `AnalyserNode` RMS for silence detection.
- **Backend:** Node + Express. `/api/transcribe` → Whisper. `/api/insights` → DeepSeek (OpenAI-compatible).
- Phone access: tunnel `http://localhost:3000` over HTTPS (iOS Safari requires HTTPS for the mic).

## Setup

```powershell
cd C:\Users\roryk\echo-ai
npm install
Copy-Item .env.example .env
# edit .env and fill in OPENAI_API_KEY + DEEPSEEK_API_KEY
npm start
```

Then open `http://localhost:3000` on your laptop to confirm it works.

## Running it on your phone

iOS Safari (and Chrome on iOS) refuse `getUserMedia` over plain HTTP. Pick one:

**Option A — Cloudflare quick tunnel (no account):**

```powershell
winget install --id Cloudflare.cloudflared -e
cloudflared tunnel --url http://localhost:3000
```

Copy the `https://<random>.trycloudflare.com` URL → open it on your phone → tap **Start** → grant mic permission.

**Option B — ngrok:**

```powershell
ngrok http 3000
```

## How it works

1. Browser captures mic via `MediaRecorder`.
2. An `AnalyserNode` samples ~60×/sec and computes RMS. When the user speaks (RMS > 0.012) then goes quiet for 1.5 s, the current recorder is stopped.
3. The resulting audio blob is POSTed to `/api/transcribe` → Whisper → text.
4. Text is appended to the running transcript, then POSTed to `/api/insights` → DeepSeek returns JSON with `summary` / `follow_up` / `action` / `search`.
5. A new `MediaRecorder` starts immediately so you don't miss the next utterance.

## Tunables (in `public/app.js`)

| Const | Default | Effect |
|---|---|---|
| `SILENCE_RMS` | `0.012` | Lower = more sensitive to quiet speech |
| `SILENCE_MS` | `1500` | How long of a pause ends an utterance |
| `MIN_SPEECH_MS` | `600` | Drop chunks shorter than this (filters coughs) |

## Notes

- This is batch chunked transcription (same trade-off as the original article): ~1.5 s lag between pause and insight. Switching to streaming STT (Deepgram, AssemblyAI, or Whisper via `gpt-4o-transcribe` with chunked uploads) would tighten that.
- `DEEPSEEK_MODEL` defaults to `deepseek-chat` (auto-routes to current). Override in `.env` to pin a specific snapshot.

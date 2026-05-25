import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import OpenAI from 'openai';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

let _openai, _deepseek;
function openai() {
  if (!process.env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is not set');
  return (_openai ||= new OpenAI({ apiKey: process.env.OPENAI_API_KEY }));
}
function deepseek() {
  if (!process.env.DEEPSEEK_API_KEY) throw new Error('DEEPSEEK_API_KEY is not set');
  return (_deepseek ||= new OpenAI({
    apiKey: process.env.DEEPSEEK_API_KEY,
    baseURL: 'https://api.deepseek.com',
  }));
}
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';

app.use(express.json({ limit: '1mb' }));
app.use(express.static(join(__dirname, 'public')));

app.post('/api/transcribe', upload.single('audio'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'no audio file' });
  try {
    const ext = (req.file.mimetype.split('/')[1] || 'webm').split(';')[0];
    const file = await OpenAI.toFile(
      Readable.from(req.file.buffer),
      `chunk.${ext === 'mp4' ? 'm4a' : ext}`,
      { type: req.file.mimetype }
    );
    const result = await openai().audio.transcriptions.create({
      file,
      model: 'whisper-1',
      response_format: 'json',
    });
    res.json({ text: (result.text || '').trim() });
  } catch (err) {
    console.error('[transcribe]', err);
    res.status(500).json({ error: err.message });
  }
});

const INSIGHT_SYSTEM = `You are a real-time conversation assistant. Given a running transcript, return exactly one JSON object with these keys:
- "summary": one sentence summarising the latest exchange
- "suggestion": a non-obvious insight, observation, or suggestion that would help the listener — a useful framing, a missed angle, a thing worth considering, or a recommendation. Avoid generic advice.
- "action": a concrete action item implied by the conversation (or "" if none)
- "search": a useful web search query to learn more (or "" if none)
Respond with JSON only, no prose, no markdown fences.`;

app.post('/api/insights', async (req, res) => {
  const transcript = (req.body?.transcript || '').toString().slice(-4000);
  if (!transcript.trim()) return res.json({ summary: '', follow_up: '', action: '', search: '' });
  try {
    const completion = await deepseek().chat.completions.create({
      model: DEEPSEEK_MODEL,
      response_format: { type: 'json_object' },
      temperature: 0.4,
      messages: [
        { role: 'system', content: INSIGHT_SYSTEM },
        { role: 'user', content: `Transcript so far:\n"""\n${transcript}\n"""` },
      ],
    });
    const raw = completion.choices[0]?.message?.content || '{}';
    let parsed = {};
    try { parsed = JSON.parse(raw); } catch { parsed = { summary: raw }; }
    res.json({
      summary: parsed.summary || '',
      suggestion: parsed.suggestion || parsed.insight || '',
      action: parsed.action || '',
      search: parsed.search || '',
    });
  } catch (err) {
    console.error('[insights]', err);
    res.status(500).json({ error: err.message });
  }
});

const port = Number(process.env.PORT || 3000);
app.listen(port, '0.0.0.0', () => {
  console.log(`echo-ai listening on http://0.0.0.0:${port}`);
});

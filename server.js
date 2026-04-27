const express = require('express');
const cors = require('cors');

const app = express();
app.use(express.json({ limit: '10kb' })); // Block oversized requests

// ── CORS: replace '*' with your actual website URL once deployed ──
// e.g. origin: 'https://my-noted-app.netlify.app'
app.use(cors({ origin: '*' }));

// ── Simple in-memory rate limiter ──
// Allows 15 requests per IP per hour
const rateLimitMap = new Map();
const LIMIT = 15;         // max requests
const WINDOW_MS = 60 * 60 * 1000; // 1 hour

function rateLimit(req, res, next) {
  const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const entry = rateLimitMap.get(ip) || { count: 0, resetAt: now + WINDOW_MS };

  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + WINDOW_MS;
  }

  entry.count++;
  rateLimitMap.set(ip, entry);

  if (entry.count > LIMIT) {
    return res.status(429).json({
      error: `Rate limit reached. You can send ${LIMIT} messages per hour. Please try again later.`
    });
  }

  next();
}

// ── /api/chat  — used by the AI assistant panel ──
app.post('/api/chat', rateLimit, async (req, res) => {
  const { prompt } = req.body;

  if (!prompt || typeof prompt !== 'string') {
    return res.status(400).json({ error: 'Missing or invalid prompt.' });
  }
  if (prompt.length > 3000) {
    return res.status(400).json({ error: 'Prompt too long (max 3000 characters).' });
  }

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 1000,
        system: 'You are a helpful study assistant built into a student note-taking app called Noted. Be concise, clear, and encouraging. Format responses with line breaks for readability.',
        messages: [{ role: 'user', content: prompt }]
      })
    });

    const data = await response.json();

    if (!response.ok) {
      console.error('Anthropic error:', data);
      return res.status(502).json({ error: 'AI service error. Please try again.' });
    }

    const reply = data.content?.[0]?.text || 'Sorry, I could not get a response.';
    res.json({ reply });

  } catch (err) {
    console.error('Server error:', err);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// ── /api/flashcards  — used by the flashcard generator ──
app.post('/api/flashcards', rateLimit, async (req, res) => {
  const { title, content } = req.body;

  if (!content || typeof content !== 'string') {
    return res.status(400).json({ error: 'Missing note content.' });
  }
  if (content.length > 4000) {
    return res.status(400).json({ error: 'Note too long (max 4000 characters).' });
  }

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 1000,
        system: 'You generate flashcards from student notes. Return ONLY a JSON array of objects with "q" (question) and "a" (answer) keys. No markdown, no preamble, no backticks. Maximum 8 cards.',
        messages: [{ role: 'user', content: `Generate flashcards from this note titled "${title}":\n\n${content.slice(0, 2000)}` }]
      })
    });

    const data = await response.json();

    if (!response.ok) {
      console.error('Anthropic error:', data);
      return res.status(502).json({ error: 'AI service error. Please try again.' });
    }

    const raw = data.content?.[0]?.text || '[]';
    let cards;
    try {
      cards = JSON.parse(raw.replace(/```json|```/g, '').trim());
    } catch {
      cards = [
        { q: 'What is the main topic of this note?', a: title || 'Review your note.' },
        { q: 'Name one key concept from this note.', a: 'Open your note to review the content.' }
      ];
    }

    res.json({ cards });

  } catch (err) {
    console.error('Server error:', err);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// ── Health check (Render uses this to confirm the app is alive) ──
app.get('/health', (req, res) => res.json({ status: 'ok' }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Noted backend running on port ${PORT}`));

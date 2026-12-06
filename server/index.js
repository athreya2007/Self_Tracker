import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadDb,
  saveDb,
  getTodayStr,
  recalculateScoreForDate
} from './store.js';
import {
  initWebPush,
  sendPushToAll,
  sendEmailNotification,
  isEmailConfigured,
  startCronJobs
} from './notifications.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/api/state', (_req, res) => {
  const db = loadDb();
  const today = getTodayStr();
  recalculateScoreForDate(db, today);
  saveDb(db);

  const scoreHistory = Object.entries(db.dailyScores)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-14)
    .map(([date, info]) => ({ date, ...info }));

  res.json({
    today,
    notes: db.notes,
    tasks: db.tasks.filter((t) => t.date === today),
    scoreHistory,
    settings: db.settings,
    emailConfigured: isEmailConfigured(),
    pushSubscribers: db.pushSubscriptions.length
  });
});

app.post('/api/notes', (req, res) => {
  const { id = 'scratchpad', title, content } = req.body;
  const db = loadDb();
  const idx = db.notes.findIndex((n) => n.id === id);
  const now = new Date().toISOString();

  if (idx >= 0) {
    db.notes[idx] = {
      ...db.notes[idx],
      title: title ?? db.notes[idx].title,
      content: content ?? db.notes[idx].content,
      updatedAt: now
    };
  } else {
    db.notes.push({
      id,
      date: getTodayStr(),
      title: title || 'Note',
      content: content || '',
      updatedAt: now
    });
  }

  saveDb(db);
  res.json({ ok: true, note: db.notes.find((n) => n.id === id) });
});

app.post('/api/tasks', (req, res) => {
  const { title } = req.body;
  if (!title || !title.trim()) {
    return res.status(400).json({ error: 'Task title is required.' });
  }

  const db = loadDb();
  const today = getTodayStr();
  const now = new Date().toISOString();
  const task = {
    id: `t-${Date.now()}`,
    date: today,
    title: title.trim(),
    status: 'pending',
    createdAt: now,
    updatedAt: now
  };

  db.tasks.push(task);
  const score = recalculateScoreForDate(db, today);
  saveDb(db);
  res.json({ ok: true, task, todayScore: score });
});

app.patch('/api/tasks/:id', (req, res) => {
  const { id } = req.params;
  const { status, title } = req.body;
  const db = loadDb();
  const task = db.tasks.find((t) => t.id === id);

  if (!task) {
    return res.status(404).json({ error: 'Task not found.' });
  }

  if (status && ['pending', 'done', 'skipped'].includes(status)) {
    task.status = status;
  }
  if (typeof title === 'string' && title.trim()) {
    task.title = title.trim();
  }
  task.updatedAt = new Date().toISOString();

  const score = recalculateScoreForDate(db, task.date);
  saveDb(db);
  res.json({ ok: true, task, todayScore: score });
});

app.delete('/api/tasks/:id', (req, res) => {
  const { id } = req.params;
  const db = loadDb();
  const task = db.tasks.find((t) => t.id === id);
  if (!task) {
    return res.status(404).json({ error: 'Task not found.' });
  }

  db.tasks = db.tasks.filter((t) => t.id !== id);
  const score = recalculateScoreForDate(db, task.date);
  saveDb(db);
  res.json({ ok: true, todayScore: score });
});

app.get('/api/push/public-key', (_req, res) => {
  const db = loadDb();
  const publicKey = initWebPush(db);
  res.json({ publicKey });
});

app.post('/api/push/subscribe', (req, res) => {
  const subscription = req.body;
  if (!subscription || !subscription.endpoint) {
    return res.status(400).json({ error: 'Invalid push subscription.' });
  }

  const db = loadDb();
  const exists = db.pushSubscriptions.some((s) => s.endpoint === subscription.endpoint);
  if (!exists) {
    db.pushSubscriptions.push(subscription);
  }
  db.settings.pushEnabled = true;
  saveDb(db);

  res.json({ ok: true, subscribers: db.pushSubscriptions.length });
});

app.post('/api/push/unsubscribe', (req, res) => {
  const { endpoint } = req.body;
  const db = loadDb();
  if (endpoint) {
    db.pushSubscriptions = db.pushSubscriptions.filter((s) => s.endpoint !== endpoint);
  }
  db.settings.pushEnabled = db.pushSubscriptions.length > 0;
  saveDb(db);
  res.json({ ok: true, subscribers: db.pushSubscriptions.length });
});

app.post('/api/push/test', async (_req, res) => {
  const result = await sendPushToAll({
    title: 'Self-Dev Tracker',
    body: 'Notifications are active! Keep building your daily momentum.',
    url: '/'
  });
  res.json(result);
});

app.post('/api/settings', (req, res) => {
  const { emailTo } = req.body;
  const db = loadDb();
  if (typeof emailTo === 'string') {
    db.settings.emailTo = emailTo.trim();
  }
  saveDb(db);
  res.json({ ok: true, settings: db.settings });
});

app.post('/api/email/test', async (req, res) => {
  const db = loadDb();
  const today = getTodayStr();
  const scoreObj = db.dailyScores[today] || { score: 50, delta: 0, completed: 0, skipped: 0, total: 0 };
  const result = await sendEmailNotification({
    to: req.body?.to,
    subject: `Self-Dev Tracker Test (${today})`,
    text: `Your email notifications are working!\n\nCurrent Momentum Score: ${scoreObj.score} (${scoreObj.delta >= 0 ? '+' : ''}${scoreObj.delta})\nTasks: ${scoreObj.completed}/${scoreObj.total} completed, ${scoreObj.skipped} skipped.`
  });
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/ai/coach', async (req, res) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(400).json({
      error: 'GEMINI_API_KEY is not set in .env. Add it to enable the AI Coach.'
    });
  }

  const { message = '' } = req.body;
  if (!message.trim()) {
    return res.status(400).json({ error: 'Message is required.' });
  }

  const db = loadDb();
  const today = getTodayStr();
  const todayTasks = db.tasks.filter((t) => t.date === today);
  const scratchpad = db.notes.find((n) => n.id === 'scratchpad')?.content || '';
  const scoreObj = db.dailyScores[today] || { score: 0, delta: 0, completed: 0, skipped: 0, total: 0 };

  const systemContext = [
    'You are a concise, encouraging self-development coach.',
    `Today is ${today}.`,
    `Momentum score: ${scoreObj.score} (today's delta: ${scoreObj.delta >= 0 ? '+' : ''}${scoreObj.delta}).`,
    `Today's tasks: ${todayTasks.map((t) => `[${t.status}] ${t.title}`).join('; ') || 'None yet'}.`,
    `User notepad: ${scratchpad.slice(0, 600)}`
  ].join('\n');

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: `${systemContext}\n\nUser: ${message.trim()}` }]
            }
          ]
        })
      }
    );

    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({
        error: data?.error?.message || 'Gemini API request failed.'
      });
    }

    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || 'No response generated.';
    res.json({ reply });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to reach Gemini API.' });
  }
});

const initialDb = loadDb();
initWebPush(initialDb);
startCronJobs();

app.listen(PORT, () => {
  console.log(`Self-Dev Tracker PWA running at http://localhost:${PORT}`);
});

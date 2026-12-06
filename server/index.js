import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadDb,
  saveDb,
  getTodayStr,
  recalculateScoreForDate,
  checkUnlockedRewards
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

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '1mb' }));

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many AI requests, please wait a minute.' }
});
app.use('/api/ai/', aiLimiter);
app.use('/api/nutrition/log', aiLimiter);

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
    rewards: db.rewards || [],
    meals: db.meals || [],
    workouts: db.workouts || [],
    profile: db.profile || { name: '', goal: '', bio: '' },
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
  const newlyUnlocked = checkUnlockedRewards(db, score.score);
  saveDb(db);

  for (const r of newlyUnlocked) {
    sendPushToAll({
      title: 'Reward Unlocked!',
      body: `Congratulations! You hit ${r.targetScore} momentum—you can buy "${r.title}"!`,
      url: '/'
    }).catch(() => {});
  }

  res.json({ ok: true, task, todayScore: score, newlyUnlocked });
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

app.post('/api/rewards', (req, res) => {
  const { title, targetScore } = req.body;
  const target = Number(targetScore);
  if (!title || !title.trim() || !Number.isFinite(target) || target < 1) {
    return res.status(400).json({ error: 'Reward title and a positive target momentum are required.' });
  }

  const db = loadDb();
  const today = getTodayStr();
  const currentScore = db.dailyScores[today]?.score ?? 0;
  const reward = {
    id: `r-${Date.now()}`,
    title: title.trim(),
    targetScore: target,
    unlocked: currentScore >= target,
    claimed: false
  };
  db.rewards.push(reward);
  saveDb(db);
  res.json({ ok: true, reward });
});

app.patch('/api/rewards/:id', (req, res) => {
  const { id } = req.params;
  const db = loadDb();
  const reward = db.rewards.find((r) => r.id === id);
  if (!reward) return res.status(404).json({ error: 'Reward not found.' });
  if (typeof req.body.claimed === 'boolean') reward.claimed = req.body.claimed;
  saveDb(db);
  res.json({ ok: true, reward });
});

app.delete('/api/rewards/:id', (req, res) => {
  const { id } = req.params;
  const db = loadDb();
  db.rewards = db.rewards.filter((r) => r.id !== id);
  saveDb(db);
  res.json({ ok: true });
});

app.post('/api/profile', (req, res) => {
  const {
    name = '',
    goal = '',
    bio = '',
    workoutPlan = '',
    weeklySchedule = {},
    targetCalories = 2000,
    targetProtein = 120,
    targetCarbs = 250,
    targetFat = 65,
    targetFiber = 30
  } = req.body;
  const db = loadDb();
  db.profile = {
    name: String(name).trim(),
    goal: String(goal).trim(),
    bio: String(bio).trim(),
    workoutPlan: String(workoutPlan).trim(),
    weeklySchedule: weeklySchedule && typeof weeklySchedule === 'object' ? weeklySchedule : {},
    targetCalories: Math.max(1, Number(targetCalories) || 2000),
    targetProtein: Math.max(1, Number(targetProtein) || 120),
    targetCarbs: Math.max(1, Number(targetCarbs) || 250),
    targetFat: Math.max(1, Number(targetFat) || 65),
    targetFiber: Math.max(1, Number(targetFiber) || 30)
  };
  saveDb(db);
  res.json({ ok: true, profile: db.profile });
});

app.post('/api/nutrition/log', async (req, res) => {
  const { food = '' } = req.body;
  if (!food.trim()) return res.status(400).json({ error: 'Food description is required.' });
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(400).json({ error: 'GEMINI_API_KEY is not set in .env.' });

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            role: 'user',
            parts: [{
              text: `Estimate the nutrition for: "${food.trim()}". Reply ONLY with valid JSON: {"calories": number, "protein": number, "carbs": number, "fat": number, "fiber": number} (integers, macros in grams).`
            }]
          }]
        })
      }
    );
    const data = await response.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return res.status(500).json({ error: 'Could not parse nutrition estimate.' });

    const macros = JSON.parse(jsonMatch[0]);
    const db = loadDb();
    const meal = {
      id: `m-${Date.now()}`,
      date: getTodayStr(),
      food: food.trim(),
      calories: Math.round(Number(macros.calories) || 0),
      protein: Math.round(Number(macros.protein) || 0),
      carbs: Math.round(Number(macros.carbs) || 0),
      fat: Math.round(Number(macros.fat) || 0),
      fiber: Math.round(Number(macros.fiber) || 0),
      createdAt: new Date().toISOString()
    };
    db.meals.push(meal);
    saveDb(db);
    res.json({ ok: true, meal });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to estimate nutrition.' });
  }
});

app.delete('/api/nutrition/:id', (req, res) => {
  const db = loadDb();
  db.meals = (db.meals || []).filter((m) => m.id !== req.params.id);
  saveDb(db);
  res.json({ ok: true });
});

app.post('/api/activity/log', (req, res) => {
  const { exercise = '', weight = 0, reps = 0, sets = 1 } = req.body;
  if (!exercise.trim() || Number(reps) < 1) {
    return res.status(400).json({ error: 'Exercise name and reps are required.' });
  }
  const w = Math.max(0, Number(weight) || 0);
  const r = Math.max(1, Number(reps) || 1);
  const s = Math.max(1, Number(sets) || 1);
  const volume = (w > 0 ? w : 1) * r * s;

  const db = loadDb();
  const entry = {
    id: `w-${Date.now()}`,
    date: getTodayStr(),
    exercise: exercise.trim(),
    weight: w,
    reps: r,
    sets: s,
    volume,
    createdAt: new Date().toISOString()
  };
  db.workouts = db.workouts || [];
  db.workouts.push(entry);
  saveDb(db);
  res.json({ ok: true, entry });
});

app.delete('/api/activity/:id', (req, res) => {
  const db = loadDb();
  db.workouts = (db.workouts || []).filter((w) => w.id !== req.params.id);
  saveDb(db);
  res.json({ ok: true });
});

app.post('/api/activity/sync-hevy', async (_req, res) => {
  const apiKey = process.env.HEVY_API_KEY;
  if (!apiKey) {
    return res.status(400).json({ error: 'HEVY_API_KEY is not set in .env.' });
  }
  try {
    const response = await fetch('https://api.hevyapp.com/v1/workouts?page=1&pageSize=5', {
      headers: { 'api-key': apiKey }
    });
    const data = await response.json();
    if (!response.ok) return res.status(response.status).json({ error: data?.error || 'Hevy API error.' });

    const db = loadDb();
    db.workouts = db.workouts || [];
    let added = 0;
    for (const w of data.workouts || []) {
      const date = (w.start_time || '').slice(0, 10) || getTodayStr();
      for (const ex of w.exercises || []) {
        for (const s of ex.sets || []) {
          const id = `hevy-${w.id}-${ex.index}-${s.index}`;
          if (!db.workouts.some((x) => x.id === id)) {
            const weight = Number(s.weight_kg) || 0;
            const reps = Number(s.reps) || 1;
            db.workouts.push({
              id,
              date,
              exercise: ex.title || 'Exercise',
              weight,
              reps,
              sets: 1,
              volume: (weight > 0 ? weight : 1) * reps,
              createdAt: w.start_time || new Date().toISOString()
            });
            added++;
          }
        }
      }
    }
    saveDb(db);
    res.json({ ok: true, added });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to sync Hevy workouts.' });
  }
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
    db.profile?.name ? `User name: ${db.profile.name}.` : '',
    db.profile?.goal ? `User main goal: ${db.profile.goal}.` : '',
    db.profile?.bio ? `About user: ${db.profile.bio}.` : '',
    `Today is ${today}.`,
    `Momentum score: ${scoreObj.score} (today's delta: ${scoreObj.delta >= 0 ? '+' : ''}${scoreObj.delta}).`,
    `Today's tasks: ${todayTasks.map((t) => `[${t.status}] ${t.title}`).join('; ') || 'None yet'}.`,
    `User notepad: ${scratchpad.slice(0, 600)}`,
    'If the user asks you to add, complete, or skip a task, or add a reward, include one or more action tags at the end of your reply:',
    '- [ACTION:ADD_TASK|task title]',
    '- [ACTION:DONE_TASK|matching task title]',
    '- [ACTION:SKIP_TASK|matching task title]',
    '- [ACTION:ADD_REWARD|reward title|targetScore]'
  ].join('\n');

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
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

    let reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || 'No response generated.';
    const actionRegex = /\[ACTION:(ADD_TASK|DONE_TASK|SKIP_TASK|ADD_REWARD)\|([^\]]+)\]/g;
    let actionsApplied = false;
    let match;

    while ((match = actionRegex.exec(reply)) !== null) {
      const [, type, payload] = match;
      const parts = payload.split('|').map((s) => s.trim());
      if (type === 'ADD_TASK' && parts[0]) {
        const now = new Date().toISOString();
        db.tasks.push({ id: `t-${Date.now()}-${Math.floor(Math.random() * 1000)}`, date: today, title: parts[0], status: 'pending', createdAt: now, updatedAt: now });
        actionsApplied = true;
      } else if ((type === 'DONE_TASK' || type === 'SKIP_TASK') && parts[0]) {
        const target = db.tasks.find((t) => t.date === today && t.title.toLowerCase().includes(parts[0].toLowerCase()));
        if (target) {
          target.status = type === 'DONE_TASK' ? 'done' : 'skipped';
          target.updatedAt = new Date().toISOString();
          actionsApplied = true;
        }
      } else if (type === 'ADD_REWARD' && parts[0] && Number(parts[1]) > 0) {
        db.rewards.push({ id: `r-${Date.now()}`, title: parts[0], targetScore: Number(parts[1]), unlocked: false, claimed: false });
        actionsApplied = true;
      }
    }

    if (actionsApplied) {
      const updatedScore = recalculateScoreForDate(db, today);
      checkUnlockedRewards(db, updatedScore.score);
      saveDb(db);
      reply = reply.replace(actionRegex, '').trim();
    }

    res.json({ reply, actionsApplied });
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

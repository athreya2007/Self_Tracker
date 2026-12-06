import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import webPush from 'web-push';
import { MongoClient } from 'mongodb';

let mongoCollection = null;
async function getMongoCollection() {
  if (mongoCollection) return mongoCollection;
  const uri = process.env.MONGODB_URI;
  if (!uri) return null;
  const client = new MongoClient(uri);
  await client.connect();
  mongoCollection = client.db('self_dev_tracker').collection('app_state');
  return mongoCollection;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');

export function getTodayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function createSeedData() {
  const scores = {};
  if (process.env.DEMO_MODE === 'true') {
    const today = new Date();
    const sampleDeltas = [0, 6, 8, -4, 7, 9];
    let running = 0;

    for (let i = 6; i >= 1; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const delta = sampleDeltas[6 - i] ?? 4;
      running = Math.max(0, running + delta);
      scores[key] = {
        score: running,
        delta,
        completed: delta >= 0 ? 3 : 1,
        skipped: delta < 0 ? 2 : 0,
        total: 4,
        isSample: true
      };
    }
  }

  return {
    vapidKeys: webPush.generateVAPIDKeys(),
    notes: [
      {
        id: 'scratchpad',
        date: getTodayStr(),
        title: 'Daily Reflection & Notepad',
        content: 'Write your daily intentions, lessons learned, or quick thoughts here. Auto-saves as you type.',
        updatedAt: new Date().toISOString()
      }
    ],
    tasks: [
      {
        id: 't-1',
        date: getTodayStr(),
        title: '20 min focused reading or skill practice',
        status: 'pending',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      {
        id: 't-2',
        date: getTodayStr(),
        title: 'Exercise / 20 min walk',
        status: 'pending',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      {
        id: 't-3',
        date: getTodayStr(),
        title: 'Evening review & plan tomorrow',
        status: 'pending',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    ],
    dailyScores: scores,
    rewards: [],
    meals: [],
    workouts: [],
    profile: {
      name: '',
      goal: '',
      bio: '',
      workoutPlan: '',
      weeklySchedule: {},
      targetCalories: 2000,
      targetProtein: 120,
      targetCarbs: 250,
      targetFat: 65,
      targetFiber: 30
    },
    pushSubscriptions: [],
    settings: {
      emailTo: process.env.EMAIL_TO || '',
      pushEnabled: false
    }
  };
}

export function loadDb() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_PATH)) {
    const seed = createSeedData();
    saveDb(seed);
    return seed;
  }
  const raw = fs.readFileSync(DB_PATH, 'utf-8');
  const db = JSON.parse(raw);
  if (!db.rewards) {
    db.rewards = [];
  }
  if (!db.meals) {
    db.meals = [];
  }
  if (!db.workouts) {
    db.workouts = [];
  }
  if (!db.profile) {
    db.profile = { name: '', goal: '', bio: '' };
  }
  if (!db.vapidKeys) {
    db.vapidKeys = webPush.generateVAPIDKeys();
    saveDb(db);
  }
  return db;
}

export function saveDb(db) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf-8');
  if (process.env.MONGODB_URI) {
    getMongoCollection()
      .then((col) => col?.updateOne({ _id: 'main' }, { $set: { data: db } }, { upsert: true }))
      .catch(() => {});
  }
}

export function recalculateScoreForDate(db, dateStr) {
  const dayTasks = db.tasks.filter((t) => t.date === dateStr);
  const completed = dayTasks.filter((t) => t.status === 'done').length;
  const skipped = dayTasks.filter((t) => t.status === 'skipped').length;
  const total = dayTasks.length;

  const priorDates = Object.keys(db.dailyScores)
    .filter((d) => d < dateStr)
    .sort();
  const baseScore = priorDates.length > 0
    ? db.dailyScores[priorDates[priorDates.length - 1]].score
    : 0;

  let delta = 0;
  if (total > 0) {
    const completionRatio = completed / total;
    const skipRatio = skipped / total;
    delta = Math.round((completionRatio - 0.5) * 20 - skipRatio * 8);
  }

  const score = Math.max(0, baseScore + delta);
  db.dailyScores[dateStr] = {
    score,
    delta,
    completed,
    skipped,
    total
  };

  return db.dailyScores[dateStr];
}

export function checkUnlockedRewards(db, currentScore) {
  const newlyUnlocked = [];
  for (const r of db.rewards || []) {
    if (!r.unlocked && currentScore >= r.targetScore) {
      r.unlocked = true;
      newlyUnlocked.push(r);
    }
  }
  return newlyUnlocked;
}

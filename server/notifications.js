import webPush from 'web-push';
import nodemailer from 'nodemailer';
import cron from 'node-cron';
import { loadDb, saveDb, getTodayStr } from './store.js';

export function initWebPush(db) {
  const publicKey = process.env.VAPID_PUBLIC_KEY || db.vapidKeys.publicKey;
  const privateKey = process.env.VAPID_PRIVATE_KEY || db.vapidKeys.privateKey;
  const subject = process.env.VAPID_SUBJECT || 'mailto:you@example.com';

  webPush.setVapidDetails(subject, publicKey, privateKey);
  return publicKey;
}

export async function sendPushToAll(payload) {
  const db = loadDb();
  initWebPush(db);

  if (!db.pushSubscriptions.length) {
    return { sent: 0, message: 'No active push subscriptions.' };
  }

  const body = JSON.stringify(payload);
  const validSubs = [];
  let sent = 0;

  for (const sub of db.pushSubscriptions) {
    try {
      await webPush.sendNotification(sub, body);
      validSubs.push(sub);
      sent++;
    } catch (err) {
      if (err.statusCode !== 404 && err.statusCode !== 410) {
        validSubs.push(sub);
      }
    }
  }

  if (validSubs.length !== db.pushSubscriptions.length) {
    db.pushSubscriptions = validSubs;
    saveDb(db);
  }

  return { sent, message: `Sent ${sent} push notification(s).` };
}

export function isEmailConfigured() {
  return Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);
}

export async function sendEmailNotification({ to, subject, text, html }) {
  if (!isEmailConfigured()) {
    return {
      ok: false,
      message: 'SMTP credentials not configured in .env (SMTP_USER / SMTP_PASS).'
    };
  }

  const db = loadDb();
  const recipient = to || db.settings.emailTo || process.env.EMAIL_TO;
  if (!recipient) {
    return { ok: false, message: 'No recipient email address configured.' };
  }

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }
  });

  await transporter.sendMail({
    from: process.env.EMAIL_FROM || process.env.SMTP_USER,
    to: recipient,
    subject,
    text,
    html
  });

  return { ok: true, message: `Email sent to ${recipient}` };
}

export function startCronJobs() {
  const morningCron = process.env.MORNING_CRON || '0 8 * * *';
  const eveningCron = process.env.EVENING_CRON || '0 21 * * *';

  cron.schedule(morningCron, async () => {
    const db = loadDb();
    const today = getTodayStr();
    const pending = db.tasks.filter((t) => t.date === today && t.status === 'pending');
    const msg = pending.length
      ? `You have ${pending.length} self-development task(s) planned today.`
      : 'Set your self-development goals for today!';

    await sendPushToAll({
      title: 'Morning Check-in',
      body: msg,
      url: '/'
    });

    await sendEmailNotification({
      subject: `Self-Dev Tracker: Morning Check-in (${today})`,
      text: `${msg}\n\nOpen your tracker to review your notepad and tasks.`
    });
  });

  cron.schedule(eveningCron, async () => {
    const db = loadDb();
    const today = getTodayStr();
    const scoreObj = db.dailyScores[today] || { score: 50, delta: 0, completed: 0, skipped: 0, total: 0 };
    const sign = scoreObj.delta >= 0 ? '+' : '';
    const summary = `Today: ${scoreObj.completed}/${scoreObj.total} done, ${scoreObj.skipped} skipped. Momentum: ${scoreObj.score} (${sign}${scoreObj.delta}).`;

    await sendPushToAll({
      title: 'Evening Momentum Summary',
      body: summary,
      url: '/'
    });

    await sendEmailNotification({
      subject: `Self-Dev Tracker: Daily Summary (${today})`,
      text: `${summary}\n\nKeep the streak alive tomorrow!`
    });
  });
}

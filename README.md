# Self-Dev Tracker (PWA)

A personal self-development notepad, daily task momentum tracker, and Progressive Web App with **Web Push**, **Email**, and **Gemini AI Coach** (text + live voice).

## Features
- **Professional Light Theme:** Clean white background with green (progress/done) and red (skipped/negative delta) accents.
- **Zero-Start Daily Momentum Graph:** Starts at `0` for new users (set `DEMO_MODE=true` in `.env` for sample history), climbing when you complete tasks and dipping when you skip them.
- **Auto-Saving Notepad:** Quick reflection and notes area.
- **AI Coach (Gemini):** Conversational coaching panel (`/api/ai/coach`) with **Speak Live** browser voice input and spoken replies.
- **Web Push & Email Notifications:** Toggle push notifications in the browser via Service Worker + VAPID, and configure SMTP in `.env` for scheduled morning/evening emails via `node-cron`.

## Quick Start
```bash
npm install
cp .env.example .env   # Add GEMINI_API_KEY and optional SMTP credentials
npm start
```
Open `http://localhost:3000` in your browser.

## Notes
- If `models/gemini-2.5-flash` returns a deprecation message for your API key, update the model name in `server/index.js` (`/api/ai/coach`) to `gemini-3.5-flash-lite`.

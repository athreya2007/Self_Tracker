# Self-Dev Tracker (PWA)

A personal self-development notepad, daily task momentum tracker, and Progressive Web App with **Web Push** and **Email** notifications.

## Features
- **Daily Momentum Graph:** Automatically climbs when you complete tasks and drops when you skip them.
- **Auto-Saving Notepad:** Quick reflection and notes area.
- **Web Push Notifications:** Toggle push notifications directly in your phone or desktop browser via Service Worker + VAPID.
- **Email Reminders & Recaps:** Scheduled morning and evening summaries via `node-cron` and `nodemailer`.

## Quick Start
```bash
npm install
cp .env.example .env   # Optional: add SMTP credentials for email
npm start
```
Open `http://localhost:3000` in your browser (or via HTTPS / tunnel on your phone to install as a PWA and receive push notifications).

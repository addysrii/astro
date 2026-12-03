# Astro Backend

Express + MongoDB backend for the Astro Dating prototype.

Quick start:

1. Copy `.env.example` to `.env` and set `MONGO_URI` and `JWT_SECRET`.
2. Install dependencies:

```bash
cd server
npm install
```

3. Run dev server:

```bash
npm run dev
```

API highlights:
- `POST /api/auth/register` — register user
- `POST /api/auth/login` — login to receive JWT
- `GET /api/users/me` — get profile (requires `Authorization: Bearer <token>`)
- `PUT /api/users/me` — update profile
- `GET /api/matches` — list candidate matches (placeholder)
- `POST /api/messages` — send message

Email Studio campaigns can be scheduled, listed, rescheduled, and canceled through the authenticated `/api/admin/email-schedules` endpoints. The schedule input is interpreted as `Asia/Kolkata` local time and stored as a UTC date in MongoDB. The configured Email Studio Google Apps Script URL is saved with each campaign so scheduled dispatch uses the same endpoint as immediate sends. The backend worker polls persisted schedules, so it must be running for due campaigns to dispatch. `EMAIL_STUDIO_WEBHOOK_URL` optionally supplies the fallback delivery endpoint. The webhook remains responsible for actual email delivery and template rendering.


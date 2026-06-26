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


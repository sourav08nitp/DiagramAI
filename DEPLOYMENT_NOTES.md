# Deployment Notes — DiagramAI

> Written during the pre-launch planning session. Read this when you come back to deploy.

## TL;DR

- **You need a backend.** Not optional. (OpenAI key, auth, quotas, admin — all require server-side trust.)
- **Vercel is perfect for the frontend, wrong for this backend.**
- **Best free path:** Vercel (Next.js) + Fly.io **or** Render (FastAPI) + SQLite on the backend's disk.
- **Zero code refactor** for that setup — only one env var change (`NEXT_PUBLIC_API_URL`).

---

## 1. Why you need a backend (non-negotiable list)

1. **OpenAI API key security** — Cannot live in frontend code. A user opening DevTools → Network tab would steal it instantly. Must be held by a server the browser can't inspect.
2. **Password hashing + HttpOnly cookies** — bcrypt runs server-side. HttpOnly cookies can only be set by a server response header; JS cannot create them.
3. **Rate limits, quotas, token budget** — A client cannot enforce a limit on itself. 50/day per user and 2.5M/day system-wide need a trusted, shared data store.
4. **Admin dashboard** — Per-user token breakdown needs authoritative server-side aggregation.

---

## 2. Why Vercel is the wrong place to host the FastAPI backend

Ranked from deal-breaker to annoyance:

### Deal-breakers

- **No persistent filesystem.** Every serverless function invocation starts with a fresh container. Writing to `data/app.db`, `uploads/`, `crops/` = data disappears between requests. Our whole storage layer assumes a persistent disk.
- **10-second timeout (Hobby free tier).** OpenAI GPT-4o Vision calls regularly take 5–10 seconds. One slow response = 504. Pro tier bumps to 60s but costs $20/mo.
- **4.5 MB request body cap (Hobby).** Exam paper scans are often 3–8 MB. Uploads will start 413-ing.

### Painful

- FastAPI doesn't run natively — requires wrapping with Mangum or Vercel's `def handler(request, response)` signature. 1-2 hour refactor.
- **Cold starts** of 1–3 seconds for Python functions after ~5 min of idle.
- **50 MB max deployment size** (unzipped). Pillow + OpenAI SDK + google-genai + bcrypt + FastAPI is tight.

### Inconvenient

- No `uvicorn --reload` dev experience — replaced by `vercel dev` which is slower.
- No background jobs, no WebSockets, no SSE.
- Debugging through Vercel's log UI instead of a terminal.
- Multipart upload edge cases differ from real uvicorn.

**Verdict:** Making Vercel work for this backend = ~1–2 days of refactor + permanent operational fragility on free tier. Zero meaningful gain.

---

## 3. Three deployment options (pick one when ready)

### Option A — Frontend on Vercel, backend on Render free tier ⭐ easiest

```
Vercel (Next.js)  ──HTTPS──>  Render (FastAPI + SQLite on disk)
```

- **Code changes:** just replace hardcoded `http://localhost:8000` with an env var (`NEXT_PUBLIC_API_URL`) in the frontend.
- **Caveat:** Render free tier sleeps after 15 min of inactivity. First request after sleep takes ~30s to wake up. Fine for personal / small-team use.
- **Free forever** as long as traffic fits in 750 hours/month (≈always-on if it's your only service).

### Option B — Frontend on Vercel, backend on Fly.io free tier ⭐ no sleep

```
Vercel (Next.js)  ──HTTPS──>  Fly.io (FastAPI + SQLite on volume)
```

- **Code changes:** same env var swap as Option A.
- **Advantage over Render:** no 15-min sleep. Always-on.
- **Setup cost:** install `flyctl`, write one `fly.toml` config file, run `fly launch`. Maybe 30 minutes of setup first time.
- Free tier: 3 shared-cpu-1x VMs + 3 GB volumes.

**This is my top recommendation.** Closest thing to "deploy like localhost, for free, forever."

### Option C — Everything on Vercel (not recommended)

```
Vercel (Next.js + Python serverless)  ──SQL──>  Turso or Neon
```

- **Code changes:** ~1-2 days
  - Stateless refactor (remove `uploads/`, `crops/`, `data/app.db` on disk)
  - Migrate SQLite to Turso (minimal SQL change) or Neon (full Postgres rewrite)
  - Wrap FastAPI with Mangum
  - Work around 10s timeout (unsolvable for slow OpenAI calls on Hobby)
  - Work around 4.5 MB body cap
- **Only pick this** if you have a specific reason to keep everything on one dashboard.

---

## 4. Free database options (only relevant for Option C)

| Service | Type | Free tier | Notes |
|---|---|---|---|
| **Turso** | SQLite-as-a-service (libSQL) | 9 GB · 500 DBs · 1B reads/mo | ⭐ Keeps SQLite syntax, ~1 file of code changes |
| **Neon** | Serverless Postgres | 0.5 GB · 100 compute hrs/mo | ⭐ Battle-tested, native Vercel integration, requires full SQLite→Postgres rewrite |
| **Supabase** | Postgres + auth + file storage | 500 MB DB · 1 GB files | All-in-one; overkill here |
| **Vercel Postgres** | Postgres (powered by Neon) | 256 MB · 60 hrs compute/mo | Stingiest free tier of the bunch |
| **Upstash Redis** | Serverless Redis | 10k requests/day | Sessions only, not main data |

**If we ever go Option C:** Turso first, Neon as fallback. Turso lets us keep our SQLite code nearly verbatim.

---

## 5. What needs to change in the code for Option A / B

Checklist for when you come back to deploy:

### Backend (`backend/`)

- [ ] Add `PORT` env-var support so Render/Fly can bind on whatever port they want:
      ```python
      port = int(os.environ.get("PORT", 8000))
      uvicorn.run("main:app", host="0.0.0.0", port=port)
      ```
- [ ] Update `CORSMiddleware` allow_origins to include the Vercel production URL, e.g. `https://diagramai.vercel.app`. Keep `http://localhost:3000` for dev.
- [ ] Set `COOKIE_SECURE=true` in the production env (Render/Fly dashboard → env vars).
- [ ] Add a `Procfile` or `start` command for Render: `python main.py` or `uvicorn main:app --host 0.0.0.0 --port $PORT`.
- [ ] For Fly: run `fly launch`, accept the Python detection, add a persistent volume for `backend/data/` + `backend/uploads/` + `backend/crops/`.
- [ ] Verify `backend/.env` is in `.gitignore` (it already is). API keys + `APP_PASSWORD` + `ADMIN_PASSWORD` go into the hosting dashboard's secrets UI, not the repo.
- [ ] Lock down `/api/admin/*` in production — rotate `ADMIN_PASSWORD` before deploying.
- [ ] Run the orphan-data cleanup: the old single-password `data/sessions.json` + any pre-multi-user `data/*.json` annotation files can be deleted before first deploy.

### Frontend (`frontend/`)

- [ ] Replace every hardcoded `http://localhost:8000` with `process.env.NEXT_PUBLIC_API_URL`. Files that contain hardcoded URLs right now:
  - `app/page.tsx`
  - `app/components/ImageUpload.tsx`
  - `app/components/Gallery.tsx`
  - `app/components/CropsPanel.tsx`
  - `app/components/LoginScreen.tsx`
  - `app/admin/page.tsx`
- [ ] Add `NEXT_PUBLIC_API_URL=https://your-backend.fly.dev` (or whatever) to Vercel's env vars UI.
- [ ] Locally: create `frontend/.env.local` with `NEXT_PUBLIC_API_URL=http://localhost:8000` so dev still works.
- [ ] Add `frontend/.env.local` to `.gitignore` (likely already covered).
- [ ] Configure `next.config.ts` image optimization if we start serving uploaded images through Next's `<Image>` component (currently we use plain `<img>`, so no action needed).

### Infra / ops

- [ ] Pick a custom domain or use the free `.vercel.app` / `.fly.dev` / `.onrender.com` subdomains.
- [ ] Set up Sentry (free tier) for both frontend and backend error tracking — mentioned in the pre-launch list, still pending.
- [ ] Add a `/healthz` endpoint to the backend that Render/Fly can ping.
- [ ] Decide on the per-user 50/day limit: is it final, or do you want to raise/lower it before opening to real users? Same question for `DAILY_TOKEN_BUDGET=2500000`.

---

## 6. Pre-launch items still open (from earlier discussion)

These are NOT about deployment but should be done before going public:

- [ ] CORS: restrict to production domain (currently hard-coded to localhost:3000)
- [ ] File size cap on `/api/detect` or `/api/upload` — reject > 10 MB bodies before reading
- [ ] Input validation on bbox coordinates (Pydantic `Field(ge=0, le=20000)`)
- [ ] `/api/delete-all` confirmation token (require `?confirm=yes` to prevent accidents)
- [ ] Sentry error monitoring on frontend and backend
- [ ] Favicon + OG image + `<title>` tags per page
- [ ] Privacy blurb on upload screen about data retention
- [ ] Loading skeletons instead of spinner-only states
- [ ] Mobile responsive check or "desktop only" banner
- [ ] Manual E2E test checklist: upload single, upload multi-page, edit bbox, recrop, download ZIP, delete, clear all

---

## 7. When you come back — start here

1. Read section 3 and pick Option **A** (Render, easiest) or **B** (Fly.io, no sleep).
2. Do the checklist in section 5.
3. Tell Claude "let's deploy, going with Option ___" and it can walk you through the actual steps (Render signup, Fly `fly launch`, env vars, etc.).
4. Then do the section 6 pre-launch polish before sharing the URL with anyone.

# Deploying Nautilus for free

This guide runs Nautilus on two free services:

| Part | Host | Free tier |
|---|---|---|
| Frontend (Vite build) | Cloudflare Pages | Unlimited requests and bandwidth, 500 builds per month |
| Backend (FastAPI) | Render web service | 512 MB RAM, 0.1 CPU, 750 instance hours per month |

The frontend is static files on a CDN, so it never sleeps. The backend is a
free Render web service that sleeps after 15 minutes of inactivity; a free
uptime monitor pings `/health` to keep it awake.

```
Browser
  │
  ├── https://<project>.pages.dev        Cloudflare Pages (static dist/)
  │
  └── https://<service>.onrender.com     Render (FastAPI + SQLite)
              ▲
              │  GET /health every 5-10 min
        UptimeRobot or cron-job.org
```

## Before you start

- A GitHub repo containing this project. The commands below assume the
  production branch is `main`.
- An [OpenRouter](https://openrouter.ai/keys) API key.
- A Cloudflare account (free).
- A Render account (free). Render may ask for a payment method to verify the
  account; free services are still not charged.

The backend is deployed with `backend/requirements-lite.txt`. It skips
PyTorch, PostgreSQL and pgvector, and uses the built-in hashing embedder, so it
fits in 512 MB and starts in seconds. If you want MiniLM embeddings later, use
a host with more memory and `backend/requirements.txt`.

## 1. Deploy the backend on Render

### Option A: Blueprint (uses `render.yaml`)

1. Push this repo to GitHub.
2. In the Render Dashboard choose **New → Blueprint**.
3. Connect the repo and select the branch. Render reads `render.yaml` and
   creates the `nautilus-api` web service.
4. When prompted, set:
   - `OPENROUTER_API_KEY`: your key.
   - `CORS_ORIGINS`: leave blank for now, or enter the Pages URL if you already
     have it. You can edit it after the frontend is live.
5. Deploy and wait for the first build.

### Option B: Manual web service

Create **New → Web Service**, connect the repo, and use:

| Setting | Value |
|---|---|
| Language | Python 3 |
| Branch | `main` |
| Root Directory | leave empty |
| Build Command | `pip install -r backend/requirements-lite.txt` |
| Start Command | `cd backend && python migrate.py && uvicorn main:app --host 0.0.0.0 --port $PORT` |
| Instance Type | Free |
| Health Check Path | `/health` |

Environment variables:

| Key | Value |
|---|---|
| `OPENROUTER_API_KEY` | your key |
| `CORS_ORIGINS` | `https://<project>.pages.dev` (add later once Pages is live) |
| `PYTHON_VERSION` | `3.12.7` |

Render sets `$PORT` automatically. Do not hardcode a port.

### Confirm it works

```bash
curl https://<service>.onrender.com/health
```

The response reports storage and whether the model key is configured. The
interactive API docs are at `https://<service>.onrender.com/docs`.

The first request after a sleep can take up to a minute. That is expected on
the free tier.

## 2. Deploy the frontend on Cloudflare Pages

1. In the Cloudflare Dashboard open **Workers & Pages → Create → Pages →
   Connect to Git**.
2. Select the repo.
3. Use these build settings:

| Setting | Value |
|---|---|
| Production branch | `main` |
| Framework preset | None |
| Build command | `bun run build` |
| Build output directory | `dist` |
| Root directory | leave empty |

4. Add build environment variables:

| Key | Value |
|---|---|
| `VITE_API_URL` | `https://<service>.onrender.com` |
| `NODE_VERSION` | `22` |

`VITE_API_URL` is baked into the bundle at build time, so it must be present
before the build runs. If the Render URL changes, edit the variable and
redeploy.

The Vite config writes the build to `dist/` at the repository root, which is
why the output directory is `dist` and not `frontend/dist`.

Cloudflare detects `bun.lock` and runs `bun install --frozen-lockfile` before
the build command. Do not add `npm install` to the build command: npm can
crash under Node 24 inside the Bun workspace with
`Cannot read properties of null (reading 'matches')`. `bun run build` uses the
dependencies Cloudflare already installed.

5. Deploy. The app is served at `https://<project>.pages.dev`.

Cloudflare Pages falls back to `index.html` for unknown paths when no
`404.html` exists, so client-side routes such as `/board/123` work without
extra configuration.

### Using Workers Builds instead of Pages

If the dashboard gives you a Worker with a **Deploy command** instead of a
Pages project, keep it and use these values:

| Setting | Value |
|---|---|
| Build command | `bun run build` |
| Deploy command | `npx wrangler deploy` |
| Root directory | `/` |

The repo includes `wrangler.jsonc`, which tells wrangler to upload `dist/` as
static assets and to serve `index.html` for client-side routes:

```jsonc
{
  "name": "nautilus",
  "compatibility_date": "2026-01-01",
  "assets": {
    "directory": "./dist",
    "not_found_handling": "single-page-application"
  }
}
```

Set the same `VITE_API_URL` and `NODE_VERSION` build variables as above.
Wrangler 4 requires Node 22.12 or newer, so use `NODE_VERSION=22`, not `20`.
The
Worker is then served at `https://<worker>.<subdomain>.workers.dev`. Add that
origin to `CORS_ORIGINS` on Render instead of the Pages origin.

Without `wrangler.jsonc`, `npx wrangler deploy` has no entry point or assets
directory and fails with `Missing entry-point to Worker script or to assets
directory`.

## 3. Wire the two together

1. Copy the exact Pages origin, for example
   `https://nautilus.pages.dev`.
2. In Render open the backend service → **Environment**, and set:

   ```
   CORS_ORIGINS=https://nautilus.pages.dev
   ```

   Add a custom domain too if you use one, separated by commas:

   ```
   CORS_ORIGINS=https://nautilus.pages.dev,https://nautilus.example.com
   ```

3. Save. Render redeploys the service automatically.

If the browser console shows a CORS error, the origin in `CORS_ORIGINS` does
not match the address bar exactly. Scheme, host and port must all match.

## 4. Keep the backend awake

A static frontend never sleeps, so only the backend needs a ping.

Create a free monitor that requests:

```
https://<service>.onrender.com/health
```

every 5 to 10 minutes.

- **UptimeRobot** free: 5-minute interval, plus downtime alerts.
- **cron-job.org** free: 1-minute minimum interval.

Do not use Render cron jobs for this. Render bills cron jobs per minute; an
external monitor is free.

The math: a 30-day month is about 720 hours and a 31-day month about 744, so
one always-awake free service stays under the 750 included instance hours. Do
not add a second free Render web service, or the two will exceed the quota.

If the monitor is paused, the service sleeps and the next request pays the
cold-start cost. Nothing breaks.

## 5. Persistence

Render free services have an ephemeral disk. SQLite at
`backend/data/nautilus.db` is recreated whenever the service restarts, spins
down, or redeploys. In practice:

- Boards mirrored in the browser's `localStorage` still open, and are written
  back to the database when the visitor opens them.
- Server-side ratings, calibration weights and cached links reset.

For durable server data, use a free PostgreSQL database such as
[Neon](https://neon.tech) (about 0.5 GB, no 30-day expiry) and install the
Postgres extras:

```bash
pip install "psycopg[binary,pool]"
```

Then set `DATABASE_URL` on Render. The full stack also expects the `vector`
extension for pgvector embeddings; without it, keep the hashing embedder or
run `backend/migrations/` against a Postgres instance that has pgvector.

Avoid Render's free Postgres for long-lived data: free databases expire after
30 days.

## 6. Updating the deployment

Both hosts deploy on push:

- Backend: Render rebuilds on every push to the connected branch.
- Frontend: Cloudflare Pages rebuilds on every push, or on a manual redeploy.

If you change only backend code, the frontend does not need a rebuild. If you
change `VITE_API_URL` or any `VITE_*` variable, rebuild the frontend.

## 7. Costs and limits

| Resource | Free limit | Effect |
|---|---|---|
| Render RAM / CPU | 512 MB / 0.1 CPU | Light boards are fine; very large boards are slow |
| Render instance hours | 750 per month | One always-on service fits |
| Render disk | Ephemeral | SQLite resets on restart or redeploy |
| Render outbound | 5 GB per month included | Heavy image or model traffic can suspend the service |
| Render response time | Up to 100 minutes | Long AI calls are not cut off by the host |
| Cloudflare Pages builds | 500 per month | Plenty for normal use |
| Cloudflare Pages files | 20,000 files, 25 MiB each | Far above this build |
| Cloudflare bandwidth | Unlimited | No egress bill |

This is a good free setup for a personal or demo deployment. For guaranteed
uptime and durable server data, move the backend to a paid instance or a
small always-free VM, and point `VITE_API_URL` at it.

## 8. Single-container alternative

The root `Dockerfile` builds the frontend and backend into one image and
serves both from FastAPI on `$PORT` (default `8000`). Use it when you want one
origin and no CORS:

```bash
docker build -t nautilus .
docker run --rm -p 8000:8000 -e OPENROUTER_API_KEY=sk-or-... -v nautilus-data:/data nautilus
# open http://localhost:8000
```

This image is heavier than the lite Render service because it installs the
frontend build tooling at build time, but the runtime still uses
`requirements-lite.txt`. It is a good fit for a small VM or a container host
that gives more than 512 MB.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Failed to fetch` in the browser | Wrong `VITE_API_URL`, or CORS blocked | Check the build variable, then `CORS_ORIGINS` |
| CORS error names a different origin | Origin mismatch | Use the exact scheme, host and port |
| First request takes ~1 minute | Free service was asleep | Keep the monitor running |
| `/health` returns 502 | Build or start command failed | Check the Render logs |
| Frontend shows old API URL | `VITE_API_URL` is baked in | Redeploy Pages after changing it |
| Boards vanish after a while | Ephemeral SQLite | Use Neon/Postgres, or rely on localStorage |
| Render build runs out of memory | Full `requirements.txt` installed | Use `requirements-lite.txt` |

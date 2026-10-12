# Single image: build the Vite app, then serve it from FastAPI on one port.
# The default port is 8000; a host that sets $PORT overrides it.

FROM oven/bun:1 AS web
WORKDIR /app
COPY package.json bun.lock ./
COPY frontend/package.json ./frontend/package.json
RUN bun install --frozen-lockfile
COPY frontend ./frontend
# Vite writes the deployment build to the repository-root dist/.
RUN bun --cwd=frontend run build

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=8000 \
    DATABASE_URL=sqlite:////data/nautilus.db

WORKDIR /app

# Run as a normal user and keep the SQLite file in /data, which a host can
# mount as a persistent volume.
RUN useradd --create-home --uid 1000 app \
    && mkdir -p /data \
    && chown -R app:app /data

# requirements-lite keeps the image small (no PyTorch/Postgres): SQLite plus the
# built-in hashing embedder. Swap to requirements.txt for MiniLM + pgvector.
COPY backend/requirements-lite.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY backend ./backend
COPY --from=web /app/dist ./backend/static
RUN chown -R app:app /app

USER app
EXPOSE 8000
VOLUME ["/data"]

CMD ["sh", "-c", "cd backend && python migrate.py && uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}"]

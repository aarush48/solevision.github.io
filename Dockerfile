
# SoleVision AI - one-image deployment (works on Render, Railway, Fly.io, any Docker host).
# It installs Node, the web app, and the real 3D engine (PyTorch CPU + TripoSR) at build time.
FROM python:3.12-slim-bookworm

ENV DEBIAN_FRONTEND=noninteractive \
    NODE_ENV=production \
    PORT=3000 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential curl git ca-certificates xz-utils libgomp1 libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

# Node.js 20
RUN curl -fsSL https://nodesource.com | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://nodesource.com | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Node dependencies first (better layer cache)
COPY package.json package-lock.json ./
RUN npm ci

# Engine dependencies (PyTorch 2.5.1 CPU + TripoSR). Weights (~1.7 GB) download on first TripoSR job.
COPY engine ./engine
RUN npm run engine:setup

# Web app + server
COPY . .
RUN npm run build

# Persistent data (SQLite DB, uploads, models): mount a volume or disk at /app/data
VOLUME ["/app/data"]
EXPOSE 3000

CMD ["node", "server/src/index.js"]

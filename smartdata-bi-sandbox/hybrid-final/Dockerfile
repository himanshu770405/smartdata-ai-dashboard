FROM node:22-bookworm-slim AS frontend
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.ts ./
COPY src/ ./src/
ENV VITE_HYBRID_PREVIEW=1 VITE_API_BASE_URL=""
RUN npm run build
COPY smartdata-bi-sandbox/hybrid-final/fixture.json ./dist/demo-fixture.json
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./backend/
RUN npm ci --prefix backend --omit=dev
COPY backend/*.js ./backend/
COPY backend/billing/ ./backend/billing/
COPY smartdata-bi-sandbox/relational_engine*.py ./smartdata-bi-sandbox/
COPY smartdata-bi-sandbox/hybrid-final/ ./smartdata-bi-sandbox/hybrid-final/
COPY --from=frontend /app/dist /app/frontend
ENV NODE_ENV=production HOST=0.0.0.0 PORT=10000 PYTHON_BIN=python3 SMARTDATA_HYBRID_PREVIEW=1 SMARTDATA_HYBRID_VERIFY=1 SMARTDATA_FRONTEND_DIR=/app/frontend FRONTEND_ORIGIN=https://smartdata-ai-hybrid-preview.onrender.com
USER node
EXPOSE 10000
CMD ["node","backend/server.js"]

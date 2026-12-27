FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./backend/
RUN npm ci --prefix backend --omit=dev
COPY backend/*.js ./backend/
COPY smartdata-bi-sandbox/relational_engine*.py ./smartdata-bi-sandbox/
COPY smartdata-bi-sandbox/hybrid-final/ ./smartdata-bi-sandbox/hybrid-final/
ENV NODE_ENV=production HOST=0.0.0.0 PORT=10000 PYTHON_BIN=python3
USER node
EXPOSE 10000
CMD ["node","smartdata-bi-sandbox/hybrid-final/server.mjs"]

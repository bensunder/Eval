FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY backend/package.json backend/package-lock.json backend/
COPY frontend/package.json frontend/package-lock.json frontend/
RUN cd backend && npm ci && cd ../frontend && npm ci
COPY backend backend
COPY frontend frontend
RUN cd backend && npm run build && cd ../frontend && npm run build && cd ../backend && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/ms-playwright DATA_DIR=/data PORT=8095
WORKDIR /app/backend
COPY --from=build /app/backend/package.json ./
COPY --from=build /app/backend/node_modules ./node_modules
RUN node node_modules/playwright/cli.js install --with-deps --only-shell chromium && rm -rf /var/lib/apt/lists/* \
  && mkdir /data && chown node:node /data
COPY --from=build /app/backend/dist ./dist
COPY --from=build /app/backend/datasets ./datasets
COPY --from=build /app/frontend/dist /app/frontend/dist
USER node
EXPOSE 8095
HEALTHCHECK --interval=10s --timeout=4s --start-period=15s --retries=6 \
  CMD node -e "fetch('http://127.0.0.1:8095/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/main.js"]

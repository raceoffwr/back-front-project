FROM golang:1.27.3-bookworm AS toolchain
FROM node:24-bookworm-slim AS build
COPY --from=toolchain /usr/local/go /usr/local/go
COPY --from=toolchain /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
ENV PATH="/usr/local/go/bin:${PATH}"
WORKDIR /app
COPY frontend/package*.json ./frontend/
RUN cd frontend && npm ci --no-fund --no-audit
COPY backend/go.mod backend/go.sum ./backend/
RUN cd backend && go mod download
COPY backend/ ./backend/
COPY frontend/ ./frontend/
RUN cd frontend && npm run build:cloud

FROM node:24-bookworm-slim
WORKDIR /app
RUN mkdir data backups && chown node:node data backups
COPY --from=build --chown=node:node /app/frontend/dist ./frontend/dist
COPY --chown=node:node cloud/runtime ./cloud/runtime
COPY --chown=node:node cloud/app/*.mjs ./cloud/app/
COPY --chown=node:node cloud/drizzle ./cloud/drizzle
ENV HOST=0.0.0.0 PORT=8080 NODE_ENV=production
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","cloud/runtime/server.mjs"]

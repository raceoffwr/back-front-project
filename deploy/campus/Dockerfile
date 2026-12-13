FROM node:24-bookworm-slim
WORKDIR /app
RUN mkdir data backups && chown node:node data backups
COPY --chown=node:node frontend/dist ./frontend/dist
COPY --chown=node:node cloud ./cloud
ENV HOST=0.0.0.0 PORT=8080 NODE_ENV=production
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","cloud/runtime/server.mjs"]

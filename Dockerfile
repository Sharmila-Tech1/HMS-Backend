# CareSphere API image.
# Node 22+ is required: the `tedious` SQL Server driver (v20) declares engines.node >= 22.
FROM node:22-slim

ENV NODE_ENV=production
WORKDIR /app

# Install dependencies first so Docker caches this layer until package files change.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY scripts ./scripts

# Patient document uploads are written here (mounted as a volume by docker-compose).
RUN mkdir -p /app/uploads && chown -R node:node /app
USER node

EXPOSE 5000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]

FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY accounts.js completion-stream.js deployment.js kv-store.js plans.js precision.js reflection.js router.js server.js speech.js voice-router.js ./
COPY reflection/ ./reflection/
COPY netlify/lib/api.js ./netlify/lib/api.js
COPY public/ ./public/
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 ASTRA_DB=/data/astra.sqlite
USER node
EXPOSE 3000
VOLUME ["/data"]
CMD ["node", "server.js"]

FROM node:24-bookworm-slim

LABEL org.opencontainers.image.source="https://github.com/hanshalili/hemi-bitcoin"

WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4173 \
    HEMI_DATA_DIR=/data/hemi \
    HEMI_LLM=0

RUN install -d -m 0700 -o node -g node /data /data/hemi

COPY package.json server.mjs ./
COPY lib/ ./lib/
COPY public/ ./public/

USER node
EXPOSE 4173
CMD ["node", "server.mjs"]

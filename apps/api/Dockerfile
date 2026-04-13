FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build:api && npm run build:mqtt

FROM node:22-alpine AS runtime

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist/api ./dist/api
COPY --from=builder /app/dist/mqtt ./dist/mqtt
COPY --from=builder /app/deye.config.json ./deye.config.json

EXPOSE 4010

CMD ["node", "dist/api/server.js"]

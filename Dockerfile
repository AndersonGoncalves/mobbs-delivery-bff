# specs/0328 — imagem oficial do Node pelo espelho do Google (mirror.gcr.io), sem o limite de pull anônimo do Docker Hub.
FROM mirror.gcr.io/library/node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM mirror.gcr.io/library/node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
RUN chown -R node:node /app
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]

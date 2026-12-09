# Stage 1: Build frontend assets
FROM node:22-slim AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --legacy-peer-deps

COPY . .
RUN npm run build

# Stage 2: Production runtime for Cloud Run
FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

COPY package.json package-lock.json* ./
RUN npm ci --legacy-peer-deps

COPY --from=builder /app/dist ./dist
COPY server.ts tsconfig.json ./
COPY server ./server

EXPOSE 8080

CMD ["npx", "tsx", "server.ts"]

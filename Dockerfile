FROM node:24-alpine AS build
WORKDIR /app
RUN npm install --global pnpm@10.30.3
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
ARG VITE_INVITATION_DETAILS
RUN pnpm build

FROM node:24-alpine
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY server ./server
ENV DATA_DIR=/data
CMD ["node", "server/index.js"]

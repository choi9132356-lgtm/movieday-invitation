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
COPY src/accounts.js src/contacts.js src/upload-limit.js src/invitation-url.js src/order-shared.js src/invitation-designs.js src/photo-video.js ./src/
ENV DATA_DIR=/data
CMD ["node", "server/index.js"]

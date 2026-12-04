FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --workspace=@jengram/api --include-workspace-root
COPY apps/api apps/api
WORKDIR /app/apps/api
EXPOSE 4000
CMD ["node", "src/server.js"]

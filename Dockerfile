# The arcade and its server. See docker-compose.yml.
FROM node:26-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY . .
ENV PORT=8080
EXPOSE 8080
USER node
CMD ["node", "server/index.js"]

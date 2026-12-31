FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .

# The settings, with their random secrets, live in a volume. A new container keeps them, so nobody is
# signed out by an update.
RUN mkdir /settings && chown node /settings && ln -s /settings/.env .env
VOLUME /settings
USER node

EXPOSE 3001
CMD ["sh", "-c", "node scripts/setup.js && node seed.js --if-empty && exec node server.js"]

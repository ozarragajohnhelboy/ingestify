FROM node:24-alpine
WORKDIR /app
COPY package.json .
RUN npm install --omit=dev
COPY auth-server.js auth-utils.js users.js ./
RUN chown -R node:node /app
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=5s --retries=5 \
    CMD wget -qO- http://127.0.0.1:3001/health || exit 1
# node:alpine ships a built-in unprivileged "node" user (uid 1000) for this purpose.
USER node
CMD ["node", "auth-server.js"]

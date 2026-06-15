FROM node:20-alpine
WORKDIR /app
COPY package.json .
RUN npm install --omit=dev
COPY auth-server.js auth-utils.js .
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=5s --retries=5 \
    CMD wget -qO- http://127.0.0.1:3001/health || exit 1
CMD ["node", "auth-server.js"]

FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
ENV NODE_ENV=production
# shared destinations survive restarts (named volume mounted here)
RUN mkdir -p /state && chown node /state
ENV STATE_FILE=/state/state.json
EXPOSE 3000
USER node
CMD ["node", "src/server.js"]

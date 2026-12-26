FROM node:22-slim
LABEL app=cruisetracker
WORKDIR /app
COPY package.json *.js ./
COPY retailers ./retailers
COPY public ./public
ENV NODE_ENV=production DB_PATH=/data/cruises.db PORT=8787 NODE_NO_WARNINGS=1
VOLUME /data
EXPOSE 8787
CMD ["node", "server.js"]

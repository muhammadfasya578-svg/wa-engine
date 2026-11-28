FROM node:20-alpine

WORKDIR /usr/src/app

# Install build dependencies if needed
RUN apk add --no-cache tzdata

COPY package*.json ./

RUN npm ci --only=production

COPY . .

EXPOSE 3000

ENV PORT=3000
ENV NODE_ENV=production

CMD ["node", "src/index.js"]

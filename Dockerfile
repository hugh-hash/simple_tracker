FROM node:19-alpine

WORKDIR /app
COPY package.json ./
RUN npm install
COPY . .
# MQTT typically uses port 1883, HTTP 80/443, and custom port 6600
EXPOSE 80 443 6600 1883
CMD [ "node", "index.js" ]
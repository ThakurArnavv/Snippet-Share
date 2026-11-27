# Use Node.js 20 (LTS) as our base image
FROM node:20-alpine

# Set the working directory inside the container
WORKDIR /app

# Copy package.json first (Docker caches this layer if deps don't change)
COPY package.json .

# Install dependencies
RUN npm install --production

# Copy the rest of our source code (includes /public folder)
COPY . .

# Start the service
CMD ["node", "server.js"]


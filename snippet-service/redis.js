// ============================================================
// Redis Client (ioredis)
// Creates and exports a single Redis connection for the
// snippet-service to use for caching, trending, etc.
// ============================================================

const Redis = require('ioredis');

// Read the Redis connection URL from environment variable
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

// Create a new Redis client
// ioredis automatically reconnects if the connection drops
const redis = new Redis(REDIS_URL, {
  // Don't crash the whole app if Redis is temporarily down
  maxRetriesPerRequest: 3,
});

// Log connection events (helpful for debugging)
redis.on('connect', () => {
  console.log('Snippet Service: Connected to Redis');
});

redis.on('error', (err) => {
  console.error('Snippet Service: Redis error:', err.message);
});

// Export the client so other files can use it
module.exports = redis;


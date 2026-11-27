// ============================================================
// API Gateway – server.js
// The ONLY entry point for the frontend / external clients.
//
// Responsibilities:
//   1. Serve the static frontend (HTML/CSS/JS) from /public
//   2. Proxy /api/auth/*     → auth-service    (port 3001)
//   3. Proxy /api/snippets/* → snippet-service  (port 3002)
//   4. Rate limit POST requests to /api/snippets (5 per minute per IP)
//   5. Serve index.html for /s/:shortCode routes (SPA-style)
//
// REDIS KEYS USED:
//   ratelimit:<ip>  – counter with 60s TTL → rate limiting
// ============================================================

const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const Redis = require('ioredis');
const cors = require('cors');
const path = require('path');

// --- Read configuration from environment variables ---
const PORT = process.env.PORT || 3000;
const AUTH_SERVICE_URL = process.env.AUTH_SERVICE_URL || 'http://localhost:3001';
const SNIPPET_SERVICE_URL = process.env.SNIPPET_SERVICE_URL || 'http://localhost:3002';
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

// Create a Redis client for rate limiting
const redis = new Redis(REDIS_URL, {
  maxRetriesPerRequest: 3,
});

redis.on('connect', () => console.log('API Gateway: Connected to Redis'));
redis.on('error', (err) => console.error('API Gateway: Redis error:', err.message));

// Create the Express app
const app = express();

// Middleware: allow cross-origin requests
app.use(cors());

// ============================================================
// RATE LIMITER MIDDLEWARE
// Limits POST requests to /api/snippets to 5 per minute per IP.
//
// How it works:
//   - For each IP, we have a Redis key "ratelimit:<ip>"
//   - INCR increments the counter (creates it if it doesn't exist)
//   - If the counter is 1 (first request), we set EXPIRE to 60 seconds
//   - If the counter exceeds 5, we return HTTP 429 (Too Many Requests)
//   - After 60 seconds, the key expires and the counter resets
// ============================================================
async function rateLimiter(req, res, next) {
  // Only rate-limit POST requests to snippet creation
  if (req.method !== 'POST') {
    return next();
  }

  try {
    const ip = req.ip || req.connection.remoteAddress;
    const key = `ratelimit:${ip}`;

    // INCR: increment the counter for this IP
    // If the key doesn't exist, Redis creates it with value 1
    const count = await redis.incr(key);

    if (count === 1) {
      // First request in this window – set the key to expire in 60 seconds
      // EXPIRE: automatically deletes the key after the given seconds
      await redis.expire(key, 60);
    }

    if (count > 5) {
      // Too many requests! Return 429
      return res.status(429).json({
        error: 'Rate limit exceeded. Max 5 snippet creations per minute. Try again shortly.',
      });
    }

    next();
  } catch (err) {
    // If Redis is down, let the request through (fail-open)
    console.error('Rate limiter error:', err.message);
    next();
  }
}

// ---- Create the proxy middlewares (create once, reuse) ----

const authProxy = createProxyMiddleware({
  target: AUTH_SERVICE_URL,
  changeOrigin: true,
  pathRewrite: { '^/api/auth': '' },   // remove /api/auth prefix
});

const snippetProxy = createProxyMiddleware({
  target: SNIPPET_SERVICE_URL,
  changeOrigin: true,
  pathRewrite: { '^/api/snippets': '' },   // remove /api/snippets prefix
});

// ---- ROUTES ----

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'api-gateway' });
});

// ============================================================
// PROXY: /api/auth/* → auth-service
// Strips "/api/auth" from the path before forwarding.
// Example: POST /api/auth/signup → POST /signup on auth-service
// ============================================================
app.use('/api/auth', authProxy);

// ============================================================
// PROXY: /api/snippets/* → snippet-service
// Rate limiter runs first for POST requests.
// We use app.use with a custom handler that applies rate limiting
// before proxying. This ensures 429 responses are sent cleanly.
// ============================================================
app.use('/api/snippets', async (req, res, next) => {
  // Only rate-limit POST requests
  if (req.method === 'POST') {
    try {
      const ip = req.ip || req.connection.remoteAddress;
      const key = `ratelimit:${ip}`;

      // INCR: increment the counter for this IP
      const count = await redis.incr(key);

      if (count === 1) {
        // First request – set 60s expiry
        await redis.expire(key, 60);
      }

      if (count > 5) {
        // Too many requests! Send 429 and DO NOT proxy
        return res.status(429).json({
          error: 'Rate limit exceeded. Max 5 snippet creations per minute. Try again shortly.',
        });
      }
    } catch (err) {
      console.error('Rate limiter error:', err.message);
      // fail-open: continue even if Redis is down
    }
  }

  // If we reach here, forward the request to snippet-service
  snippetProxy(req, res, next);
});

// ============================================================
// STATIC FILES: Serve the frontend from /public folder
// This includes index.html, CSS, and JavaScript files
// ============================================================
app.use(express.static(path.join(__dirname, 'public')));

// ============================================================
// SPA FALLBACK: /s/:shortCode → serve index.html
// When a user visits /s/aB3xZ9q in the browser, we serve
// the same index.html page. The frontend JavaScript will
// read the shortCode from the URL and load that snippet.
// ============================================================
app.get('/s/:shortCode', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---- START THE SERVER ----
app.listen(PORT, () => {
  console.log(`API Gateway: Running on port ${PORT}`);
  console.log(`  → Auth service:    ${AUTH_SERVICE_URL}`);
  console.log(`  → Snippet service: ${SNIPPET_SERVICE_URL}`);
});

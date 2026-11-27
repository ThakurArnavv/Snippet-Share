# 📋 Snippet Share

A **Pastebin-style code sharing app** built with a microservices architecture.
Paste text or code, get a short shareable link, and share instantly!

Built with: **Node.js, Express, MongoDB (Mongoose), Redis (ioredis)**

---

## 🏗️ Architecture

```
┌────────────┐         ┌───────────────────┐
│   Browser  │ ──────► │   API Gateway     │ (port 3000)
│  (index.   │         │   - static files  │
│   html)    │         │   - rate limiter   │
└────────────┘         │   - proxy routes   │
                       └───────┬───────────┘
                          │           │
              /api/auth/* │           │ /api/snippets/*
                          ▼           ▼
                 ┌──────────┐  ┌──────────────┐
                 │  Auth    │  │   Snippet    │
                 │ Service  │  │   Service    │
                 │ (3001)   │  │   (3002)     │
                 └────┬─────┘  └───┬─────┬───┘
                      │            │     │
                      ▼            ▼     ▼
                 ┌──────────┐  ┌──────────┐
                 │ MongoDB  │  │  Redis   │
                 │          │  │          │
                 └──────────┘  └──────────┘
```

### What Each Service Does

| Service | Port | Responsibility |
|---------|------|----------------|
| **API Gateway** | 3000 | Single entry point. Serves the frontend, proxies API requests to the right service, and rate-limits snippet creation using Redis. |
| **Auth Service** | 3001 | Handles user signup and login. Hashes passwords with bcryptjs. Returns JWT tokens for authentication. |
| **Snippet Service** | 3002 | All snippet CRUD operations. Stores snippets in MongoDB, caches them in Redis, tracks trending snippets, and handles burn-after-read logic. |

---

## 📊 Database Schema

### Users Collection (MongoDB)
```
{
  _id:          ObjectId    — auto-generated unique ID
  email:        String      — unique, required, stored lowercase
  passwordHash: String      — bcrypt hash of the password (NEVER plain text)
  createdAt:    Date        — when the account was created
}
```

### Snippets Collection (MongoDB)
```
{
  _id:           ObjectId   — auto-generated unique ID
  shortCode:     String     — unique 7-char code for the shareable URL (indexed)
  userId:        ObjectId   — who created it (null = anonymous)
  title:         String     — optional title (default: "Untitled")
  content:       String     — the actual code/text (required)
  language:      String     — programming language (default: "text")
  burnAfterRead: Boolean    — self-destruct after one view? (default: false)
  expiresAt:     Date       — when to auto-delete (null = never)
  viewCount:     Number     — how many times it's been viewed (default: 0)
  createdAt:     Date       — when it was created
}
```

**TTL Index**: MongoDB has a TTL index on `expiresAt` with `expireAfterSeconds: 0`. This means MongoDB automatically deletes documents once their `expiresAt` date has passed (checked roughly every 60 seconds).

---

## 🔴 Redis Keys & Why We Use Them

| Key Pattern | Type | TTL | Purpose |
|---|---|---|---|
| `snippet:<shortCode>` | String | min(900s, time-to-expiry) | **Cache** – Avoids hitting MongoDB for every snippet view. Stores the full snippet JSON. |
| `trending:snippets` | Sorted Set | none | **Leaderboard** – Each member is a shortCode, score is view count. ZREVRANGE gives top snippets. |
| `ratelimit:<ip>` | Counter | 60 seconds | **Rate Limiting** – Counts POST requests per IP. INCR + EXPIRE. Blocks if > 5/min. |

### Redis Commands Used

| Command | Where | Why |
|---|---|---|
| `SET key value EX ttl` | Cache snippet | Store data with automatic expiration |
| `GET key` | Read cached snippet | Fast lookup before hitting MongoDB |
| `GETDEL key` | Burn-after-read | Atomically read AND delete in one operation (prevents two people reading) |
| `DEL key` | Delete snippet | Remove from cache when snippet is deleted |
| `ZINCRBY key score member` | Track views | Add 1 to a snippet's score in the trending sorted set |
| `ZREVRANGE key 0 9 WITHSCORES` | Trending list | Get top 10 snippets by view count (highest first) |
| `ZREM key member` | Delete snippet | Remove from trending when snippet is deleted |
| `INCR key` | Rate limiting | Increment request counter for an IP |
| `EXPIRE key 60` | Rate limiting | Auto-reset the counter after 60 seconds |

---

## 🚀 How to Run

### Prerequisites
- Docker and Docker Compose installed

### Quick Start
```bash
# 1. Clone the project
cd snippet-share

# 2. Start everything (MongoDB, Redis, and all 3 services)
docker compose up --build

# 3. Open in browser
# http://localhost:3000
```

### Using MongoDB Atlas / Upstash Redis (Cloud)
1. Copy `.env.example` to `.env`
2. Replace `MONGO_URI` with your Atlas connection string
3. Replace `REDIS_URL` with your Upstash Redis URL
4. Update `docker-compose.yml` to use the `.env` file (add `env_file: .env` to each service)

---

## 🎓 How It Works (Viva Q&A)

### 1. Authentication (JWT)
**Q: How does login work?**
When a user signs up, we hash their password with bcrypt (so it's safe even if the database is leaked). On login, we compare the provided password with the stored hash using `bcrypt.compare()`. If it matches, we create a JWT (JSON Web Token) containing the user's ID and email, signed with a secret key, and set to expire in 1 day. The client sends this token in the `Authorization: Bearer <token>` header with future requests.

**Q: How does the snippet service know who the user is?**
The snippet service has middleware that reads the `Authorization` header, extracts the JWT, and verifies it using the same `JWT_SECRET`. If valid, it attaches the user info to the request. Both services share the same secret.

### 2. Short Code Generation
**Q: How are short codes created?**
We use Node.js's built-in `crypto.randomBytes(7)` to generate 7 cryptographically random bytes, then encode them as base64url (URL-safe characters: A-Z, a-z, 0-9, -, _). We take the first 7 characters. This gives us ~64^7 ≈ 4.4 trillion possible codes, making collisions extremely unlikely.

### 3. Caching with Redis (Cache-Aside Pattern)
**Q: Why use Redis for caching?**
MongoDB is stored on disk, Redis is in-memory – reads from Redis are ~100x faster. We use the "cache-aside" pattern:
1. When someone views a snippet, we first check Redis (`GET snippet:<code>`)
2. If found (cache hit) → return it directly (fast!)
3. If not found (cache miss) → read from MongoDB, store in Redis with a TTL, return it
4. Future reads hit Redis (fast!) until the TTL expires

**Q: Why does the cache have a TTL?**
To prevent stale data. We cache for at most 15 minutes. If the snippet has an `expiresAt` date sooner than 15 minutes, we use that shorter time.

### 4. Burn-After-Read
**Q: How does burn-after-read work without race conditions?**
We use atomic operations:
- **In Redis**: `GETDEL` atomically reads AND deletes the key in a single operation. If two people try to read at the same time, only one gets the data (the other gets null).
- **In MongoDB**: `findOneAndDelete` atomically finds AND deletes the document. Again, only one reader succeeds.
After the read, the snippet is gone from both Redis and MongoDB forever.

### 5. Rate Limiting
**Q: How does rate limiting work?**
For each IP address that makes a POST request:
1. We create a Redis key `ratelimit:<ip>` and use `INCR` to count requests
2. On the first request, we set `EXPIRE 60` (key auto-deletes after 60 seconds)
3. If the count exceeds 5, we return HTTP 429 "Too Many Requests"
4. After 60 seconds, the key expires and the counter resets to 0

This is a sliding-window-ish approach using Redis's built-in key expiration.

---

## 📁 Files to Explain to the Teacher

| File | What It Does |
|------|--------------|
| `docker-compose.yml` | Defines all services (MongoDB, Redis, 3 Node apps) and how they connect. One command starts everything. |
| `.env.example` | Lists all environment variables (database URLs, secret keys, ports). Copy to `.env` for custom config. |
| `auth-service/server.js` | Express server with `/signup` and `/login` endpoints. Hashes passwords with bcrypt, returns JWTs. |
| `auth-service/models/User.js` | Mongoose schema for users: email (unique), passwordHash, createdAt. |
| `snippet-service/server.js` | Express server with all snippet CRUD endpoints. Implements caching, burn-after-read, and trending. |
| `snippet-service/models/Snippet.js` | Mongoose schema for snippets with a TTL index on `expiresAt` for auto-deletion. |
| `snippet-service/redis.js` | Creates and exports the Redis client connection using ioredis. |
| `snippet-service/middleware/auth.js` | JWT verification middleware: `optionalAuth` (for create) and `requireAuth` (for my/delete). |
| `api-gateway/server.js` | The single entry point. Proxies routes using http-proxy-middleware, rate-limits with Redis, serves static files. |
| `api-gateway/public/index.html` | The entire frontend in one file: HTML + CSS + vanilla JS. No framework, just fetch() calls to the API. |
| `demo.sh` | Curl commands that demo every feature: signup, login, create, view, burn-after-read, trending, rate limit. |


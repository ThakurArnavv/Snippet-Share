// ============================================================
// Snippet Service – server.js
// Handles creating, viewing, deleting snippets.
// Uses MongoDB for storage and Redis for caching + trending.
//
// REDIS KEYS USED:
//   snippet:<shortCode>  – string with TTL  → cached snippet data
//   trending:snippets    – sorted set       → view-count leaderboard
// ============================================================

const express = require('express');
const mongoose = require('mongoose');
const crypto = require('crypto');        // Node.js built-in, used to generate shortCodes
const cors = require('cors');
const Snippet = require('./models/Snippet');
const redis = require('./redis');
const { optionalAuth, requireAuth } = require('./middleware/auth');

// --- Read configuration from environment variables ---
const PORT = process.env.PORT || 3002;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/snippetshare';

// Create the Express app
const app = express();

// Middleware: parse JSON request bodies
app.use(express.json());

// Middleware: allow cross-origin requests
app.use(cors());

// ============================================================
// HELPER: Generate a random 7-character shortCode
// Uses Node's crypto module to create URL-safe random bytes.
// Example output: "aB3xZ9q"
// ============================================================
function generateShortCode() {
  // Generate 7 random bytes and encode as base64url (URL-safe)
  // Then take only the first 7 characters
  return crypto.randomBytes(7).toString('base64url').slice(0, 7);
}

// ============================================================
// HELPER: Calculate Redis TTL for a snippet
// We cache for at most 900 seconds (15 minutes),
// but less if the snippet expires sooner.
// ============================================================
function calculateCacheTTL(snippet) {
  const MAX_TTL = 900;  // 15 minutes max cache time

  if (!snippet.expiresAt) {
    // No expiry date → cache for the full 15 minutes
    return MAX_TTL;
  }

  // Calculate seconds until the snippet expires
  const secondsUntilExpiry = Math.floor(
    (new Date(snippet.expiresAt).getTime() - Date.now()) / 1000
  );

  // Use whichever is smaller: 15 minutes or time until expiry
  return Math.max(1, Math.min(MAX_TTL, secondsUntilExpiry));
}

// ---- ROUTES ----

// Health check – useful for Docker and monitoring
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'snippet-service' });
});

// ============================================================
// POST / – Create a new snippet
// Body: { title, content, language, expiresInMinutes, burnAfterRead }
// Auth: optional (if logged in, snippet is linked to the user)
// ============================================================
app.post('/', optionalAuth, async (req, res) => {
  try {
    const { title, content, language, expiresInMinutes, burnAfterRead } = req.body;

    // --- Input validation ---
    if (!content || content.trim().length === 0) {
      return res.status(400).json({ error: 'Content is required' });
    }

    // Generate a unique 7-character shortCode
    // In the rare case of a collision, we retry (up to 5 times)
    let shortCode;
    let attempts = 0;
    do {
      shortCode = generateShortCode();
      attempts++;
    } while (await Snippet.findOne({ shortCode }) && attempts < 5);

    // Calculate the expiry date (if the user set one)
    let expiresAt = null;
    if (expiresInMinutes && expiresInMinutes > 0) {
      expiresAt = new Date(Date.now() + expiresInMinutes * 60 * 1000);
    }

    // Create the snippet in MongoDB
    const snippet = await Snippet.create({
      shortCode,
      userId: req.user ? req.user.userId : null,   // null if anonymous
      title: title || 'Untitled',
      content,
      language: language || 'text',
      burnAfterRead: burnAfterRead || false,
      expiresAt,
    });

    // Cache the snippet in Redis for fast future lookups
    // Key: snippet:<shortCode>, Value: JSON string of snippet data
    const cacheData = JSON.stringify(snippet.toObject());
    const ttl = calculateCacheTTL(snippet);

    // SET with EX (expiry in seconds) – stores the data with automatic cleanup
    await redis.set(`snippet:${shortCode}`, cacheData, 'EX', ttl);

    // Return the shortCode and a shareable URL
    res.status(201).json({
      message: 'Snippet created!',
      shortCode,
      url: `/s/${shortCode}`,
    });
  } catch (err) {
    console.error('Create snippet error:', err.message);
    res.status(500).json({ error: 'Server error creating snippet' });
  }
});

// ============================================================
// GET /trending – Top 10 most-viewed snippets
// Uses Redis sorted set "trending:snippets" where the score
// is the view count. ZREVRANGE returns highest scores first.
// ============================================================
app.get('/trending', async (req, res) => {
  try {
    // ZREVRANGE: get top 10 members from the sorted set, highest score first
    // WITHSCORES: also return the score (view count) for each
    const results = await redis.zrevrange('trending:snippets', 0, 9, 'WITHSCORES');

    // results is a flat array: [code1, score1, code2, score2, ...]
    // Let's pair them up into a nicer format
    const trending = [];
    for (let i = 0; i < results.length; i += 2) {
      trending.push({
        shortCode: results[i],
        views: parseInt(results[i + 1], 10),
      });
    }

    // If we have trending snippets, fetch their titles from MongoDB
    if (trending.length > 0) {
      const codes = trending.map((t) => t.shortCode);
      const snippets = await Snippet.find(
        { shortCode: { $in: codes } },
        { shortCode: 1, title: 1, language: 1 }  // only fetch the fields we need
      );

      // Create a map of shortCode → snippet data for quick lookup
      const snippetMap = {};
      snippets.forEach((s) => {
        snippetMap[s.shortCode] = { title: s.title, language: s.language };
      });

      // Attach title and language to each trending entry
      trending.forEach((t) => {
        const data = snippetMap[t.shortCode];
        t.title = data ? data.title : '(deleted)';
        t.language = data ? data.language : 'text';
      });
    }

    res.json(trending);
  } catch (err) {
    console.error('Trending error:', err.message);
    res.status(500).json({ error: 'Server error fetching trending snippets' });
  }
});

// ============================================================
// GET /my – Get all snippets created by the logged-in user
// Auth: REQUIRED (we need to know which user's snippets to fetch)
// ============================================================
app.get('/my', requireAuth, async (req, res) => {
  try {
    // Find all snippets belonging to this user, newest first
    const snippets = await Snippet.find({ userId: req.user.userId })
      .sort({ createdAt: -1 })            // newest first
      .select('shortCode title language createdAt viewCount burnAfterRead expiresAt');

    res.json(snippets);
  } catch (err) {
    console.error('My snippets error:', err.message);
    res.status(500).json({ error: 'Server error fetching your snippets' });
  }
});

// ============================================================
// GET /:shortCode – View a snippet (cache-aside + burn-after-read)
// This is the main read flow. See README for detailed explanation.
// ============================================================
app.get('/:shortCode', async (req, res) => {
  try {
    const { shortCode } = req.params;

    // ----- STEP 1: Try Redis cache first -----
    // Check if the snippet is cached in Redis (key: snippet:<shortCode>)
    const cached = await redis.get(`snippet:${shortCode}`);

    if (cached) {
      // Cache HIT! We found it in Redis.
      const snippet = JSON.parse(cached);

      // Check if it's expired (TTL index cleanup is not instant)
      if (snippet.expiresAt && new Date(snippet.expiresAt) < new Date()) {
        // Clean up the expired data
        await redis.del(`snippet:${shortCode}`);
        return res.status(404).json({ error: 'Snippet has expired' });
      }

      if (snippet.burnAfterRead) {
        // ----- BURN-AFTER-READ (cached) -----
        // GETDEL: atomically get the value AND delete it in one operation.
        // This prevents two people from reading it at the same time.
        const burnData = await redis.getdel(`snippet:${shortCode}`);

        if (!burnData) {
          // Someone else already read (and burned) it
          return res.status(404).json({ error: 'Snippet already burned (read once and deleted)' });
        }

        // Also delete from MongoDB (it was a one-time snippet)
        await Snippet.deleteOne({ shortCode });

        // Remove from trending since it's gone
        await redis.zrem('trending:snippets', shortCode);

        return res.json({
          ...JSON.parse(burnData),
          _burned: true,   // let the client know it was burned
        });
      }

      // ----- NORMAL SNIPPET (cached) -----
      // Increment view count in MongoDB (fire-and-forget, don't await)
      // $inc atomically adds 1 to viewCount
      Snippet.updateOne({ shortCode }, { $inc: { viewCount: 1 } }).catch(() => {});

      // ZINCRBY: increment this snippet's score in the trending sorted set
      // This is how we track popularity for the /trending endpoint
      await redis.zincrby('trending:snippets', 1, shortCode);

      return res.json(snippet);
    }

    // ----- STEP 2: Cache MISS – look in MongoDB -----
    if (!cached) {
      // Check if the snippet has expired first
      let snippet;

      // Try to find the snippet in MongoDB
      const dbSnippet = await Snippet.findOne({ shortCode });

      if (!dbSnippet) {
        return res.status(404).json({ error: 'Snippet not found' });
      }

      // Check if it's expired (belt-and-suspenders with TTL index)
      if (dbSnippet.expiresAt && new Date(dbSnippet.expiresAt) < new Date()) {
        return res.status(404).json({ error: 'Snippet has expired' });
      }

      if (dbSnippet.burnAfterRead) {
        // ----- BURN-AFTER-READ (from DB) -----
        // findOneAndDelete: atomically find and delete in one operation
        // This ensures only one reader gets the data
        const burned = await Snippet.findOneAndDelete({ shortCode });

        if (!burned) {
          return res.status(404).json({ error: 'Snippet already burned' });
        }

        return res.json({
          ...burned.toObject(),
          _burned: true,
        });
      }

      // ----- NORMAL SNIPPET (from DB) -----
      snippet = dbSnippet;

      // Cache it in Redis for future reads
      const ttl = calculateCacheTTL(snippet);
      await redis.set(
        `snippet:${shortCode}`,
        JSON.stringify(snippet.toObject()),
        'EX',
        ttl
      );

      // Increment view count in MongoDB
      Snippet.updateOne({ shortCode }, { $inc: { viewCount: 1 } }).catch(() => {});

      // ZINCRBY: track this view in the trending sorted set
      await redis.zincrby('trending:snippets', 1, shortCode);

      return res.json(snippet);
    }
  } catch (err) {
    console.error('View snippet error:', err.message);
    res.status(500).json({ error: 'Server error viewing snippet' });
  }
});

// ============================================================
// DELETE /:shortCode – Delete your own snippet
// Auth: REQUIRED (you can only delete your own snippets)
// ============================================================
app.delete('/:shortCode', requireAuth, async (req, res) => {
  try {
    const { shortCode } = req.params;

    // Find the snippet to verify ownership
    const snippet = await Snippet.findOne({ shortCode });

    if (!snippet) {
      return res.status(404).json({ error: 'Snippet not found' });
    }

    // Check that the logged-in user is the owner
    if (!snippet.userId || snippet.userId.toString() !== req.user.userId) {
      return res.status(401).json({ error: 'You can only delete your own snippets' });
    }

    // Delete from MongoDB
    await Snippet.deleteOne({ shortCode });

    // Delete from Redis cache (clean up)
    await redis.del(`snippet:${shortCode}`);

    // Remove from trending sorted set
    await redis.zrem('trending:snippets', shortCode);

    res.json({ message: 'Snippet deleted successfully' });
  } catch (err) {
    console.error('Delete snippet error:', err.message);
    res.status(500).json({ error: 'Server error deleting snippet' });
  }
});

// ---- CONNECT TO MONGODB AND START THE SERVER ----

mongoose.connect(MONGO_URI)
  .then(() => {
    console.log('Snippet Service: Connected to MongoDB');
    app.listen(PORT, () => {
      console.log(`Snippet Service: Running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Snippet Service: Failed to connect to MongoDB:', err.message);
    process.exit(1);
  });


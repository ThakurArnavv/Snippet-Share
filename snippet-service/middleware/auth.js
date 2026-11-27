// ============================================================
// Auth Middleware (Optional Authentication)
// Checks if the request has a valid JWT token.
// If valid, attaches user info to req.user.
// If missing/invalid, req.user stays undefined (guest).
//
// Use optionalAuth for routes where login is optional.
// Use requireAuth for routes where login is mandatory.
// ============================================================

const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'super-secret-key-change-in-production';

// --- Optional Auth ---
// Tries to verify the token, but doesn't block the request if missing.
// Used for creating snippets (logged-in users get their ID attached).
function optionalAuth(req, res, next) {
  // Get the token from the "Authorization: Bearer <token>" header
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    // No token provided – that's fine, continue as a guest
    return next();
  }

  // Extract the token (everything after "Bearer ")
  const token = authHeader.split(' ')[1];

  try {
    // Verify the token using our secret key
    // If valid, decoded will contain { userId, email, iat, exp }
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;   // attach user info to the request
  } catch (err) {
    // Token is invalid or expired – treat as guest
    // (Don't return an error, since auth is optional here)
  }

  next();
}

// --- Required Auth ---
// Same as optional, but returns 401 if no valid token is found.
// Used for "my snippets" and delete operations.
function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token. Please log in again.' });
  }
}

module.exports = { optionalAuth, requireAuth };


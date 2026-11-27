// ============================================================
// Auth Service – server.js
// Handles user signup and login.
// Passwords are hashed with bcryptjs before storing.
// Returns a JWT token on successful login/signup.
// ============================================================

const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const User = require('./models/User');

// --- Read configuration from environment variables ---
const PORT = process.env.PORT || 3001;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/snippetshare';
const JWT_SECRET = process.env.JWT_SECRET || 'super-secret-key-change-in-production';

// Create the Express app
const app = express();

// Middleware: parse JSON request bodies
app.use(express.json());

// Middleware: allow cross-origin requests (needed when gateway proxies to us)
app.use(cors());

// ---- ROUTES ----

// Health check – useful for Docker and monitoring
// Returns 200 OK so we know the service is alive
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'auth-service' });
});

// ---------------------------------------------------
// POST /signup – Create a new user account
// Body: { email, password }
// Returns: { token, message }
// ---------------------------------------------------
app.post('/signup', async (req, res) => {
  try {
    const { email, password } = req.body;

    // --- Input validation ---
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    // Check if a user with this email already exists
    const existingUser = await User.findOne({ email: email.toLowerCase() });
    if (existingUser) {
      return res.status(400).json({ error: 'Email already registered' });
    }

    // Hash the password with bcrypt (10 salt rounds is a good default)
    // This turns "mypassword" into something like "$2a$10$xYz..."
    // so even if the database is leaked, passwords are safe.
    const passwordHash = await bcrypt.hash(password, 10);

    // Save the new user to MongoDB
    const user = await User.create({ email: email.toLowerCase(), passwordHash });

    // Create a JWT token that the user will send with future requests
    // The token contains the user's ID and email, and expires in 1 day
    const token = jwt.sign(
      { userId: user._id, email: user.email },
      JWT_SECRET,
      { expiresIn: '1d' }
    );

    res.status(201).json({
      message: 'Account created successfully',
      token,
    });
  } catch (err) {
    console.error('Signup error:', err.message);
    res.status(500).json({ error: 'Server error during signup' });
  }
});

// ---------------------------------------------------
// POST /login – Log in with existing credentials
// Body: { email, password }
// Returns: { token, message }
// ---------------------------------------------------
app.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    // --- Input validation ---
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    // Find the user by email
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) {
      // Don't reveal whether the email exists (security best practice)
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Compare the provided password with the stored hash
    // bcrypt.compare handles the hashing internally
    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Create a JWT token (same as signup)
    const token = jwt.sign(
      { userId: user._id, email: user.email },
      JWT_SECRET,
      { expiresIn: '1d' }
    );

    res.json({
      message: 'Login successful',
      token,
    });
  } catch (err) {
    console.error('Login error:', err.message);
    res.status(500).json({ error: 'Server error during login' });
  }
});

// ---- CONNECT TO MONGODB AND START THE SERVER ----

// Connect to MongoDB, then start listening for requests
mongoose.connect(MONGO_URI)
  .then(() => {
    console.log('Auth Service: Connected to MongoDB');
    app.listen(PORT, () => {
      console.log(`Auth Service: Running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Auth Service: Failed to connect to MongoDB:', err.message);
    process.exit(1);  // exit if we can't connect to the database
  });


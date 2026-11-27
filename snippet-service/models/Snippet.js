// ============================================================
// Snippet Model (Mongoose Schema)
// Defines what a "snippet" looks like in our MongoDB database.
// Collection: "snippets" in the "snippetshare" database.
// ============================================================

const mongoose = require('mongoose');

// Define the shape of a snippet document
const snippetSchema = new mongoose.Schema({
  // Short unique code used in the shareable URL (e.g., "aB3xZ9q")
  shortCode: {
    type: String,
    required: true,
    unique: true,   // each snippet gets a unique code
    index: true,    // index for fast lookups by shortCode
  },

  // ID of the user who created this snippet (null if anonymous)
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',    // references the User model (not used for joins, just documentation)
    default: null,  // null means "created anonymously without logging in"
  },

  // Optional title for the snippet
  title: {
    type: String,
    default: 'Untitled',
    trim: true,
  },

  // The actual code/text content – this is the main data!
  content: {
    type: String,
    required: [true, 'Content is required'],
  },

  // Programming language (used for syntax highlighting in the UI)
  language: {
    type: String,
    default: 'text',   // default to plain text
  },

  // If true, the snippet self-destructs after being read once
  burnAfterRead: {
    type: Boolean,
    default: false,
  },

  // When the snippet should expire and be auto-deleted
  // MongoDB's TTL index will clean up expired documents automatically
  expiresAt: {
    type: Date,
    default: null,     // null = never expires
  },

  // How many times the snippet has been viewed
  viewCount: {
    type: Number,
    default: 0,
  },

  // When the snippet was created
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

// ---- TTL INDEX ----
// This tells MongoDB to automatically delete documents when their
// expiresAt date has passed. expireAfterSeconds: 0 means "delete
// as soon as the date is reached" (MongoDB checks roughly every 60 seconds).
snippetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

// Export the model so other files can use it
module.exports = mongoose.model('Snippet', snippetSchema);


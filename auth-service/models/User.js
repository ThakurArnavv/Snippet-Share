
const mongoose = require('mongoose');

// Define the shape of a user document
const userSchema = new mongoose.Schema({
  // User's email address – must be unique (no duplicate accounts)
  email: {
    type: String,
    required: [true, 'Email is required'],
    unique: true,
    lowercase: true,       // store emails in lowercase to avoid duplicates
    trim: true,            // remove accidental whitespace
  },

  // Hashed password – we NEVER store plain-text passwords!
  passwordHash: {
    type: String,
    required: [true, 'Password hash is required'],
  },

  // When the user signed up
  createdAt: {
    type: Date,
    default: Date.now,     // automatically set to "now" when created
  },
});

// Export the model so other files can use it
// Mongoose will create/use a collection called "users"
module.exports = mongoose.model('User', userSchema);


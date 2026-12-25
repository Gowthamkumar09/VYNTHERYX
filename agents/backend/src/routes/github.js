// Existing GitHub integration routes for the Backend Agent
// This file now incorporates token validation middleware to secure credential handling.

const express = require('express');
const router = express.Router();

// Import the new token validator middleware
const tokenValidator = require('../middleware/tokenValidator');

// Apply the middleware to all routes in this router
router.use(tokenValidator);

// Example route – forward the validated token to an internal service
router.post('/webhook', async (req, res) => {
  // The token has already been validated and is available as req.githubToken
  const token = req.githubToken;

  // NOTE: Do NOT log the token value
  // Example internal call (pseudo-code)
  // await internalService.handleGitHubEvent(req.body, token);

  res.status(200).json({ message: 'GitHub event processed' });
});

module.exports = router;

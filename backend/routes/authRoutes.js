const express = require("express");
const router = express.Router();
const { registerUser, loginUser, getUserProfile, createStreamTicket } = require("../controllers/authController");
const { protect } = require("../middleware/authMiddleware");
const { loginLimit, signUpLimit } = require("../middleware/rateLimits");

router.post("/register", signUpLimit, registerUser);
router.post("/login", loginLimit, loginUser);
router.get("/profile", protect, getUserProfile);
router.post("/stream-ticket", protect, createStreamTicket);

module.exports = router;

const User = require("../models/User");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { issueTicket } = require("../services/streamTickets");

const MIN_PASSWORD_LENGTH = 8;
const DUPLICATE_KEY = 11000;

const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: "30d",
  });
};

// Rejects objects as well as blanks, so a request cannot pass a MongoDB query as a value.
const isText = (value) => typeof value === "string" && value.trim() !== "";

const registerUser = async (req, res, next) => {
  // `role` is deliberately not read from the request: every new account gets the default role.
  const { name, email, password } = req.body;

  if (![name, email, password].every(isText)) {
    return res.status(400).json({ message: "Name, email and password are required" });
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return res.status(400).json({ message: `Use a password of at least ${MIN_PASSWORD_LENGTH} characters` });
  }

  try {
    const userExists = await User.findOne({ email });

    if (userExists) {
      return res.status(400).json({ message: "User already exists" });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const user = await User.create({
      name,
      email,
      password: hashedPassword,
    });

    res.status(201).json({
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      token: generateToken(user._id),
    });
  } catch (error) {
    // Two sign-ups at the same moment: the database lets only one through
    if (error.code === DUPLICATE_KEY) return res.status(400).json({ message: "User already exists" });
    next(error);
  }
};

const loginUser = async (req, res, next) => {
  const { email, password } = req.body;

  if (![email, password].every(isText)) {
    return res.status(400).json({ message: "Email and password are required" });
  }

  try {
    const user = await User.findOne({ email });

    if (user && (await bcrypt.compare(password, user.password))) {
      res.json({
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        token: generateToken(user._id),
      });
    } else {
      res.status(401).json({ message: "Invalid email or password" });
    }
  } catch (error) {
    next(error);
  }
};

const getUserProfile = (req, res) => {
  const { _id, name, email, role } = req.user;
  res.json({ _id, name, email, role });
};

const createStreamTicket = (req, res) => res.json({ ticket: issueTicket() });

module.exports = { registerUser, loginUser, getUserProfile, createStreamTicket };

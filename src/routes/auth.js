const express = require("express");
const { z } = require("zod");
const rateLimit = require("express-rate-limit");
const User = require("../models/User");
const validate = require("../middleware/validate");
const { signToken, requireAuth } = require("../middleware/auth");
const HttpError = require("../utils/httpError");

const router = express.Router();

// 20 login/register attempts per 15 minutes per IP.
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false,
  message: { message: "Too many attempts, please try again in a few minutes" } });

const password = z.string().min(8, "Password must be at least 8 characters").max(100);

router.post("/register", authLimiter, validate({ body: z.object({
  name: z.string().trim().min(2).max(60),
  email: z.email().trim().toLowerCase(),
  phone: z.string().trim().regex(/^[0-9+\- ]{10,15}$/, "Invalid phone number").optional(),
  password,
}) }), async (req, res) => {
  const { name, email, phone, password: pw } = req.valid.body;
  if (await User.exists({ email })) throw new HttpError(409, "An account with this email already exists");
  const user = await User.create({ name, email, phone, password: pw });
  res.status(201).json({ token: signToken(user), user });
});

router.post("/login", authLimiter, validate({ body: z.object({
  email: z.email().trim().toLowerCase(),
  password: z.string().min(1),
}) }), async (req, res) => {
  const { email, password: pw } = req.valid.body;
  const user = await User.findOne({ email }).select("+password");
  if (!user || !(await user.checkPassword(pw))) throw new HttpError(401, "Wrong email or password");
  res.json({ token: signToken(user), user });
});

router.get("/me", requireAuth, (req, res) => res.json(req.user));

router.patch("/me", requireAuth, validate({ body: z.object({
  name: z.string().trim().min(2).max(60).optional(),
  phone: z.string().trim().regex(/^[0-9+\- ]{10,15}$/, "Invalid phone number").optional(),
  currentPassword: z.string().optional(),
  newPassword: password.optional(),
}) }), async (req, res) => {
  const { name, phone, currentPassword, newPassword } = req.valid.body;
  const user = await User.findById(req.user._id).select("+password");
  if (newPassword) {
    if (!currentPassword || !(await user.checkPassword(currentPassword))) throw new HttpError(400, "Current password is wrong");
    user.password = newPassword;
  }
  if (name) user.name = name;
  if (phone) user.phone = phone;
  await user.save();
  res.json(user);
});

module.exports = router;

const express = require("express");
const { z } = require("zod");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const { BCRYPT_ROUNDS } = User;
const validate = require("../middleware/validate");
const { signToken, requireAuth } = require("../middleware/auth");
const HttpError = require("../utils/httpError");
const { mobile } = require("../utils/phone");
const { rateKey } = require("../utils/clientIp");

const router = express.Router();

// Compared against when the email is unknown, so a wrong email takes as long
// as a wrong password (no telling which accounts exist from the timing).
const DUMMY_HASH = bcrypt.hashSync("no-such-account", BCRYPT_ROUNDS);

// 20 login/register attempts per 15 minutes per IP.
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false, keyGenerator: rateKey,
  message: { message: "Too many attempts, please try again in a few minutes" } });

// bcrypt only reads the first 72 bytes, so longer passwords are refused
// rather than silently cut short.
const password = z.string().min(8, "Password must be at least 8 characters")
  .refine((s) => Buffer.byteLength(s, "utf8") <= 72, "Password is too long (72 characters at most)");

// Per account, on top of the per-IP limit: guesses spread over many IPs
// still lock the account for a while.
const MAX_FAILED_LOGINS = 10;
const LOCK_MINUTES = 15;

router.post("/register", authLimiter, validate({ body: z.object({
  name: z.string().trim().min(2).max(60),
  email: z.email().trim().toLowerCase(),
  phone: mobile, // required: needed for delivery calls and order updates
  password,
}) }), async (req, res) => {
  const { name, email, phone, password: pw } = req.valid.body;
  if (await User.exists({ email })) throw new HttpError(409, "An account with this email already exists");
  const user = await User.create({ name, email, phone, password: pw });
  res.status(201).json({ token: signToken(user), user });
});

router.post("/login", authLimiter, validate({ body: z.object({
  email: z.email().trim().toLowerCase(),
  password: z.string().min(1).max(200),
}) }), async (req, res) => {
  const { email, password: pw } = req.valid.body;
  const user = await User.findOne({ email }).select("+password +failedLogins +lockUntil");
  if (!user) { await bcrypt.compare(pw, DUMMY_HASH); throw new HttpError(401, "Wrong email or password"); }
  if (user.lockUntil && user.lockUntil > new Date()) {
    const mins = Math.ceil((user.lockUntil - Date.now()) / 60000);
    throw new HttpError(429, `Too many wrong passwords. This account is locked for ${mins} more minute${mins === 1 ? "" : "s"}.`);
  }
  if (!(await user.checkPassword(pw))) {
    // Counted in the database in one step, so parallel guesses all count.
    const after = await User.findOneAndUpdate({ _id: user._id }, { $inc: { failedLogins: 1 } }, { returnDocument: "after", projection: { failedLogins: 1 } });
    if (after.failedLogins >= MAX_FAILED_LOGINS) {
      await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0, lockUntil: new Date(Date.now() + LOCK_MINUTES * 60000) } });
      throw new HttpError(429, `Too many wrong passwords. This account is locked for ${LOCK_MINUTES} minutes.`);
    }
    throw new HttpError(401, "Wrong email or password");
  }
  if (user.failedLogins || user.lockUntil) { user.failedLogins = 0; user.lockUntil = undefined; }
  if (user.needsRehash()) user.password = pw; // upgraded to the stronger hash on save
  if (user.isModified()) await user.save();
  res.json({ token: signToken(user), user });
});

router.get("/me", requireAuth, (req, res) => res.json(req.user));

router.patch("/me", requireAuth, validate({ body: z.object({
  name: z.string().trim().min(2).max(60).optional(),
  phone: mobile.optional(), // can be changed, not removed
  currentPassword: z.string().optional(),
  newPassword: password.optional(),
}) }), async (req, res) => {
  const { name, phone, currentPassword, newPassword } = req.valid.body;
  const user = await User.findById(req.user._id).select("+password");
  if (newPassword) {
    if (!currentPassword || !(await user.checkPassword(currentPassword))) throw new HttpError(400, "Current password is wrong");
    user.password = newPassword;
    user.tokenVersion = (user.tokenVersion || 0) + 1; // signs out other devices
  }
  if (name) user.name = name;
  if (phone) user.phone = phone;
  await user.save();
  // A new password ends every other session; this device gets a fresh token.
  res.json(newPassword ? { ...user.toJSON(), token: signToken(user) } : user);
});

module.exports = router;

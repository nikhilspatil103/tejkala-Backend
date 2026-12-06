const jwt = require("jsonwebtoken");
const config = require("../config");
const User = require("../models/User");
const HttpError = require("../utils/httpError");

function signToken(user) {
  // v = the account's token version: bumping it signs out every old session.
  return jwt.sign({ sub: String(user._id), role: user.role, v: user.tokenVersion || 0 }, config.jwtSecret, { algorithm: "HS256", expiresIn: user.role === "admin" ? config.adminJwtExpiresIn : config.jwtExpiresIn });
}

// Requires "Authorization: Bearer <token>". Sets req.user.
async function requireAuth(req, res, next) {
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) throw new HttpError(401, "Please log in");
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"] });
  } catch {
    throw new HttpError(401, "Session expired, please log in again");
  }
  const user = await User.findById(payload.sub);
  if (!user) throw new HttpError(401, "Account not found");
  if ((payload.v || 0) !== (user.tokenVersion || 0)) throw new HttpError(401, "Session expired, please log in again");
  req.user = user;
  next();
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== "admin") throw new HttpError(403, "Admins only");
  next();
}

module.exports = { signToken, requireAuth, requireAdmin };

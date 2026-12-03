require("dotenv").config();

const env = process.env.NODE_ENV || "development";
const isProd = env === "production";

const config = {
  env,
  isProd,
  port: Number(process.env.PORT) || 5050,
  mongoUri: process.env.MONGODB_URI || "",
  jwtSecret: process.env.JWT_SECRET || (isProd ? "" : "dev-only-secret-change-me"),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  corsOrigins: (process.env.CORS_ORIGIN || "")
    .split(",")
    .map((s) => s.trim().replace(/\/$/, ""))
    .filter(Boolean),
  // Shop rules (match the storefront's cart page)
  freeShippingAt: Number(process.env.FREE_SHIPPING_AT) || 999,
  shippingFee: Number(process.env.SHIPPING_FEE) || 99,
};

if (isProd) {
  const missing = [];
  if (!config.mongoUri) missing.push("MONGODB_URI");
  if (!config.jwtSecret || config.jwtSecret.length < 32) missing.push("JWT_SECRET (32+ chars)");
  if (missing.length) {
    console.error(`Missing required environment variables: ${missing.join(", ")}`);
    process.exit(1);
  }
}

module.exports = config;

require("dotenv").config();

const env = process.env.NODE_ENV || "development";
const isProd = env === "production";

const config = {
  env,
  isProd,
  port: Number(process.env.PORT) || 5050,
  // Tests never touch a real database: they always get a throwaway in-memory one.
  mongoUri: env === "test" ? "" : process.env.MONGODB_URI || "",
  // The built-in secret is only for the throwaway in-memory database.
  jwtSecret: process.env.JWT_SECRET || (isProd || process.env.MONGODB_URI ? "" : "dev-only-secret-change-me"),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  // Admin sessions are shorter: a stolen admin login is worth far more.
  adminJwtExpiresIn: process.env.ADMIN_JWT_EXPIRES_IN || "12h",
  corsOrigins: (process.env.CORS_ORIGIN || "")
    .split(",")
    .map((s) => s.trim().replace(/\/$/, ""))
    .filter(Boolean),
  // Shop rules (match the storefront's cart page)
  freeShippingAt: Number(process.env.FREE_SHIPPING_AT) || 999,
  shippingFee: Number(process.env.SHIPPING_FEE) || 99,
  lowStockAt: Number(process.env.LOW_STOCK_AT) || 5,
  returnDays: Number(process.env.RETURN_DAYS) || 7,
  // Unconfirmed cash-on-delivery orders one account may have open at once
  // (stops fake orders from holding all the stock).
  maxOpenOrders: Number(process.env.MAX_OPEN_ORDERS) || 3,

  // Printed on GST invoices. Prices on the site include GST.
  business: {
    name: process.env.BUSINESS_NAME || "Tejokaya Jewels",
    gstin: process.env.BUSINESS_GSTIN || "",
    address: process.env.BUSINESS_ADDRESS || "",
    state: process.env.BUSINESS_STATE || "Maharashtra",
    email: process.env.BUSINESS_EMAIL || "",
    phone: process.env.BUSINESS_PHONE || "",
    gstRate: Number(process.env.GST_RATE ?? 3), // % — imitation jewellery (HSN 7117)
    hsn: process.env.HSN_CODE || "7117",
  },

  // Product photo uploads (optional). Without these, paste image links instead.
  // Trimmed: a space or line break pasted along with a key breaks every signature.
  cloudinary: {
    cloudName: (process.env.CLOUDINARY_CLOUD_NAME || "").trim(),
    apiKey: (process.env.CLOUDINARY_API_KEY || "").trim(),
    apiSecret: (process.env.CLOUDINARY_API_SECRET || "").trim(),
    folder: (process.env.CLOUDINARY_FOLDER || "tejokaya/products").trim(),
    // sha1 is Cloudinary's default; set "sha256" if the account is switched to it.
    signatureAlgorithm: (process.env.CLOUDINARY_SIGNATURE_ALGORITHM || "sha1").trim().toLowerCase() === "sha256" ? "sha256" : "sha1",
  },

  // Courier booking through Shiprocket (optional). Without these, enter the
  // courier and tracking number by hand.
  shiprocket: {
    email: process.env.SHIPROCKET_EMAIL || "",
    password: process.env.SHIPROCKET_PASSWORD || "",
    pickupLocation: process.env.SHIPROCKET_PICKUP_LOCATION || "Primary",
    baseUrl: process.env.SHIPROCKET_BASE_URL || "https://apiv2.shiprocket.in/v1/external",
    // Default parcel: kg and cm
    weight: Number(process.env.PARCEL_WEIGHT_KG) || 0.2,
    length: Number(process.env.PARCEL_LENGTH_CM) || 15,
    breadth: Number(process.env.PARCEL_BREADTH_CM) || 12,
    height: Number(process.env.PARCEL_HEIGHT_CM) || 5,
  },
};
config.cloudinary.enabled = Boolean(config.cloudinary.cloudName && config.cloudinary.apiKey && config.cloudinary.apiSecret);
config.shiprocket.enabled = Boolean(config.shiprocket.email && config.shiprocket.password);

const missing = [];
if (isProd && !config.mongoUri) missing.push("MONGODB_URI");
if (config.env !== "test" && (!config.jwtSecret || (config.mongoUri && config.jwtSecret.length < 32))) missing.push("JWT_SECRET (32+ chars)");
if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(", ")}`);
  process.exit(1);
}
if (isProd && !config.corsOrigins.length) {
  console.warn("CORS_ORIGIN is not set: browsers on other sites are blocked. Set it to your storefront URL(s), comma-separated.");
}

module.exports = config;

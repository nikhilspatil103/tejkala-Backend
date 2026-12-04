const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const mongoose = require("mongoose");
const config = require("./config");
const { notFound, errorHandler } = require("./middleware/errors");

const app = express();

app.set("trust proxy", 1); // Render sits behind a proxy: needed for correct client IPs
app.disable("x-powered-by");
app.use(helmet());
app.use(cors({
  // Only the storefront may call the API from a browser. Without CORS_ORIGIN,
  // production allows no other site; development allows any (local testing).
  origin: config.corsOrigins.length ? config.corsOrigins : !config.isProd,
  exposedHeaders: ["X-Total-Count"],
}));
app.use(express.json({ limit: "100kb" }));
if (config.env !== "test") app.use(morgan(config.isProd ? "combined" : "dev"));
app.use("/api", rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: "draft-8", legacyHeaders: false }));

app.get("/", (req, res) => res.json({ message: "Tejokaya Jewellery API running", docs: "/api" }));
app.get("/api", (req, res) => res.json({
  endpoints: [
    "GET  /api/health",
    "GET  /api/products?category=&material=&minPrice=&maxPrice=&q=&sort=&page=&limit=",
    "GET  /api/products/:id",
    "GET  /api/categories",
    "POST /api/auth/register | POST /api/auth/login | GET/PATCH /api/auth/me",
    "GET/PUT/DELETE /api/cart | POST /api/cart/items | PATCH/DELETE /api/cart/items/:productId",
    "GET /api/wishlist | POST/DELETE /api/wishlist/:productId",
    "GET/POST /api/addresses | PATCH/DELETE /api/addresses/:id",
    "GET/POST /api/orders | GET /api/orders/:id | POST /api/orders/:id/cancel",
    "Admin: POST /api/admin/products | PATCH/DELETE /api/admin/products/:id | GET /api/admin/orders | PATCH /api/admin/orders/:id | GET /api/admin/stats",
  ],
}));
app.get("/api/health", (req, res) => {
  const db = mongoose.connection.readyState === 1 ? "up" : "down";
  res.status(db === "up" ? 200 : 503).json({ status: db === "up" ? "ok" : "degraded", db, uptime: Math.round(process.uptime()) });
});

app.use("/api/products", require("./routes/products"));
app.use("/api/categories", require("./routes/categories"));
app.use("/api/auth", require("./routes/auth"));
app.use("/api/cart", require("./routes/cart"));
app.use("/api/wishlist", require("./routes/wishlist"));
app.use("/api/addresses", require("./routes/addresses"));
app.use("/api/orders", require("./routes/orders"));
app.use("/api/admin", require("./routes/admin"));

app.use(notFound);
app.use(errorHandler);

module.exports = app;

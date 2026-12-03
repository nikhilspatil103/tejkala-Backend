const express = require("express");
const { z } = require("zod");
const Product = require("../models/Product");
const Order = require("../models/Order");
const User = require("../models/User");
const validate = require("../middleware/validate");
const { requireAuth, requireAdmin } = require("../middleware/auth");
const { releaseStock } = require("../utils/stock");
const HttpError = require("../utils/httpError");

const router = express.Router();
router.use(requireAuth, requireAdmin);

const url = z.url();
const productBody = z.object({
  name: z.string().trim().min(2).max(120),
  category: z.enum(Product.CATEGORIES),
  material: z.enum(Product.MATERIALS),
  weight: z.string().trim().max(20).optional(),
  price: z.number().int().min(0),
  mrp: z.number().int().min(0).optional(),
  image: url,
  images: z.array(url).max(10).optional(),
  stock: z.number().int().min(0).optional(),
  inStock: z.boolean().optional(),
  description: z.string().trim().max(2000).optional(),
  badge: z.string().trim().max(20).nullable().optional(),
});
const productId = z.object({ id: z.coerce.number().int().positive() });
const orderId = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/, "Invalid id") });

/* ── Products ── */
router.post("/products", validate({ body: productBody }), async (req, res) => {
  const last = await Product.findOne().sort({ id: -1 }).select("id");
  const body = req.valid.body;
  const product = await Product.create({
    ...body,
    id: (last?.id || 0) + 1,
    images: body.images?.length ? body.images : [body.image],
    inStock: body.inStock ?? (body.stock ?? 50) > 0,
  });
  res.status(201).json(product);
});

router.patch("/products/:id", validate({ params: productId, body: productBody.partial() }), async (req, res) => {
  const product = await Product.findOneAndUpdate({ id: req.valid.params.id }, { $set: req.valid.body }, { returnDocument: "after", runValidators: true });
  if (!product) throw new HttpError(404, "Product not found");
  res.json(product);
});

router.delete("/products/:id", validate({ params: productId }), async (req, res) => {
  const r = await Product.deleteOne({ id: req.valid.params.id });
  if (!r.deletedCount) throw new HttpError(404, "Product not found");
  res.status(204).end();
});

/* ── Orders ── */
router.get("/orders", validate({ query: z.object({
  status: z.enum(Order.STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}) }), async (req, res) => {
  const { status, page, limit } = req.valid.query;
  const filter = status ? { status } : {};
  const [orders, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate("user", "name email phone"),
    Order.countDocuments(filter),
  ]);
  res.set("X-Total-Count", String(total));
  res.json(orders);
});

router.patch("/orders/:id", validate({ params: orderId, body: z.object({
  status: z.enum(Order.STATUSES).optional(),
  paymentStatus: z.enum(["pending", "paid", "failed", "refunded"]).optional(),
}) }), async (req, res) => {
  const order = await Order.findById(req.valid.params.id);
  if (!order) throw new HttpError(404, "Order not found");
  const { status, paymentStatus } = req.valid.body;
  if (status === "cancelled" && order.status !== "cancelled") await releaseStock(order.items);
  if (status) order.status = status;
  if (paymentStatus) order.paymentStatus = paymentStatus;
  await order.save();
  res.json(order);
});

/* ── Dashboard numbers ── */
router.get("/stats", async (req, res) => {
  const [products, outOfStock, customers, orders, revenue] = await Promise.all([
    Product.countDocuments(),
    Product.countDocuments({ inStock: false }),
    User.countDocuments({ role: "customer" }),
    Order.countDocuments(),
    Order.aggregate([{ $match: { status: { $ne: "cancelled" } } }, { $group: { _id: null, total: { $sum: "$total" } } }]),
  ]);
  res.json({ products, outOfStock, customers, orders, revenue: revenue[0]?.total || 0 });
});

module.exports = router;

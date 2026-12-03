const express = require("express");
const { z } = require("zod");
const Product = require("../models/Product");
const Order = require("../models/Order");
const User = require("../models/User");
const StockMovement = require("../models/StockMovement");
const validate = require("../middleware/validate");
const { requireAuth, requireAdmin } = require("../middleware/auth");
const { releaseStock, adjustStock } = require("../utils/stock");
const { ensureInvoiceNumber, buildInvoice } = require("../utils/invoice");
const { uploadSignature } = require("../utils/cloudinary");
const shiprocket = require("../utils/shiprocket");
const config = require("../config");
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
const who = (req) => req.user.email;

/* ── What's switched on (the panel shows or hides features) ── */
router.get("/config", (req, res) => {
  const b = config.business;
  res.json({
    uploads: config.cloudinary.enabled,
    shiprocket: config.shiprocket.enabled,
    invoiceReady: Boolean(b.gstin && b.address),
    business: { name: b.name, state: b.state, gstRate: b.gstRate },
    lowStockAt: config.lowStockAt,
    returnDays: config.returnDays,
  });
});

router.get("/uploads/signature", (req, res) => {
  if (!config.cloudinary.enabled) throw new HttpError(400, "Photo upload isn't set up — add the CLOUDINARY_* settings");
  res.json(uploadSignature());
});

/* ── Products ── */
router.post("/products", validate({ body: productBody }), async (req, res) => {
  const last = await Product.findOne().sort({ id: -1 }).select("id");
  const body = req.valid.body;
  const stock = body.stock ?? 50;
  const product = await Product.create({
    ...body,
    stock,
    id: (last?.id || 0) + 1,
    images: body.images?.length ? body.images : [body.image],
    inStock: (body.inStock ?? true) && stock > 0, // nothing to sell = sold out
  });
  await StockMovement.create({ productId: product.id, productName: product.name, change: stock, stockAfter: stock, reason: "initial", by: who(req) });
  res.status(201).json(product);
});

router.patch("/products/:id", validate({ params: productId, body: productBody.partial() }), async (req, res) => {
  const { stock, ...rest } = req.valid.body;
  if (rest.inStock === true) {
    const current = await Product.findOne({ id: req.valid.params.id }).select("stock");
    if (current && (stock ?? current.stock) <= 0) throw new HttpError(400, "This piece has 0 in stock — add stock in Inventory and it goes back on sale");
  }
  // Stock changes go through the ledger so they show in the history.
  if (stock != null) await adjustStock(req.valid.params.id, { set: stock, reason: "adjust", by: who(req), note: "edited in product form" });
  const product = Object.keys(rest).length
    ? await Product.findOneAndUpdate({ id: req.valid.params.id }, { $set: rest }, { returnDocument: "after", runValidators: true })
    : await Product.findOne({ id: req.valid.params.id });
  if (!product) throw new HttpError(404, "Product not found");
  res.json(product);
});

router.delete("/products/:id", validate({ params: productId }), async (req, res) => {
  const r = await Product.deleteOne({ id: req.valid.params.id });
  if (!r.deletedCount) throw new HttpError(404, "Product not found");
  res.status(204).end();
});

/* ── Inventory ── */
router.post("/products/:id/stock", validate({ params: productId, body: z.object({
  change: z.number().int().refine((n) => n !== 0, "Change can't be 0").optional(),
  set: z.number().int().min(0).optional(),
  reason: z.enum(["restock", "adjust", "damaged", "return"]),
  note: z.string().trim().max(200).optional(),
}).refine((b) => (b.change != null) !== (b.set != null), "Give either change or set") }), async (req, res) => {
  res.json(await adjustStock(req.valid.params.id, { ...req.valid.body, by: who(req) }));
});

router.get("/stock/low", async (req, res) => {
  res.json(await Product.find({ stock: { $lte: config.lowStockAt } }).sort({ stock: 1, id: 1 }));
});

router.get("/stock/movements", validate({ query: z.object({
  productId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
}) }), async (req, res) => {
  const { productId: pid, limit } = req.valid.query;
  res.json(await StockMovement.find(pid ? { productId: pid } : {}).sort({ createdAt: -1 }).limit(limit));
});

/* ── Orders ── */
router.get("/orders", validate({ query: z.object({
  status: z.enum(Order.STATUSES).optional(),
  return: z.enum([...Order.RETURN_STATUSES, "any"]).optional(),
  q: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}) }), async (req, res) => {
  const { status, return: ret, q, page, limit } = req.valid.query;
  const filter = {};
  if (status) filter.status = status;
  if (ret === "any") filter["return.status"] = { $exists: true };
  else if (ret) filter["return.status"] = ret;
  if (q) filter.$or = [{ orderNumber: { $regex: q.replace(/[^\w-]/g, ""), $options: "i" } }, { "address.phone": { $regex: q.replace(/\D/g, "") || "^$" } }];
  const [orders, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate("user", "name email phone"),
    Order.countDocuments(filter),
  ]);
  res.set("X-Total-Count", String(total));
  res.json(orders);
});

const loadOrder = async (id) => {
  const order = await Order.findById(id).populate("user", "name email phone");
  if (!order) throw new HttpError(404, "Order not found");
  return order;
};

router.patch("/orders/:id", validate({ params: orderId, body: z.object({
  status: z.enum(Order.STATUSES).optional(),
  paymentStatus: z.enum(["pending", "paid", "failed", "refunded"]).optional(),
  note: z.string().trim().max(200).optional(),
}) }), async (req, res) => {
  const order = await loadOrder(req.valid.params.id);
  const { status, paymentStatus, note } = req.valid.body;
  if (order.status === "cancelled" && status && status !== "cancelled") throw new HttpError(409, "A cancelled order can't be reopened");
  if (status === "cancelled" && order.status !== "cancelled") {
    if (order.status === "delivered") throw new HttpError(409, "Delivered orders are handled as returns, not cancellations");
    await releaseStock(order.items, { reason: "cancel", order, by: who(req) });
  }
  if (status) order.setStatus(status, who(req), note);
  if (paymentStatus) order.paymentStatus = paymentStatus;
  await order.save();
  res.json(order);
});

/* Ship: book through Shiprocket, or record a courier + tracking number by hand. */
router.post("/orders/:id/ship", validate({ params: orderId, body: z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("manual"), courier: z.string().trim().min(2).max(60), awb: z.string().trim().min(4).max(40), trackingUrl: z.url().optional() }),
  z.object({ mode: z.literal("shiprocket"), weight: z.number().positive().max(30).optional(), length: z.number().positive().optional(),
    breadth: z.number().positive().optional(), height: z.number().positive().optional(), courierId: z.number().int().optional() }),
]) }), async (req, res) => {
  const order = await loadOrder(req.valid.params.id);
  if (!["pending", "confirmed"].includes(order.status)) throw new HttpError(409, `Order is already ${order.status}`);
  if (order.shipment?.awb) throw new HttpError(409, "This order already has a tracking number");
  const { mode, ...opts } = req.valid.body;

  order.shipment = mode === "manual"
    ? { provider: "manual", courier: opts.courier, awb: opts.awb, trackingUrl: opts.trackingUrl, lastStatus: "Handed to courier" }
    : await shiprocket.shipOrder(order, order.user, opts);

  if (order.shipment.awb) order.setStatus("shipped", who(req), `${order.shipment.courier || "Courier"} · AWB ${order.shipment.awb}`);
  else if (order.status === "pending") order.setStatus("confirmed", who(req));
  await order.save();
  res.json(order);
});

router.post("/orders/:id/label", validate({ params: orderId }), async (req, res) => {
  const order = await loadOrder(req.valid.params.id);
  if (order.shipment?.provider !== "shiprocket" || !order.shipment.shipmentId) throw new HttpError(400, "Labels come from Shiprocket shipments");
  order.shipment.labelUrl = await shiprocket.label(order.shipment.shipmentId);
  await order.save();
  res.json(order);
});

router.post("/orders/:id/track", validate({ params: orderId }), async (req, res) => {
  const order = await loadOrder(req.valid.params.id);
  if (!order.shipment?.awb || order.shipment.provider !== "shiprocket") throw new HttpError(400, "Live tracking works for Shiprocket shipments");
  const t = await shiprocket.track(order.shipment.awb);
  order.shipment.lastStatus = t.status || order.shipment.lastStatus;
  order.shipment.lastSyncedAt = new Date();
  if (t.delivered && order.status === "shipped") order.setStatus("delivered", "courier");
  await order.save();
  res.json({ order, events: t.events });
});

router.get("/orders/:id/invoice", validate({ params: orderId }), async (req, res) => {
  const order = await loadOrder(req.valid.params.id);
  if (order.status === "cancelled") throw new HttpError(409, "Cancelled orders have no invoice");
  await ensureInvoiceNumber(order);
  res.json(buildInvoice(order, order.user));
});

/* Returns: requested → approved | rejected; approved → received (stock back) → refunded. */
const NEXT = { requested: ["approved", "rejected"], approved: ["received", "rejected"], received: ["refunded"], rejected: [], refunded: [] };
router.patch("/orders/:id/return", validate({ params: orderId, body: z.object({
  status: z.enum(["approved", "rejected", "received", "refunded"]),
  adminNote: z.string().trim().max(300).optional(),
  refundAmount: z.number().min(0).optional(),
  restock: z.boolean().default(true), // set false for damaged returns that can't be resold
}) }), async (req, res) => {
  const order = await loadOrder(req.valid.params.id);
  const r = order.return;
  if (!r?.status) throw new HttpError(404, "No return on this order");
  const { status, adminNote, refundAmount, restock } = req.valid.body;
  if (!NEXT[r.status].includes(status)) throw new HttpError(409, `A ${r.status} return can't become ${status}`);
  if (refundAmount != null && refundAmount > order.total) throw new HttpError(400, "Refund can't be more than the order total");

  if (status === "received" && restock && !r.restocked) {
    await releaseStock(order.items, { reason: "return", order, by: who(req) });
    r.restocked = true;
  }
  if (status === "refunded") {
    r.refundAmount = refundAmount ?? order.total;
    order.paymentStatus = "refunded";
  }
  r.status = status;
  if (adminNote) r.adminNote = adminNote;
  r.updatedAt = new Date();
  order.history.push({ status: `return-${status}`, by: who(req), note: adminNote });
  await order.save();
  res.json(order);
});

/* ── Dashboard numbers ── */
router.get("/stats", async (req, res) => {
  const [products, outOfStock, lowStock, customers, orders, toConfirm, toShip, returns, revenue] = await Promise.all([
    Product.countDocuments(),
    Product.countDocuments({ inStock: false }),
    Product.countDocuments({ stock: { $lte: config.lowStockAt } }),
    User.countDocuments({ role: "customer" }),
    Order.countDocuments(),
    Order.countDocuments({ status: "pending" }),
    Order.countDocuments({ status: "confirmed" }),
    Order.countDocuments({ "return.status": { $in: ["requested", "approved", "received"] } }),
    Order.aggregate([
      { $match: { status: { $ne: "cancelled" }, paymentStatus: { $ne: "refunded" } } },
      { $group: { _id: null, total: { $sum: "$total" } } },
    ]),
  ]);
  res.json({ products, outOfStock, lowStock, customers, orders, toConfirm, toShip, returns, revenue: revenue[0]?.total || 0, lowStockAt: config.lowStockAt });
});

module.exports = router;

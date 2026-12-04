const express = require("express");
const crypto = require("crypto");
const mongoose = require("mongoose");
const { z } = require("zod");
const Order = require("../models/Order");
const validate = require("../middleware/validate");
const { requireAuth } = require("../middleware/auth");
const { priceItems } = require("../utils/pricing");
const { reserveStock, releaseStock } = require("../utils/stock");
const { ensureInvoiceNumber, buildInvoice } = require("../utils/invoice");
const shiprocket = require("../utils/shiprocket");
const { addressSchema } = require("./addresses");
const config = require("../config");
const HttpError = require("../utils/httpError");

const router = express.Router();
router.use(requireAuth);

const newOrderNumber = () => {
  const d = new Date();
  const ymd = `${d.getFullYear() % 100}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  return `TJ${ymd}-${crypto.randomInt(100000, 999999)}`;
};

const RETURN_REASONS = ["damaged", "wrong-item", "not-as-described", "quality", "changed-mind", "other"];

const createBody = z.object({
  // Leave items out to order everything in the saved cart.
  items: z.array(z.object({ productId: z.coerce.number().int().positive(), qty: z.coerce.number().int().min(1).max(20) })).min(1).max(50).optional(),
  addressId: z.string().regex(/^[a-f0-9]{24}$/).optional(),
  address: addressSchema.omit({ isDefault: true }).optional(),
  paymentMethod: z.enum(["cod"]).default("cod"), // "online" arrives with Razorpay
  notes: z.string().trim().max(300).optional(),
}).refine((b) => b.address || b.addressId, { message: "Give an address or an addressId", path: ["address"] });

// POST /api/orders — prices come from the database, never from the request.
router.post("/", validate({ body: createBody }), async (req, res) => {
  const { items: given, addressId, address: inline, paymentMethod, notes } = req.valid.body;
  const fromCart = !given;
  const items = given || req.user.cart.map(({ productId, qty }) => ({ productId, qty }));
  if (!items.length) throw new HttpError(400, "Your cart is empty");
  const open = await Order.countDocuments({ user: req.user._id, status: "pending" });
  if (open >= config.maxOpenOrders) {
    throw new HttpError(429, `You already have ${open} orders waiting for confirmation. Please wait for them to be confirmed, or contact us.`);
  }

  let address = inline;
  if (addressId) {
    const saved = req.user.addresses.id(addressId);
    if (!saved) throw new HttpError(404, "Address not found");
    const { name, phone, line1, line2, city, state, pincode } = saved;
    address = { name, phone, line1, line2, city, state, pincode };
  }

  const priced = await priceItems(items);
  const ref = { _id: new mongoose.Types.ObjectId(), orderNumber: newOrderNumber() };
  await reserveStock(priced.items, { order: ref, by: req.user.email });
  let order;
  try {
    order = await Order.create({ ...ref, user: req.user._id, ...priced, address, paymentMethod, notes });
  } catch (e) {
    await releaseStock(priced.items, { reason: "cancel", order: ref, by: "system", note: "order failed" });
    throw e;
  }

  if (fromCart) {
    req.user.cart = [];
    await req.user.save();
  }
  res.status(201).json(order);
});

router.get("/", async (req, res) => {
  res.json(await Order.find({ user: req.user._id }).sort({ createdAt: -1 }));
});

const idParam = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/, "Invalid id") });
const mine = async (req) => {
  const order = await Order.findOne({ _id: req.valid.params.id, user: req.user._id });
  if (!order) throw new HttpError(404, "Order not found");
  return order;
};

router.get("/:id", validate({ params: idParam }), async (req, res) => res.json(await mine(req)));

// Customers can cancel until the order ships.
router.post("/:id/cancel", validate({ params: idParam }), async (req, res) => {
  await mine(req); // 404 if it isn't this customer's
  // One atomic step, so two quick cancel clicks can't put the stock back twice.
  const order = await Order.findOneAndUpdate(
    { _id: req.valid.params.id, user: req.user._id, status: { $in: ["pending", "confirmed"] } },
    { $set: { status: "cancelled" }, $push: { history: { status: "cancelled", by: "customer", at: new Date() } } },
    { returnDocument: "after" }
  );
  if (!order) throw new HttpError(409, "This order can no longer be cancelled");
  await releaseStock(order.items, { reason: "cancel", order, by: req.user.email });
  res.json(order);
});

/* GST invoice — available once the order is confirmed. */
router.get("/:id/invoice", validate({ params: idParam }), async (req, res) => {
  const order = await mine(req);
  if (!["confirmed", "shipped", "delivered"].includes(order.status)) throw new HttpError(409, "The invoice is ready once your order is confirmed");
  await ensureInvoiceNumber(order);
  res.json(buildInvoice(order, req.user));
});

/* Live courier tracking. */
router.get("/:id/tracking", validate({ params: idParam }), async (req, res) => {
  const order = await mine(req);
  const s = order.shipment;
  if (!s?.awb) return res.json({ shipment: s || null, events: [] });
  if (s.provider !== "shiprocket" || !config.shiprocket.enabled) return res.json({ shipment: s, events: [] });
  try {
    const t = await shiprocket.track(s.awb);
    order.shipment.lastStatus = t.status || s.lastStatus;
    order.shipment.lastSyncedAt = new Date();
    if (t.delivered && order.status === "shipped") order.setStatus("delivered", "courier");
    await order.save();
    res.json({ shipment: order.shipment, status: order.status, events: t.events });
  } catch {
    res.json({ shipment: s, events: [] }); // tracking is best-effort
  }
});

/* Return request: within RETURN_DAYS of delivery. */
router.post("/:id/return", validate({ params: idParam, body: z.object({
  reason: z.enum(RETURN_REASONS),
  note: z.string().trim().max(500).optional(),
}) }), async (req, res) => {
  const order = await mine(req);
  if (order.status !== "delivered" || !order.deliveredAt) throw new HttpError(409, "Returns open once the order is delivered");
  if (order.return?.status) throw new HttpError(409, "A return was already requested for this order");
  const days = (Date.now() - order.deliveredAt.getTime()) / 86400000;
  if (days > config.returnDays) throw new HttpError(409, `Returns are accepted within ${config.returnDays} days of delivery`);
  const now = new Date();
  order.return = { status: "requested", reason: req.valid.body.reason, note: req.valid.body.note, requestedAt: now, updatedAt: now };
  order.history.push({ status: "return-requested", by: "customer", note: req.valid.body.reason });
  await order.save();
  res.status(201).json(order);
});

module.exports = router;
module.exports.RETURN_REASONS = RETURN_REASONS;

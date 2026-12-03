const express = require("express");
const crypto = require("crypto");
const { z } = require("zod");
const Order = require("../models/Order");
const validate = require("../middleware/validate");
const { requireAuth } = require("../middleware/auth");
const { priceItems } = require("../utils/pricing");
const { reserveStock, releaseStock } = require("../utils/stock");
const { addressSchema } = require("./addresses");
const HttpError = require("../utils/httpError");

const router = express.Router();
router.use(requireAuth);

const newOrderNumber = () => {
  const d = new Date();
  const ymd = `${d.getFullYear() % 100}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  return `TJ${ymd}-${crypto.randomInt(100000, 999999)}`;
};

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

  let address = inline;
  if (addressId) {
    const saved = req.user.addresses.id(addressId);
    if (!saved) throw new HttpError(404, "Address not found");
    const { name, phone, line1, line2, city, state, pincode } = saved;
    address = { name, phone, line1, line2, city, state, pincode };
  }

  const priced = await priceItems(items);
  await reserveStock(priced.items);
  let order;
  try {
    order = await Order.create({ orderNumber: newOrderNumber(), user: req.user._id, ...priced, address, paymentMethod, notes });
  } catch (e) {
    await releaseStock(priced.items);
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

router.get("/:id", validate({ params: idParam }), async (req, res) => {
  const order = await Order.findOne({ _id: req.valid.params.id, user: req.user._id });
  if (!order) throw new HttpError(404, "Order not found");
  res.json(order);
});

// Customers can cancel until the order ships.
router.post("/:id/cancel", validate({ params: idParam }), async (req, res) => {
  const order = await Order.findOneAndUpdate(
    { _id: req.valid.params.id, user: req.user._id, status: { $in: ["pending", "confirmed"] } },
    { $set: { status: "cancelled" } },
    { returnDocument: "after" }
  );
  if (!order) throw new HttpError(409, "This order can no longer be cancelled");
  await releaseStock(order.items);
  res.json(order);
});

module.exports = router;

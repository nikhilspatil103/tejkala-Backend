const express = require("express");
const { z } = require("zod");
const Product = require("../models/Product");
const { hiddenSlugs } = require("../models/Collection");
const validate = require("../middleware/validate");
const { requireAuth } = require("../middleware/auth");
const config = require("../config");
const HttpError = require("../utils/httpError");

const router = express.Router();
router.use(requireAuth);

const item = z.object({ productId: z.coerce.number().int().positive(), qty: z.coerce.number().int().min(1).max(20) });
const idParam = z.object({ productId: z.coerce.number().int().positive() });

// The saved cart with live product details and totals. Products that were
// removed from the shop are dropped.
async function cartView(user) {
  const products = await Product.find({ id: { $in: user.cart.map((i) => i.productId) } });
  const byId = new Map(products.map((p) => [p.id, p]));
  const hidden = await hiddenSlugs();
  // Pieces from a switched-off collection stay in the cart but read as sold out.
  const items = user.cart.filter((i) => byId.has(i.productId)).map((i) => {
    const product = byId.get(i.productId).toJSON();
    if (hidden.includes(product.category)) product.inStock = false;
    return { product, qty: i.qty };
  });
  const subtotal = items.filter((i) => i.product.inStock).reduce((s, i) => s + i.product.price * i.qty, 0);
  const shipping = subtotal === 0 || subtotal >= config.freeShippingAt ? 0 : config.shippingFee;
  return { items, count: items.reduce((s, i) => s + i.qty, 0), subtotal, shipping, total: subtotal + shipping };
}

async function assertProduct(productId) {
  const p = await Product.findOne({ id: productId }).select("category");
  if (!p || (await hiddenSlugs()).includes(p.category)) throw new HttpError(404, "Product not found");
}

router.get("/", async (req, res) => res.json(await cartView(req.user)));

/* PUT /api/cart — replace the cart, e.g. to sync the browser's cart at login.
   With ?merge=true the given items are added to what is already saved. */
router.put("/", validate({ body: z.object({ items: z.array(item).max(50) }), query: z.object({ merge: z.enum(["true", "false"]).optional() }) }), async (req, res) => {
  const merge = req.valid.query.merge === "true";
  const map = new Map(merge ? req.user.cart.map((i) => [i.productId, i.qty]) : []);
  for (const { productId, qty } of req.valid.body.items) map.set(productId, Math.min(20, (merge ? map.get(productId) || 0 : 0) + qty));
  const existing = new Set((await Product.find({ id: { $in: [...map.keys()] } }, { id: 1 })).map((p) => p.id));
  req.user.cart = [...map].filter(([id]) => existing.has(id)).map(([productId, qty]) => ({ productId, qty }));
  await req.user.save();
  res.json(await cartView(req.user));
});

router.post("/items", validate({ body: item.partial({ qty: true }) }), async (req, res) => {
  const { productId, qty = 1 } = req.valid.body;
  await assertProduct(productId);
  const line = req.user.cart.find((i) => i.productId === productId);
  if (line) line.qty = Math.min(20, line.qty + qty);
  else req.user.cart.push({ productId, qty });
  await req.user.save();
  res.status(201).json(await cartView(req.user));
});

router.patch("/items/:productId", validate({ params: idParam, body: z.object({ qty: item.shape.qty }) }), async (req, res) => {
  const line = req.user.cart.find((i) => i.productId === req.valid.params.productId);
  if (!line) throw new HttpError(404, "That piece is not in your cart");
  line.qty = req.valid.body.qty;
  await req.user.save();
  res.json(await cartView(req.user));
});

router.delete("/items/:productId", validate({ params: idParam }), async (req, res) => {
  req.user.cart = req.user.cart.filter((i) => i.productId !== req.valid.params.productId);
  await req.user.save();
  res.json(await cartView(req.user));
});

router.delete("/", async (req, res) => {
  req.user.cart = [];
  await req.user.save();
  res.json(await cartView(req.user));
});

module.exports = router;
module.exports.cartView = cartView;

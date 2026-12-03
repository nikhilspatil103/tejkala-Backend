const express = require("express");
const { z } = require("zod");
const Product = require("../models/Product");
const { hiddenSlugs } = require("../models/Collection");
const validate = require("../middleware/validate");
const { requireAuth } = require("../middleware/auth");
const HttpError = require("../utils/httpError");

const router = express.Router();
router.use(requireAuth);

const idParam = z.object({ productId: z.coerce.number().int().positive() });
const view = async (user) => Product.find({ id: { $in: user.wishlist }, category: { $nin: await hiddenSlugs() } }).sort({ id: 1 });

router.get("/", async (req, res) => res.json(await view(req.user)));

router.post("/:productId", validate({ params: idParam }), async (req, res) => {
  const { productId } = req.valid.params;
  if (!(await Product.exists({ id: productId, category: { $nin: await hiddenSlugs() } }))) throw new HttpError(404, "Product not found");
  if (!req.user.wishlist.includes(productId)) req.user.wishlist.push(productId);
  await req.user.save();
  res.status(201).json(await view(req.user));
});

router.delete("/:productId", validate({ params: idParam }), async (req, res) => {
  req.user.wishlist = req.user.wishlist.filter((id) => id !== req.valid.params.productId);
  await req.user.save();
  res.json(await view(req.user));
});

module.exports = router;

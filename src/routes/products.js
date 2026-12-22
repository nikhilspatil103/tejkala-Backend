const express = require("express");
const { z } = require("zod");
const Product = require("../models/Product");
const { hiddenSlugs } = require("../models/Collection");
const validate = require("../middleware/validate");
const HttpError = require("../utils/httpError");

const router = express.Router();

const SORTS = {
  featured: { id: 1 },
  "price-asc": { price: 1, id: 1 },
  "price-desc": { price: -1, id: 1 },
  newest: { createdAt: -1, id: -1 },
  rating: { rating: -1, reviews: -1 },
  low: { price: 1, id: 1 },   // aliases used by the storefront's sort menu
  high: { price: -1, id: 1 },
};

const listQuery = z.object({
  category: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{1,60}$/, "Invalid collection").optional(),
  material: z.enum(Product.MATERIALS).optional(),
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
  inStock: z.enum(["true", "false"]).optional(),
  q: z.string().trim().max(80).optional(),
  sort: z.enum(Object.keys(SORTS)).default("featured"),
  page: z.coerce.number().int().min(1).default(1),
  // The storefront loads the whole shop at once, so this is generous; it only
  // stops one request from asking for an unlimited number.
  limit: z.coerce.number().int().min(1).max(500).default(500),
});

/* GET /api/products — always returns an array (what the storefront expects).
   The total number of matches is in the X-Total-Count header. */
router.get("/", validate({ query: listQuery }), async (req, res) => {
  const { category, material, minPrice, maxPrice, inStock, q, sort, page, limit } = req.valid.query;
  const filter = {};
  const hidden = await hiddenSlugs(); // switched-off collections stay off the site
  if (category) filter.category = hidden.includes(category) ? "__hidden__" : category;
  else if (hidden.length) filter.category = { $nin: hidden };
  if (material) filter.material = material;
  if (minPrice != null || maxPrice != null) {
    filter.price = {};
    if (minPrice != null) filter.price.$gte = minPrice;
    if (maxPrice != null) filter.price.$lte = maxPrice;
  }
  if (inStock === "true") { filter.inStock = true; filter.stock = { $gt: 0 }; }
  if (inStock === "false") filter.$or = [{ inStock: false }, { stock: { $lte: 0 } }];
  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const search = [{ name: rx }, { description: rx }];
    if (filter.$or) { filter.$and = [{ $or: filter.$or }, { $or: search }]; delete filter.$or; } else filter.$or = search;
  }

  const cursor = Product.find(filter).sort(SORTS[sort]).skip((page - 1) * limit).limit(limit);
  const [items, total] = await Promise.all([cursor, Product.countDocuments(filter)]);

  res.set("X-Total-Count", String(total));
  res.json(items);
});

router.get("/:id", validate({ params: z.object({ id: z.coerce.number().int().positive() }) }), async (req, res) => {
  const product = await Product.findOne({ id: req.valid.params.id });
  if (!product || (await hiddenSlugs()).includes(product.category)) throw new HttpError(404, "Product not found");
  res.json(product);
});

module.exports = router;

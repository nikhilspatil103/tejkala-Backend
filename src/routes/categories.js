const express = require("express");
const Product = require("../models/Product");
const Collection = require("../models/Collection");

const router = express.Router();

/* GET /api/categories — the collections shown on the website (switched-on
   ones only), in display order, with how many pieces each holds. */
router.get("/", async (req, res) => {
  const [collections, counts] = await Promise.all([
    Collection.find({ enabled: true }).sort({ order: 1, name: 1 }),
    Product.aggregate([{ $group: { _id: "$category", count: { $sum: 1 } } }]),
  ]);
  const bySlug = Object.fromEntries(counts.map((c) => [c._id, c.count]));
  res.json(collections.map((c) => ({ ...c.toJSON(), label: c.name, count: bySlug[c.slug] || 0 })));
});

module.exports = router;

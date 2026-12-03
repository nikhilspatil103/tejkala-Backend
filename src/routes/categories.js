const express = require("express");
const Product = require("../models/Product");

const router = express.Router();

const META = {
  "rani-haar": { label: "Rani Haar", description: "Regal long necklaces fit for royalty" },
  pendant: { label: "Pendant", description: "Delicate pendants with divine motifs" },
  mangalsutra: { label: "Mangalsutra", description: "Sacred jewellery for the blessed union" },
  chain: { label: "Chain", description: "Timeless chains in gold & silver" },
  idols: { label: "Idols", description: "Gold & silver plated divine idols" },
};

// GET /api/categories — every collection with how many pieces it holds.
router.get("/", async (req, res) => {
  const counts = await Product.aggregate([{ $group: { _id: "$category", count: { $sum: 1 } } }]);
  const bySlug = Object.fromEntries(counts.map((c) => [c._id, c.count]));
  res.json(Product.CATEGORIES.map((slug) => ({ slug, ...META[slug], count: bySlug[slug] || 0 })));
});

module.exports = router;

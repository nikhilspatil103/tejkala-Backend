const express = require("express");
const router = express.Router();
const products = require("../data/products");

// GET all products or filter by category
router.get("/", (req, res) => {
  const { category } = req.query;
  const result = category ? products.filter((p) => p.category === category) : products;
  res.json(result);
});

// GET single product
router.get("/:id", (req, res) => {
  const product = products.find((p) => p.id === parseInt(req.params.id));
  if (!product) return res.status(404).json({ message: "Product not found" });
  res.json(product);
});

module.exports = router;

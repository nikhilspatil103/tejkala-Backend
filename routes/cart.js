const express = require("express");
const router = express.Router();
const products = require("../data/products");

let cart = [];

router.get("/", (req, res) => res.json(cart));

router.post("/add", (req, res) => {
  const { productId, quantity = 1 } = req.body;
  const product = products.find((p) => p.id === productId);
  if (!product) return res.status(404).json({ message: "Product not found" });

  const existing = cart.find((i) => i.productId === productId);
  if (existing) {
    existing.quantity += quantity;
  } else {
    cart.push({ productId, name: product.name, price: product.price, quantity });
  }
  res.json(cart);
});

router.delete("/remove/:productId", (req, res) => {
  cart = cart.filter((i) => i.productId !== parseInt(req.params.productId));
  res.json(cart);
});

module.exports = router;

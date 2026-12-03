const Product = require("../models/Product");
const { hiddenSlugs } = require("../models/Collection");
const config = require("../config");
const HttpError = require("./httpError");

/* Works out an order's totals from the database's prices — never from
   prices sent by the browser. Throws if a product is missing or sold out. */
async function priceItems(items) {
  const merged = new Map();
  for (const { productId, qty } of items) merged.set(productId, (merged.get(productId) || 0) + qty);

  const products = await Product.find({ id: { $in: [...merged.keys()] } });
  const byId = new Map(products.map((p) => [p.id, p]));
  const hidden = await hiddenSlugs();

  const lines = [];
  for (const [productId, qty] of merged) {
    const p = byId.get(productId);
    if (!p) throw new HttpError(400, `Product ${productId} no longer exists`);
    if (hidden.includes(p.category)) throw new HttpError(409, `${p.name} is no longer available`);
    if (!p.inStock || p.stock < qty) throw new HttpError(409, `${p.name} is out of stock`);
    lines.push({ productId, name: p.name, image: p.image, price: p.price, qty, lineTotal: p.price * qty });
  }

  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  const shipping = subtotal === 0 || subtotal >= config.freeShippingAt ? 0 : config.shippingFee;
  return { items: lines, subtotal, shipping, total: subtotal + shipping };
}

module.exports = { priceItems };

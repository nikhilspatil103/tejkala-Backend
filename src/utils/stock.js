const Product = require("../models/Product");
const StockMovement = require("../models/StockMovement");
const HttpError = require("./httpError");

const log = (rows) => (rows.length ? StockMovement.insertMany(rows) : null);

/* Takes stock for every line, or none at all: each decrement only succeeds
   if enough is left, and earlier ones are put back if a later one fails. */
async function reserveStock(items, { order, by } = {}) {
  const done = [];
  for (const { productId, qty, name } of items) {
    const p = await Product.findOneAndUpdate(
      { id: productId, inStock: true, stock: { $gte: qty } },
      { $inc: { stock: -qty } },
      { returnDocument: "after" }
    );
    if (!p) {
      await releaseStock(done, { silent: true });
      throw new HttpError(409, `${name} just sold out`);
    }
    if (p.stock <= 0) await Product.updateOne({ id: productId }, { $set: { inStock: false } });
    done.push({ productId, qty, name: p.name, stockAfter: p.stock });
  }
  await log(done.map((d) => ({ productId: d.productId, productName: d.name, change: -d.qty, stockAfter: d.stockAfter,
    reason: "order", order: order?._id, orderNumber: order?.orderNumber, by })));
  return done;
}

/* Puts stock back (cancelled order, returned parcel). */
async function releaseStock(items, { reason = "cancel", order, by, silent = false } = {}) {
  const rows = [];
  for (const { productId, qty } of items) {
    const p = await Product.findOneAndUpdate({ id: productId }, { $inc: { stock: qty } }, { returnDocument: "after" });
    // Sold out only because stock ran out? It can be bought again. (A piece the
    // admin switched off by hand while it still had stock stays off.)
    if (p && !p.inStock && p.stock - qty <= 0) await Product.updateOne({ id: productId }, { $set: { inStock: true } });
    if (p) rows.push({ productId, productName: p.name, change: qty, stockAfter: p.stock, reason, order: order?._id, orderNumber: order?.orderNumber, by });
  }
  if (!silent) await log(rows);
}

/* Manual change from the admin panel: either +/- a number or set an exact count. */
async function adjustStock(productId, { change, set, reason, note, by }) {
  const product = await Product.findOne({ id: productId });
  if (!product) throw new HttpError(404, "Product not found");
  const delta = set != null ? set - product.stock : change;
  if (!delta) return product;
  if (product.stock + delta < 0) throw new HttpError(400, `Only ${product.stock} in stock`);
  const updated = await Product.findOneAndUpdate(
    { id: productId, stock: { $gte: -delta } },
    { $inc: { stock: delta } },
    { returnDocument: "after" }
  );
  if (!updated) throw new HttpError(409, "Stock changed meanwhile — try again");
  const wasEmpty = updated.stock - delta <= 0;
  if (updated.stock === 0 && updated.inStock) { updated.inStock = false; await updated.save(); }
  else if (wasEmpty && updated.stock > 0 && !updated.inStock) { updated.inStock = true; await updated.save(); }
  await log([{ productId, productName: updated.name, change: delta, stockAfter: updated.stock, reason, by, note }]);
  return updated;
}

module.exports = { reserveStock, releaseStock, adjustStock };

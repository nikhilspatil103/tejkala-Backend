const Product = require("../models/Product");
const HttpError = require("./httpError");

/* Takes stock for every line, or none at all: each decrement only succeeds
   if enough is left, and earlier ones are put back if a later one fails. */
async function reserveStock(items) {
  const done = [];
  for (const { productId, qty, name } of items) {
    const r = await Product.updateOne({ id: productId, inStock: true, stock: { $gte: qty } }, { $inc: { stock: -qty } });
    if (r.modifiedCount !== 1) {
      await releaseStock(done);
      throw new HttpError(409, `${name} just sold out`);
    }
    done.push({ productId, qty });
  }
  await Product.updateMany({ id: { $in: done.map((d) => d.productId) }, stock: { $lte: 0 } }, { $set: { inStock: false } });
}

async function releaseStock(items) {
  for (const { productId, qty } of items) {
    await Product.updateOne({ id: productId }, { $inc: { stock: qty }, $set: { inStock: true } });
  }
}

module.exports = { reserveStock, releaseStock };

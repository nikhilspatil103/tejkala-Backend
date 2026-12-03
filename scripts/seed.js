/* Loads data/products.json into the database and (optionally) creates the
   admin account from ADMIN_EMAIL / ADMIN_PASSWORD.
     npm run seed            → add or update products by id (keeps others)
     npm run seed -- --fresh → delete every product first                    */
const path = require("path");
const mongoose = require("mongoose");
const config = require("../src/config");
const Product = require("../src/models/Product");
const User = require("../src/models/User");
const { ensureDefaultCollections } = require("../src/models/Collection");

async function seed({ fresh = false, quiet = false } = {}) {
  const products = require(path.join(__dirname, "..", "data", "products.json"));
  if (fresh) await Product.deleteMany({});
  await Product.bulkWrite(products.map((p) => ({
    updateOne: { filter: { id: p.id }, update: { $set: { ...p, images: p.images?.length ? p.images : [p.image] } }, upsert: true },
  })));
  await Product.syncIndexes();
  await ensureDefaultCollections();

  const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  let admin = null;
  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    admin = await User.findOne({ email: ADMIN_EMAIL.toLowerCase() });
    if (!admin) admin = await User.create({ name: "Admin", email: ADMIN_EMAIL, password: ADMIN_PASSWORD, role: "admin" });
    else if (admin.role !== "admin") { admin.role = "admin"; await admin.save(); }
  }
  if (!quiet) console.log(`Seeded ${products.length} products${admin ? `; admin account: ${admin.email}` : ""}`);
}

if (require.main === module) {
  if (!config.mongoUri) {
    console.error("Set MONGODB_URI in .env first (your MongoDB Atlas connection string).");
    process.exit(1);
  }
  mongoose.connect(config.mongoUri)
    .then(() => seed({ fresh: process.argv.includes("--fresh") }))
    .then(() => mongoose.disconnect())
    .catch((e) => { console.error(e.message); process.exit(1); });
}

module.exports = { seed };

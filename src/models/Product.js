const mongoose = require("mongoose");

const CATEGORIES = ["rani-haar", "pendant", "mangalsutra", "chain", "idols"];
const MATERIALS = ["gold-plated", "silver-plated"];

// `id` is the public numeric id the storefront uses in URLs (/product/7).
const productSchema = new mongoose.Schema(
  {
    id: { type: Number, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    category: { type: String, required: true, enum: CATEGORIES, index: true },
    material: { type: String, required: true, enum: MATERIALS, index: true },
    weight: { type: String, default: "" },
    price: { type: Number, required: true, min: 0, index: true },
    mrp: { type: Number, min: 0 },
    image: { type: String, required: true },
    images: { type: [String], default: [] },
    inStock: { type: Boolean, default: true },
    stock: { type: Number, default: 50, min: 0 },
    rating: { type: Number, default: 0, min: 0, max: 5 },
    reviews: { type: Number, default: 0, min: 0 },
    description: { type: String, default: "" },
    badge: { type: String, default: null },
  },
  {
    timestamps: true,
    toJSON: {
      versionKey: false,
      transform: (doc, ret) => {
        delete ret._id;
        // No pieces left = sold out, whatever the "for sale" switch says.
        if (ret.stock != null && ret.stock <= 0) ret.inStock = false;
        return ret;
      },
    },
  }
);

productSchema.index({ name: "text", description: "text" });

module.exports = mongoose.model("Product", productSchema);
module.exports.CATEGORIES = CATEGORIES;
module.exports.MATERIALS = MATERIALS;

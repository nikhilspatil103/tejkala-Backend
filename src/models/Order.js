const mongoose = require("mongoose");

const STATUSES = ["pending", "confirmed", "shipped", "delivered", "cancelled"];

const orderItemSchema = new mongoose.Schema(
  {
    productId: Number,
    name: String,
    image: String,
    price: Number, // price at the time of ordering
    qty: Number,
    lineTotal: Number,
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    orderNumber: { type: String, required: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    items: { type: [orderItemSchema], required: true },
    subtotal: { type: Number, required: true },
    shipping: { type: Number, required: true },
    total: { type: Number, required: true },
    address: {
      name: String, phone: String, line1: String, line2: String,
      city: String, state: String, pincode: String,
    },
    paymentMethod: { type: String, enum: ["cod", "online"], default: "cod" },
    paymentStatus: { type: String, enum: ["pending", "paid", "failed", "refunded"], default: "pending" },
    status: { type: String, enum: STATUSES, default: "pending", index: true },
    notes: { type: String, default: "" },
  },
  {
    timestamps: true,
    toJSON: {
      versionKey: false,
      transform: (doc, ret) => { ret.id = String(ret._id); delete ret._id; return ret; },
    },
  }
);

module.exports = mongoose.model("Order", orderSchema);
module.exports.STATUSES = STATUSES;

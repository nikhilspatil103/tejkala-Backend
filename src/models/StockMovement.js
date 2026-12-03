const mongoose = require("mongoose");

/* One row per stock change — orders, cancellations, returns and manual
   adjustments — so every number in the stock column can be explained. */
const stockMovementSchema = new mongoose.Schema(
  {
    productId: { type: Number, required: true, index: true },
    productName: String,
    change: { type: Number, required: true },
    stockAfter: Number,
    reason: { type: String, enum: ["order", "cancel", "return", "restock", "adjust", "damaged", "initial"], required: true },
    order: { type: mongoose.Schema.Types.ObjectId, ref: "Order" },
    orderNumber: String,
    by: String,
    note: String,
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    toJSON: { versionKey: false, transform: (doc, ret) => { ret.id = String(ret._id); delete ret._id; return ret; } },
  }
);
stockMovementSchema.index({ createdAt: -1 });

module.exports = mongoose.model("StockMovement", stockMovementSchema);

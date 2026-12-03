const mongoose = require("mongoose");

const STATUSES = ["pending", "confirmed", "shipped", "delivered", "cancelled"];
const RETURN_STATUSES = ["requested", "approved", "rejected", "received", "refunded"];

const orderItemSchema = new mongoose.Schema(
  {
    productId: Number,
    name: String,
    image: String,
    price: Number, // price at the time of ordering (GST included)
    qty: Number,
    lineTotal: Number,
  },
  { _id: false }
);

const historySchema = new mongoose.Schema(
  { status: String, at: { type: Date, default: Date.now }, by: String, note: String },
  { _id: false }
);

const shipmentSchema = new mongoose.Schema(
  {
    provider: { type: String, enum: ["shiprocket", "manual"] },
    courier: String,
    awb: String,
    trackingUrl: String,
    labelUrl: String,
    shiprocketOrderId: String,
    shipmentId: String,
    lastStatus: String,
    lastSyncedAt: Date,
    shippedAt: Date,
  },
  { _id: false }
);

const returnSchema = new mongoose.Schema(
  {
    status: { type: String, enum: RETURN_STATUSES },
    reason: String,
    note: String,
    adminNote: String,
    refundAmount: Number,
    requestedAt: Date,
    updatedAt: Date,
    restocked: { type: Boolean, default: false },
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
    history: { type: [historySchema], default: () => [{ status: "pending", by: "customer" }] },
    deliveredAt: Date,
    shipment: { type: shipmentSchema, default: undefined },
    return: { type: returnSchema, default: undefined },
    invoiceNumber: { type: String, unique: true, sparse: true },
    invoiceDate: Date,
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

/* Moves the order to a new status and records it in its history. */
orderSchema.methods.setStatus = function setStatus(status, by, note) {
  if (this.status === status) return;
  this.status = status;
  this.history.push({ status, by, note });
  if (status === "delivered") {
    this.deliveredAt = new Date();
    if (this.shipment) this.shipment.lastStatus = "Delivered";
  }
  if (status === "shipped" && this.shipment && !this.shipment.shippedAt) this.shipment.shippedAt = new Date();
};

module.exports = mongoose.model("Order", orderSchema);
module.exports.STATUSES = STATUSES;
module.exports.RETURN_STATUSES = RETURN_STATUSES;

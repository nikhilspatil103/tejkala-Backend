const mongoose = require("mongoose");

// Gap-free running numbers (e.g. invoice numbers per financial year).
const counterSchema = new mongoose.Schema({ _id: String, seq: { type: Number, default: 0 } }, { versionKey: false });
const Counter = mongoose.model("Counter", counterSchema);

async function nextSeq(key) {
  const c = await Counter.findOneAndUpdate({ _id: key }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
  return c.seq;
}

module.exports = { Counter, nextSeq };

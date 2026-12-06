const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const cartItemSchema = new mongoose.Schema(
  { productId: { type: Number, required: true }, qty: { type: Number, required: true, min: 1, max: 20 } },
  { _id: false }
);

const addressSchema = new mongoose.Schema({
  name: { type: String, required: true },
  phone: { type: String, required: true },
  line1: { type: String, required: true },
  line2: { type: String, default: "" },
  city: { type: String, required: true },
  state: { type: String, required: true },
  pincode: { type: String, required: true },
  isDefault: { type: Boolean, default: false },
});

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, default: "" },
    password: { type: String, required: true, select: false },
    role: { type: String, enum: ["customer", "admin"], default: "customer" },
    tokenVersion: { type: Number, default: 0 },
    // Wrong-password counter and lock (see routes/auth.js)
    failedLogins: { type: Number, default: 0, select: false },
    lockUntil: { type: Date, select: false },
    cart: { type: [cartItemSchema], default: [] },
    wishlist: { type: [Number], default: [] },
    addresses: { type: [addressSchema], default: [] },
  },
  {
    timestamps: true,
    toJSON: {
      versionKey: false,
      transform: (doc, ret) => {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.password;
        delete ret.cart;
        delete ret.wishlist;
        delete ret.tokenVersion;
        delete ret.failedLogins;
        delete ret.lockUntil;
        return ret;
      },
    },
  }
);

// Hashing cost: each +1 doubles the work for anyone guessing passwords.
const BCRYPT_ROUNDS = 12;

userSchema.pre("save", async function hashPassword() {
  if (this.isModified("password")) this.password = await bcrypt.hash(this.password, BCRYPT_ROUNDS);
});

// True for passwords hashed at the old, weaker cost: login re-hashes them.
userSchema.methods.needsRehash = function needsRehash() {
  return bcrypt.getRounds(this.password) < BCRYPT_ROUNDS;
};

userSchema.methods.checkPassword = function checkPassword(plain) {
  return bcrypt.compare(plain, this.password);
};

module.exports = mongoose.model("User", userSchema);
module.exports.BCRYPT_ROUNDS = BCRYPT_ROUNDS;

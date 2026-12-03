const express = require("express");
const { z } = require("zod");
const validate = require("../middleware/validate");
const { requireAuth } = require("../middleware/auth");
const HttpError = require("../utils/httpError");

const router = express.Router();
router.use(requireAuth);

const address = z.object({
  name: z.string().trim().min(2).max(60),
  phone: z.string().trim().regex(/^[0-9+\- ]{10,15}$/, "Invalid phone number"),
  line1: z.string().trim().min(3).max(120),
  line2: z.string().trim().max(120).optional(),
  city: z.string().trim().min(2).max(60),
  state: z.string().trim().min(2).max(60),
  pincode: z.string().trim().regex(/^[1-9][0-9]{5}$/, "Invalid PIN code"),
  isDefault: z.boolean().optional(),
});
const idParam = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/, "Invalid id") });

function setDefault(user, chosen) {
  user.addresses.forEach((a) => { a.isDefault = a === chosen; });
}

router.get("/", (req, res) => res.json(req.user.addresses));

router.post("/", validate({ body: address }), async (req, res) => {
  if (req.user.addresses.length >= 10) throw new HttpError(400, "You can save up to 10 addresses");
  req.user.addresses.push(req.valid.body);
  const added = req.user.addresses[req.user.addresses.length - 1];
  if (req.valid.body.isDefault || req.user.addresses.length === 1) setDefault(req.user, added);
  await req.user.save();
  res.status(201).json(req.user.addresses);
});

router.patch("/:id", validate({ params: idParam, body: address.partial() }), async (req, res) => {
  const a = req.user.addresses.id(req.valid.params.id);
  if (!a) throw new HttpError(404, "Address not found");
  Object.assign(a, req.valid.body);
  if (req.valid.body.isDefault) setDefault(req.user, a);
  await req.user.save();
  res.json(req.user.addresses);
});

router.delete("/:id", validate({ params: idParam }), async (req, res) => {
  const a = req.user.addresses.id(req.valid.params.id);
  if (!a) throw new HttpError(404, "Address not found");
  const wasDefault = a.isDefault;
  a.deleteOne();
  if (wasDefault && req.user.addresses[0]) req.user.addresses[0].isDefault = true;
  await req.user.save();
  res.json(req.user.addresses);
});

module.exports = router;
module.exports.addressSchema = address;

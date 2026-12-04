const { z } = require("zod");

/* Indian mobile number. Accepts "+91 98765-43210", "098765 43210" etc. and
   stores the plain 10 digits ("9876543210"), which couriers expect. */
const normalizePhone = (s) => String(s).replace(/[\s\-().]/g, "").replace(/^(?:\+?91|0)(?=\d{10}$)/, "");
const mobile = z.string().trim()
  .transform(normalizePhone)
  .pipe(z.string().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit mobile number"));

module.exports = { mobile, normalizePhone };

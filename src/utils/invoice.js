const config = require("../config");
const { nextSeq } = require("../models/Counter");

const round2 = (n) => Math.round(n * 100) / 100;

// Indian financial year label, e.g. 2026-27 for any date from Apr 2026 to Mar 2027.
function financialYear(d = new Date()) {
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}

/* Gives the order its invoice number the first time one is needed (numbers
   run without gaps per financial year: TJ/2026-27/0001). */
async function ensureInvoiceNumber(order) {
  if (order.invoiceNumber) return order;
  const date = new Date();
  const fy = financialYear(date);
  const seq = await nextSeq(`invoice-${fy}`);
  order.invoiceNumber = `TJ/${fy}/${String(seq).padStart(4, "0")}`;
  order.invoiceDate = date;
  await order.save();
  return order;
}

/* GST breakdown. Site prices include GST, so tax is taken out of each price:
   taxable = price / (1 + rate). Same state as the shop → CGST + SGST,
   otherwise IGST. Shipping is taxed at the same rate. */
function buildInvoice(order, customer) {
  const b = config.business;
  const rate = b.gstRate / 100;
  const intra = (order.address?.state || "").trim().toLowerCase() === b.state.trim().toLowerCase();

  const lines = order.items.map((i) => ({
    description: i.name, hsn: b.hsn, qty: i.qty, unitPrice: i.price, amount: i.lineTotal,
    taxable: round2(i.lineTotal / (1 + rate)),
  }));
  if (order.shipping) lines.push({ description: "Shipping charges", hsn: "9965", qty: 1, unitPrice: order.shipping, amount: order.shipping, taxable: round2(order.shipping / (1 + rate)) });

  const taxable = round2(lines.reduce((s, l) => s + l.taxable, 0));
  const tax = round2(order.total - taxable);
  const half = round2(tax / 2);

  return {
    invoiceNumber: order.invoiceNumber,
    invoiceDate: order.invoiceDate,
    orderNumber: order.orderNumber,
    orderDate: order.createdAt,
    seller: { name: b.name, gstin: b.gstin, address: b.address, state: b.state, email: b.email, phone: b.phone },
    buyer: { ...order.address?.toObject?.() ?? order.address, email: customer?.email },
    placeOfSupply: order.address?.state,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    gstRate: b.gstRate,
    lines,
    totals: {
      taxable,
      ...(intra ? { cgst: half, sgst: round2(tax - half) } : { igst: tax }),
      tax,
      total: order.total,
    },
  };
}

module.exports = { ensureInvoiceNumber, buildInvoice, financialYear };

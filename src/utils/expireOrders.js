const Order = require("../models/Order");
const config = require("../config");
const { releaseStock } = require("./stock");

/* Cash-on-delivery orders the shop hasn't confirmed within
   PENDING_ORDER_HOURS are cancelled and their stock goes back on sale.
   Stops fake orders (from throwaway accounts) holding stock for ever. */
async function expireStaleOrders(now = new Date()) {
  const hours = config.pendingOrderHours;
  if (!hours) return 0; // 0 = switched off
  const cutoff = new Date(now.getTime() - hours * 3600 * 1000);
  let count = 0;
  for (;;) {
    // One order at a time, each in one atomic step: an order confirmed by the
    // admin at the same moment is never cancelled, and stock is never put back twice.
    const order = await Order.findOneAndUpdate(
      { status: "pending", paymentMethod: "cod", createdAt: { $lt: cutoff } },
      { $set: { status: "cancelled" }, $push: { history: { status: "cancelled", by: "system", note: `Not confirmed within ${hours} hours`, at: now } } },
      { returnDocument: "after" }
    );
    if (!order) break;
    await releaseStock(order.items, { reason: "cancel", order, by: "system" });
    count++;
  }
  if (count) console.log(`Cancelled ${count} unconfirmed order${count === 1 ? "" : "s"} older than ${hours}h`);
  return count;
}

// Checks on start-up and every 15 minutes while the server is awake.
function startOrderExpiry() {
  const run = () => expireStaleOrders().catch((e) => console.error("Order expiry failed:", e.message));
  run();
  setInterval(run, 15 * 60 * 1000).unref();
}

module.exports = { expireStaleOrders, startOrderExpiry };

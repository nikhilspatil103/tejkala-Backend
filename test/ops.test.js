// Runs against a throwaway in-memory database (see src/config.js: NODE_ENV=test).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

process.env.ADMIN_EMAIL = "admin@test.local";
process.env.ADMIN_PASSWORD = "admin-pass-123";
const config = require("../src/config");
const app = require("../src/app");
const { connectDB, disconnectDB } = require("../src/db");
const Order = require("../src/models/Order");
const shiprocket = require("../src/utils/shiprocket");

const api = request(app);
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const address = { name: "Asha Rao", phone: "9876543210", line1: "12 MG Road", city: "Pune", state: "Maharashtra", pincode: "411001" };
let admin, cust;

const stockOf = async (id) => (await api.get(`/api/products/${id}`)).body.stock;
const place = async (items, addr = address) => (await api.post("/api/orders").set(auth(cust)).send({ items, address: addr }).expect(201)).body;

before(async () => {
  await connectDB();
  admin = (await api.post("/api/auth/login").send({ email: "admin@test.local", password: "admin-pass-123" })).body.token;
  cust = (await api.post("/api/auth/register").send({ name: "Asha Rao", email: "asha@ops.test", phone: "9876543210", password: "secret-123" })).body.token;
});
after(async () => { await disconnectDB(); });

test("config + photo upload to ImageKit", async () => {
  const c = await api.get("/api/admin/config").set(auth(admin)).expect(200);
  assert.equal(c.body.uploads, false);
  assert.equal(c.body.shiprocket, false);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");
  const up = (body, type = "image/png", who = admin) => api.post("/api/admin/uploads").set(auth(who)).set("Content-Type", type).send(body);
  await up(png).expect(400); // not set up yet

  const saved = { ...config.imagekit };
  const realFetch = global.fetch;
  const calls = [];
  Object.assign(config.imagekit, { privateKey: "private_test123", enabled: true });
  global.fetch = async (url, opts) => {
    calls.push({ url: String(url), ...opts });
    return Response.json({ url: "https://ik.imagekit.io/demo/tejokaya/products/abc_x1.png", fileId: "f1" });
  };
  try {
    const r = await up(png).expect(201);
    assert.equal(r.body.url, "https://ik.imagekit.io/demo/tejokaya/products/abc_x1.png");
    assert.equal(calls.length, 1);
    const call = calls[0];
    assert.equal(call.url, "https://upload.imagekit.io/api/v1/files/upload");
    assert.equal(call.method, "POST");
    assert.equal(call.headers.Authorization, `Basic ${Buffer.from("private_test123:").toString("base64")}`);
    assert.equal(call.body.get("folder"), "/tejokaya/products");
    assert.match(call.body.get("fileName"), /^[a-f0-9]{16}\.png$/);
    assert.ok(Buffer.from(await call.body.get("file").arrayBuffer()).equals(png));

    // The real type is read from the bytes: a page or script labelled as a photo is refused.
    await up(Buffer.from("<html><script>alert(1)</script></html>"), "image/png").expect(400);
    await up(Buffer.alloc(7 * 1024 * 1024, 0xff)).expect(413);
    await up(png, "image/png", cust).expect(403);
    assert.equal(calls.length, 1);

    // A wrong key comes back as a clear message, not a crash.
    global.fetch = async () => Response.json({ message: "Your account cannot be authenticated." }, { status: 403 });
    const bad = await up(png).expect(502);
    assert.match(bad.body.message, /cannot be authenticated.*IMAGEKIT_PRIVATE_KEY/);
  } finally {
    global.fetch = realFetch;
    Object.assign(config.imagekit, saved);
  }
  await api.get("/api/admin/config").set(auth(cust)).expect(403);
});

test("inventory: adjust, set, ledger, low stock, auto sold-out and back", async () => {
  const start = await stockOf(5);
  let r = await api.post("/api/admin/products/5/stock").set(auth(admin)).send({ change: 10, reason: "restock", note: "new batch" }).expect(200);
  assert.equal(r.body.stock, start + 10);
  await api.post("/api/admin/products/5/stock").set(auth(admin)).send({ change: -(start + 11), reason: "damaged" }).expect(400);
  await api.post("/api/admin/products/5/stock").set(auth(admin)).send({ reason: "adjust" }).expect(400);
  r = await api.post("/api/admin/products/5/stock").set(auth(admin)).send({ set: 2, reason: "adjust" }).expect(200);
  assert.equal(r.body.stock, 2);

  const low = await api.get("/api/admin/stock/low").set(auth(admin)).expect(200);
  assert.ok(low.body.some((p) => p.id === 5));

  // Selling the last 2 marks it sold out; cancelling brings it back.
  const o = await place([{ productId: 5, qty: 2 }]);
  let p = (await api.get("/api/products/5")).body;
  assert.equal(p.stock, 0);
  assert.equal(p.inStock, false);
  await api.post(`/api/orders/${o.id}/cancel`).set(auth(cust)).expect(200);
  p = (await api.get("/api/products/5")).body;
  assert.equal(p.stock, 2);
  assert.equal(p.inStock, true);

  // Hidden by hand while it still has stock: a restock must not re-show it.
  await api.patch("/api/admin/products/5").set(auth(admin)).send({ inStock: false }).expect(200);
  await api.post("/api/admin/products/5/stock").set(auth(admin)).send({ change: 1, reason: "restock" }).expect(200);
  assert.equal((await api.get("/api/products/5")).body.inStock, false);
  await api.patch("/api/admin/products/5").set(auth(admin)).send({ inStock: true, stock: 20 }).expect(200);
  assert.equal(await stockOf(5), 20);

  const moves = (await api.get("/api/admin/stock/movements?productId=5").set(auth(admin)).expect(200)).body;
  assert.deepEqual(moves.map((m) => m.reason).reverse(), ["restock", "adjust", "order", "cancel", "restock", "adjust"]);
  assert.equal(moves[0].stockAfter, 20);
  assert.equal(moves.find((m) => m.reason === "order").orderNumber, o.orderNumber);
});

test("manual shipping, tracking shown to customer, history", async () => {
  const o = await place([{ productId: 1, qty: 1 }]);
  await api.post(`/api/admin/orders/${o.id}/ship`).set(auth(admin)).send({ mode: "manual", courier: "DTDC" }).expect(400);
  const r = await api.post(`/api/admin/orders/${o.id}/ship`).set(auth(admin))
    .send({ mode: "manual", courier: "DTDC", awb: "D1234567", trackingUrl: "https://www.dtdc.in/track" }).expect(200);
  assert.equal(r.body.status, "shipped");
  assert.equal(r.body.shipment.awb, "D1234567");
  assert.ok(r.body.shipment.shippedAt);
  await api.post(`/api/admin/orders/${o.id}/ship`).set(auth(admin)).send({ mode: "manual", courier: "DTDC", awb: "X9999" }).expect(409);
  const t = await api.get(`/api/orders/${o.id}/tracking`).set(auth(cust)).expect(200);
  assert.equal(t.body.shipment.courier, "DTDC");
  const mine = (await api.get(`/api/orders/${o.id}`).set(auth(cust))).body;
  assert.deepEqual(mine.history.map((h) => h.status), ["pending", "shipped"]);
  await api.post(`/api/orders/${o.id}/cancel`).set(auth(cust)).expect(409);
});

test("GST invoice: numbering, CGST/SGST vs IGST, totals add up", async () => {
  const intra = await place([{ productId: 1, qty: 1 }, { productId: 6, qty: 2 }]);
  await api.get(`/api/orders/${intra.id}/invoice`).set(auth(cust)).expect(409); // still pending
  await api.patch(`/api/admin/orders/${intra.id}`).set(auth(admin)).send({ status: "confirmed" }).expect(200);
  const a = (await api.get(`/api/orders/${intra.id}/invoice`).set(auth(cust)).expect(200)).body;
  assert.match(a.invoiceNumber, /^TJ\/\d{4}-\d{2}\/\d{4}$/);
  assert.ok(a.totals.cgst > 0 && a.totals.sgst > 0 && a.totals.igst === undefined);
  assert.equal(Math.round((a.totals.taxable + a.totals.tax) * 100) / 100, intra.total);
  assert.ok(Math.abs(a.totals.tax - (intra.total * 3) / 103) < 0.05);
  const again = (await api.get(`/api/admin/orders/${intra.id}/invoice`).set(auth(admin)).expect(200)).body;
  assert.equal(again.invoiceNumber, a.invoiceNumber); // stable

  const inter = await place([{ productId: 2, qty: 1 }], { ...address, state: "Karnataka", city: "Bengaluru", pincode: "560001" });
  await api.patch(`/api/admin/orders/${inter.id}`).set(auth(admin)).send({ status: "confirmed" }).expect(200);
  const b = (await api.get(`/api/admin/orders/${inter.id}/invoice`).set(auth(admin)).expect(200)).body;
  assert.ok(b.totals.igst > 0 && b.totals.cgst === undefined);
  assert.equal(Number(b.invoiceNumber.slice(-4)), Number(a.invoiceNumber.slice(-4)) + 1); // no gaps
});

test("returns: request window, approve, receive restocks, refund", async () => {
  const o = await place([{ productId: 3, qty: 2 }]);
  await api.post(`/api/orders/${o.id}/return`).set(auth(cust)).send({ reason: "damaged" }).expect(409); // not delivered
  await api.patch(`/api/admin/orders/${o.id}`).set(auth(admin)).send({ status: "delivered" }).expect(200);
  await api.patch(`/api/admin/orders/${o.id}`).set(auth(admin)).send({ status: "cancelled" }).expect(409);
  await api.post(`/api/orders/${o.id}/return`).set(auth(cust)).send({ reason: "nope" }).expect(400);
  let r = await api.post(`/api/orders/${o.id}/return`).set(auth(cust)).send({ reason: "damaged", note: "clasp broken" }).expect(201);
  assert.equal(r.body.return.status, "requested");
  await api.post(`/api/orders/${o.id}/return`).set(auth(cust)).send({ reason: "damaged" }).expect(409);

  assert.equal((await api.get("/api/admin/orders?return=requested").set(auth(admin))).body.length, 1);
  await api.patch(`/api/admin/orders/${o.id}/return`).set(auth(admin)).send({ status: "refunded" }).expect(409); // must be received first
  await api.patch(`/api/admin/orders/${o.id}/return`).set(auth(admin)).send({ status: "approved", adminNote: "Send it back" }).expect(200);
  const before = await stockOf(3);
  await api.patch(`/api/admin/orders/${o.id}/return`).set(auth(admin)).send({ status: "received" }).expect(200);
  assert.equal(await stockOf(3), before + 2);
  await api.patch(`/api/admin/orders/${o.id}/return`).set(auth(admin)).send({ status: "refunded", refundAmount: 100000 }).expect(400);
  r = await api.patch(`/api/admin/orders/${o.id}/return`).set(auth(admin)).send({ status: "refunded" }).expect(200);
  assert.equal(r.body.paymentStatus, "refunded");
  assert.equal(r.body.return.refundAmount, o.total);

  // Too late: delivered 8 days ago.
  const late = await place([{ productId: 4, qty: 1 }]);
  await api.patch(`/api/admin/orders/${late.id}`).set(auth(admin)).send({ status: "delivered" }).expect(200);
  await Order.updateOne({ _id: late.id }, { deliveredAt: new Date(Date.now() - 8 * 86400000) });
  await api.post(`/api/orders/${late.id}/return`).set(auth(cust)).send({ reason: "quality" }).expect(409);
});

test("shiprocket: books courier, label, tracking marks delivered (simulated API)", async () => {
  Object.assign(config.shiprocket, { email: "s@x", password: "p", enabled: true });
  shiprocket._reset();
  const realFetch = global.fetch;
  const calls = [];
  // Only Shiprocket's URLs are answered here; nothing leaves the machine.
  global.fetch = async (url, opts = {}) => {
    const path = String(url).replace(config.shiprocket.baseUrl, "");
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ path, body, auth: opts.headers?.Authorization });
    const ok = (data) => ({ ok: true, status: 200, json: async () => data });
    if (path === "/auth/login") return ok({ token: "tok123" });
    if (path === "/orders/create/adhoc") return ok({ order_id: 555, shipment_id: 777 });
    if (path === "/courier/assign/awb") return ok({ awb_assign_status: 1, response: { data: { awb_code: "SR998877", courier_name: "Delhivery" } } });
    if (path === "/courier/generate/pickup") return ok({ pickup_status: 1 });
    if (path === "/courier/generate/label") return ok({ label_created: 1, label_url: "https://labels.example/777.pdf" });
    if (path.startsWith("/courier/track/awb/")) {
      return ok({ tracking_data: { shipment_track: [{ current_status: "Delivered" }], shipment_track_activities: [{ date: "2026-12-05 10:00", activity: "Delivered", location: "Pune" }] } });
    }
    return { ok: false, status: 404, json: async () => ({ message: "unknown" }) };
  };
  try {
    const o = await place([{ productId: 7, qty: 1 }]);
    const r = await api.post(`/api/admin/orders/${o.id}/ship`).set(auth(admin)).send({ mode: "shiprocket", weight: 0.3 }).expect(200);
    assert.equal(r.body.status, "shipped");
    assert.equal(r.body.shipment.awb, "SR998877");
    assert.equal(r.body.shipment.courier, "Delhivery");
    assert.equal(r.body.shipment.labelUrl, "https://labels.example/777.pdf");
    const created = calls.find((c) => c.path === "/orders/create/adhoc").body;
    assert.equal(created.order_id, o.orderNumber);
    assert.equal(created.payment_method, "COD");
    assert.equal(created.billing_phone, "9876543210");
    assert.equal(created.billing_customer_name, "Asha");
    assert.equal(created.weight, 0.3);
    assert.ok(calls.filter((c) => c.path !== "/auth/login").every((c) => c.auth === "Bearer tok123"));

    const t = await api.post(`/api/admin/orders/${o.id}/track`).set(auth(admin)).expect(200);
    assert.equal(t.body.order.status, "delivered");
    assert.equal(t.body.events[0].location, "Pune");
    assert.equal(calls.filter((c) => c.path === "/auth/login").length, 1); // token reused
  } finally {
    global.fetch = realFetch;
    Object.assign(config.shiprocket, { enabled: false });
  }
});

test("dashboard counts", async () => {
  const s = (await api.get("/api/admin/stats").set(auth(admin)).expect(200)).body;
  for (const k of ["lowStock", "toConfirm", "toShip", "returns"]) assert.equal(typeof s[k], "number");
  assert.equal(s.toShip, 2); // the two confirmed invoice orders
  assert.equal(s.toConfirm, 0);
  assert.equal(s.returns, 0); // the only return was refunded
});

test("zero stock is always sold out for shoppers", async () => {
  // New product with no stock: not buyable.
  const p = (await api.post("/api/admin/products").set(auth(admin)).send({
    name: "Empty Test Pendant", category: "pendant", material: "gold-plated", price: 500, image: "https://example.com/p.jpg", stock: 0,
  }).expect(201)).body;
  assert.equal(p.inStock, false);
  // Can't be switched on while empty.
  await api.patch(`/api/admin/products/${p.id}`).set(auth(admin)).send({ inStock: true }).expect(400);
  await api.post("/api/orders").set(auth(cust)).send({ items: [{ productId: p.id, qty: 1 }], address }).expect(409);
  // Adding stock puts it on sale by itself; taking it all away sells it out again.
  await api.post(`/api/admin/products/${p.id}/stock`).set(auth(admin)).send({ change: 3, reason: "restock" }).expect(200);
  assert.equal((await api.get(`/api/products/${p.id}`)).body.inStock, true);
  await api.post(`/api/admin/products/${p.id}/stock`).set(auth(admin)).send({ set: 0, reason: "damaged" }).expect(200);
  const after = (await api.get(`/api/products/${p.id}`)).body;
  assert.equal(after.inStock, false);
  assert.ok((await api.get("/api/products?inStock=true")).body.every((x) => x.id !== p.id));
  // Old data with stock 0 but the flag left on still reads as sold out.
  await require("../src/models/Product").updateOne({ id: p.id }, { inStock: true, stock: 0 });
  assert.equal((await api.get(`/api/products/${p.id}`)).body.inStock, false);
  await api.post("/api/orders").set(auth(cust)).send({ items: [{ productId: p.id, qty: 1 }], address }).expect(409);
  await api.delete(`/api/admin/products/${p.id}`).set(auth(admin)).expect(204);
});

test("collections: create, switch off hides it everywhere, reorder, delete rules", async () => {
  const pub = async () => (await api.get("/api/categories").expect(200)).body.map((c) => c.slug);
  assert.deepEqual(await pub(), ["rani-haar", "pendant", "mangalsutra", "chain", "idols"]);

  // New collection + a product in it
  const c = (await api.post("/api/admin/collections").set(auth(admin)).send({ name: "Bangles & Kadas", description: "Stacked, festive" }).expect(201)).body;
  assert.equal(c.slug, "bangles-kadas");
  await api.post("/api/admin/collections").set(auth(admin)).send({ name: "Bangles  Kadas" }).expect(409);
  await api.post("/api/admin/products").set(auth(admin)).send({ name: "X", category: "nope", material: "gold-plated", price: 1, image: "https://e.com/x.jpg" }).expect(400);
  const prod = (await api.post("/api/admin/products").set(auth(admin)).send({
    name: "Temple Kada Pair", category: "bangles-kadas", material: "gold-plated", price: 999, image: "https://e.com/k.jpg", stock: 5,
  }).expect(201)).body;
  assert.ok((await pub()).includes("bangles-kadas"));
  assert.equal((await api.get("/api/products?category=bangles-kadas")).body.length, 1);

  // In a cart and wishlist, then the collection is switched off
  await api.post("/api/cart/items").set(auth(cust)).send({ productId: prod.id, qty: 1 }).expect(201);
  await api.post(`/api/wishlist/${prod.id}`).set(auth(cust)).expect(201);
  await api.patch("/api/admin/collections/bangles-kadas").set(auth(admin)).send({ enabled: false }).expect(200);

  assert.ok(!(await pub()).includes("bangles-kadas"));
  assert.equal((await api.get("/api/products?category=bangles-kadas")).body.length, 0);
  assert.ok((await api.get("/api/products")).body.every((p) => p.category !== "bangles-kadas"));
  await api.get(`/api/products/${prod.id}`).expect(404);
  const cart = (await api.get("/api/cart").set(auth(cust))).body;
  const line = cart.items.find((i) => i.product.id === prod.id);
  assert.equal(line.product.inStock, false);
  assert.equal(cart.subtotal, 0);
  assert.equal((await api.get("/api/wishlist").set(auth(cust))).body.length, 0);
  await api.post("/api/cart/items").set(auth(cust)).send({ productId: prod.id }).expect(404);
  await api.post("/api/orders").set(auth(cust)).send({ items: [{ productId: prod.id, qty: 1 }], address }).expect(409);
  // Admin still sees and manages it
  assert.ok((await api.get("/api/admin/products").set(auth(admin))).body.some((p) => p.id === prod.id));
  const all = (await api.get("/api/admin/collections").set(auth(admin))).body;
  assert.deepEqual(all.find((x) => x.slug === "bangles-kadas"), { ...all.find((x) => x.slug === "bangles-kadas"), enabled: false, count: 1, units: 5 });

  // Switch back on: visible again
  await api.patch("/api/admin/collections/bangles-kadas").set(auth(admin)).send({ enabled: true }).expect(200);
  await api.get(`/api/products/${prod.id}`).expect(200);

  // Reorder: move it up to first place
  for (let k = 0; k < 6; k++) await api.post("/api/admin/collections/bangles-kadas/move").set(auth(admin)).send({ direction: "up" }).expect(200);
  assert.equal((await pub())[0], "bangles-kadas");

  // Can't delete while it has products; can once empty
  await api.delete("/api/admin/collections/bangles-kadas").set(auth(admin)).expect(409);
  await api.delete(`/api/admin/products/${prod.id}`).set(auth(admin)).expect(204);
  await api.delete("/api/admin/collections/bangles-kadas").set(auth(admin)).expect(204);
  assert.deepEqual(await pub(), ["rani-haar", "pendant", "mangalsutra", "chain", "idols"]);
  await api.delete(`/api/cart/items/${prod.id}`).set(auth(cust)).expect(200);
});

test("unconfirmed COD orders are cancelled after PENDING_ORDER_HOURS and stock returns", async () => {
  const { expireStaleOrders } = require("../src/utils/expireOrders");
  const who = (await api.post("/api/auth/register").send({ name: "Old Order", email: "old@ops.test", phone: "9876500011", password: "secret-123" })).body.token;
  const placeAs = async (t) => (await api.post("/api/orders").set(auth(t)).send({ items: [{ productId: 3, qty: 1 }], address }).expect(201)).body;
  const before = await stockOf(3);
  const stale = await placeAs(who);
  const confirmed = await placeAs(who);
  const fresh = await placeAs(who);
  assert.equal(await stockOf(3), before - 3);
  const old = new Date(Date.now() - (config.pendingOrderHours + 1) * 3600 * 1000);
  const mongoose = require("mongoose");
  // Straight to the collection: Mongoose won't change createdAt.
  await Order.collection.updateMany({ _id: { $in: [stale.id, confirmed.id].map((i) => new mongoose.Types.ObjectId(i)) } }, { $set: { createdAt: old } });
  await api.patch(`/api/admin/orders/${confirmed.id}`).set(auth(admin)).send({ status: "confirmed" }).expect(200);

  assert.equal(await expireStaleOrders(), 1);
  assert.equal(await expireStaleOrders(), 0); // nothing left; stock not put back twice
  const get = async (o) => (await api.get(`/api/orders/${o.id}`).set(auth(who)).expect(200)).body;
  const s = await get(stale);
  assert.equal(s.status, "cancelled");
  assert.equal(s.history.at(-1).by, "system");
  assert.equal((await get(confirmed)).status, "confirmed");
  assert.equal((await get(fresh)).status, "pending");
  assert.equal(await stockOf(3), before - 2);
});

test("product list is capped per request", async () => {
  await api.get("/api/products?limit=501").expect(400);
  const r = await api.get("/api/products?limit=2").expect(200);
  assert.equal(r.body.length, 2);
  assert.ok(Number(r.headers["x-total-count"]) > 2);
});

test("rate limits count the visitor IP Cloudflare passes on", () => {
  const { clientIp } = require("../src/utils/clientIp");
  const req = (h, ip = "10.0.0.1") => ({ ip, get: (k) => h[k.toLowerCase()] });
  assert.equal(clientIp(req({ "cf-connecting-ip": "49.36.1.2" })), "49.36.1.2");
  assert.equal(clientIp(req({ "cf-connecting-ip": "not-an-ip" })), "10.0.0.1");
  assert.equal(clientIp(req({})), "10.0.0.1");
});

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

process.env.ADMIN_EMAIL = "admin@test.local";
process.env.ADMIN_PASSWORD = "admin-pass-123";
const app = require("../src/app");
const { connectDB, disconnectDB } = require("../src/db");

const api = request(app);
let token, adminToken, orderId;
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const address = { name: "Asha Rao", phone: "9876543210", line1: "12 MG Road", city: "Pune", state: "Maharashtra", pincode: "411001" };

before(async () => { await connectDB(); });
after(async () => { await disconnectDB(); });

test("health and index", async () => {
  const r = await api.get("/api/health").expect(200);
  assert.equal(r.body.db, "up");
  await api.get("/api/nope").expect(404);
});

test("products: list, filter, sort, search, paginate, detail", async () => {
  const all = await api.get("/api/products").expect(200);
  assert.equal(all.body.length, 21);
  assert.equal(all.headers["x-total-count"], "21");
  assert.equal(all.body[0]._id, undefined);

  const idols = await api.get("/api/products?category=idols&material=gold-plated").expect(200);
  assert.ok(idols.body.every((p) => p.category === "idols" && p.material === "gold-plated"));

  const cheap = await api.get("/api/products?sort=low").expect(200);
  const prices = cheap.body.map((p) => p.price);
  assert.deepEqual(prices, [...prices].sort((a, b) => a - b));

  const ranged = await api.get("/api/products?minPrice=500&maxPrice=1000").expect(200);
  assert.ok(ranged.body.every((p) => p.price >= 500 && p.price <= 1000));

  const page = await api.get("/api/products?limit=5&page=2").expect(200);
  assert.equal(page.body.length, 5);
  assert.equal(page.body[0].id, 6);

  const search = await api.get("/api/products?q=kundan").expect(200);
  assert.ok(search.body.length > 0);

  assert.equal((await api.get("/api/products?category=rings").expect(200)).body.length, 0); // unknown collection: nothing
  await api.get("/api/products?category=Bad%20Slug!").expect(400);
  const one = await api.get("/api/products/1").expect(200);
  assert.equal(one.body.id, 1);
  await api.get("/api/products/999").expect(404);
});

test("categories with counts", async () => {
  const r = await api.get("/api/categories").expect(200);
  assert.equal(r.body.reduce((s, c) => s + c.count, 0), 21);
  assert.equal(r.body.find((c) => c.slug === "chain").count, 5);
});

test("auth: register, duplicate, login, me", async () => {
  const reg = await api.post("/api/auth/register").send({ name: "Asha", email: "Asha@Example.com", phone: "9876543210", password: "secret-123" }).expect(201);
  assert.ok(reg.body.token);
  assert.equal(reg.body.user.email, "asha@example.com");
  assert.equal(reg.body.user.password, undefined);
  await api.post("/api/auth/register").send({ name: "Asha", email: "asha@example.com", phone: "9876543210", password: "secret-123" }).expect(409);
  await api.post("/api/auth/register").send({ name: "A", email: "bad", phone: "9876543210", password: "x" }).expect(400);
  await api.post("/api/auth/login").send({ email: "asha@example.com", password: "wrong-pass" }).expect(401);
  token = (await api.post("/api/auth/login").send({ email: "asha@example.com", password: "secret-123" }).expect(200)).body.token;
  await api.get("/api/auth/me").expect(401);
  const me = await api.get("/api/auth/me").set(auth(token)).expect(200);
  assert.equal(me.body.role, "customer");
});

test("cart: add, update, merge, totals with shipping", async () => {
  let r = await api.post("/api/cart/items").set(auth(token)).send({ productId: 1, qty: 1 }).expect(201);
  const p1 = r.body.items[0].product.price;
  assert.equal(r.body.subtotal, p1);
  assert.equal(r.body.shipping, p1 >= 999 ? 0 : 99);
  r = await api.patch("/api/cart/items/1").set(auth(token)).send({ qty: 2 }).expect(200);
  assert.equal(r.body.items[0].qty, 2);
  r = await api.put("/api/cart?merge=true").set(auth(token)).send({ items: [{ productId: 1, qty: 1 }, { productId: 2, qty: 1 }, { productId: 999, qty: 1 }] }).expect(200);
  assert.deepEqual(r.body.items.map((i) => [i.product.id, i.qty]), [[1, 3], [2, 1]]);
  await api.post("/api/cart/items").set(auth(token)).send({ productId: 999 }).expect(404);
  r = await api.delete("/api/cart/items/2").set(auth(token)).expect(200);
  assert.equal(r.body.count, 3);
});

test("wishlist", async () => {
  await api.post("/api/wishlist/3").set(auth(token)).expect(201);
  const r = await api.post("/api/wishlist/3").set(auth(token)).expect(201);
  assert.deepEqual(r.body.map((p) => p.id), [3]);
  assert.equal((await api.delete("/api/wishlist/3").set(auth(token)).expect(200)).body.length, 0);
});

test("addresses", async () => {
  const r = await api.post("/api/addresses").set(auth(token)).send(address).expect(201);
  assert.equal(r.body[0].isDefault, true);
  await api.post("/api/addresses").set(auth(token)).send({ ...address, pincode: "12" }).expect(400);
});

test("orders: server-side pricing, stock, cart cleared, cancel", async () => {
  const before = (await api.get("/api/products/1")).body;
  const addrId = (await api.get("/api/addresses").set(auth(token))).body[0]._id;
  const r = await api.post("/api/orders").set(auth(token)).send({ addressId: addrId, price: 1 }).expect(201);
  orderId = r.body.id;
  assert.equal(r.body.subtotal, before.price * 3);
  assert.equal(r.body.total, r.body.subtotal + r.body.shipping);
  assert.equal(r.body.status, "pending");
  assert.match(r.body.orderNumber, /^TJ\d{6}-\d{6}$/);
  assert.equal((await api.get("/api/products/1")).body.stock, before.stock - 3);
  assert.equal((await api.get("/api/cart").set(auth(token))).body.count, 0);
  await api.post("/api/orders").set(auth(token)).send({ address }).expect(400); // empty cart
  await api.post("/api/orders").set(auth(token)).send({ items: [{ productId: 2, qty: 1 }] }).expect(400); // no address
  await api.post("/api/orders").set(auth(token)).send({ items: [{ productId: 2, qty: 20 }, { productId: 2, qty: 20 }, { productId: 2, qty: 20 }], address }).expect(409); // more than stock

  assert.equal((await api.get("/api/orders").set(auth(token))).body.length, 1);
  await api.post(`/api/orders/${orderId}/cancel`).set(auth(token)).expect(200);
  assert.equal((await api.get("/api/products/1")).body.stock, before.stock);
  await api.post(`/api/orders/${orderId}/cancel`).set(auth(token)).expect(409);
});

test("admin: guarded, products CRUD, orders, stats", async () => {
  await api.get("/api/admin/stats").set(auth(token)).expect(403);
  adminToken = (await api.post("/api/auth/login").send({ email: "admin@test.local", password: "admin-pass-123" }).expect(200)).body.token;
  const created = await api.post("/api/admin/products").set(auth(adminToken)).send({
    name: "Temple Jhumka Pendant", category: "pendant", material: "gold-plated", price: 799, image: "https://example.com/a.jpg",
  }).expect(201);
  assert.equal(created.body.id, 22);
  await api.patch("/api/admin/products/22").set(auth(adminToken)).send({ price: 749 }).expect(200);
  assert.equal((await api.get("/api/products/22")).body.price, 749);
  await api.delete("/api/admin/products/22").set(auth(adminToken)).expect(204);
  await api.get("/api/products/22").expect(404);

  const orders = await api.get("/api/admin/orders").set(auth(adminToken)).expect(200);
  assert.equal(orders.body[0].user.email, "asha@example.com");
  const stats = await api.get("/api/admin/stats").set(auth(adminToken)).expect(200);
  assert.equal(stats.body.products, 21);
  assert.equal(stats.body.revenue, 0); // the only order was cancelled
});

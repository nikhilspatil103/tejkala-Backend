// Security checks. Runs against a throwaway in-memory database (NODE_ENV=test).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");

process.env.ADMIN_EMAIL = "admin@test.local";
process.env.ADMIN_PASSWORD = "admin-pass-123";
const config = require("../src/config");
const app = require("../src/app");
const { connectDB, disconnectDB } = require("../src/db");

const api = request(app);
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const address = { name: "Ravi K", phone: "9876543210", line1: "4 Park St", city: "Pune", state: "Maharashtra", pincode: "411001" };
let admin, cust;

before(async () => {
  await connectDB();
  admin = (await api.post("/api/auth/login").send({ email: "admin@test.local", password: "admin-pass-123" })).body.token;
  cust = (await api.post("/api/auth/register").send({ name: "Ravi K", email: "ravi@sec.test", phone: "9876543210", password: "secret-123" })).body.token;
});
after(async () => { await disconnectDB(); });

test("tokens: forged, unsigned and other-algorithm tokens are refused", async () => {
  const forged = jwt.sign({ sub: "0".repeat(24), role: "admin" }, "dev-only-secret-change-me-but-wrong");
  await api.get("/api/admin/stats").set(auth(forged)).expect(401);
  const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  await api.get("/api/admin/stats").set(auth(`${b({ alg: "none", typ: "JWT" })}.${b({ sub: "x", role: "admin" })}.`)).expect(401);
  const hs512 = jwt.sign({ sub: "x", role: "admin" }, config.jwtSecret, { algorithm: "HS512" });
  await api.get("/api/admin/stats").set(auth(hs512)).expect(401);
  // A customer whose token says "admin" is still a customer: the role comes from the database.
  const me = (await api.get("/api/auth/me").set(auth(cust))).body;
  const lying = jwt.sign({ sub: me.id, role: "admin", v: 0 }, config.jwtSecret);
  await api.get("/api/admin/stats").set(auth(lying)).expect(403);
});

test("register can't make an admin, and responses never leak secrets", async () => {
  const r = await api.post("/api/auth/register").send({ name: "Sneaky", email: "sneaky@sec.test", phone: "9876543210", password: "secret-123", role: "admin", tokenVersion: 5 }).expect(201);
  assert.equal(r.body.user.role, "customer");
  for (const k of ["password", "tokenVersion", "cart", "wishlist"]) assert.equal(r.body.user[k], undefined, k);
  await api.get("/api/admin/stats").set(auth(r.body.token)).expect(403);
});

test("NoSQL injection in login is rejected", async () => {
  await api.post("/api/auth/login").send({ email: { $ne: null }, password: { $ne: null } }).expect(400);
  await api.post("/api/auth/login").send({ email: "admin@test.local", password: { $gt: "" } }).expect(400);
});

test("changing the password signs out old sessions", async () => {
  const { token: t1 } = (await api.post("/api/auth/register").send({ name: "Meera", email: "meera@sec.test", phone: "9876543210", password: "old-pass-123" })).body;
  const { token: t2 } = (await api.post("/api/auth/login").send({ email: "meera@sec.test", password: "old-pass-123" })).body; // "other device"
  const r = await api.patch("/api/auth/me").set(auth(t1)).send({ currentPassword: "old-pass-123", newPassword: "new-pass-456" }).expect(200);
  assert.ok(r.body.token, "this device gets a fresh token");
  assert.equal(r.body.tokenVersion, undefined);
  await api.get("/api/auth/me").set(auth(t2)).expect(401);
  await api.get("/api/auth/me").set(auth(t1)).expect(401);
  await api.get("/api/auth/me").set(auth(r.body.token)).expect(200);
  // A plain profile edit keeps sessions.
  await api.patch("/api/auth/me").set(auth(r.body.token)).send({ name: "Meera S" }).expect(200);
  await api.get("/api/auth/me").set(auth(r.body.token)).expect(200);
});

test("customers can't see or touch other customers' orders", async () => {
  const other = (await api.post("/api/auth/register").send({ name: "Other", email: "other@sec.test", phone: "9876543210", password: "secret-123" })).body.token;
  const o = (await api.post("/api/orders").set(auth(other)).send({ items: [{ productId: 1, qty: 1 }], address }).expect(201)).body;
  await api.get(`/api/orders/${o.id}`).set(auth(cust)).expect(404);
  await api.post(`/api/orders/${o.id}/cancel`).set(auth(cust)).expect(404);
  await api.get(`/api/orders/${o.id}/invoice`).set(auth(cust)).expect(404);
  await api.patch(`/api/admin/orders/${o.id}`).set(auth(cust)).send({ status: "delivered" }).expect(403);
});

test("prices come from the database, not the request", async () => {
  const p = (await api.get("/api/products/2")).body;
  const o = (await api.post("/api/orders").set(auth(cust)).send({ items: [{ productId: 2, qty: 1, price: 1 }], address, total: 1 }).expect(201)).body;
  assert.equal(o.items[0].price, p.price);
  assert.equal(o.subtotal, p.price);
  await api.post(`/api/orders/${o.id}/cancel`).set(auth(cust)).expect(200);
});

test("one account can't hold stock with endless unconfirmed orders", async () => {
  const t = (await api.post("/api/auth/register").send({ name: "Bulk", email: "bulk@sec.test", phone: "9876543210", password: "secret-123" })).body.token;
  for (let i = 0; i < config.maxOpenOrders; i++) await api.post("/api/orders").set(auth(t)).send({ items: [{ productId: 3, qty: 1 }], address }).expect(201);
  const r = await api.post("/api/orders").set(auth(t)).send({ items: [{ productId: 3, qty: 1 }], address }).expect(429);
  assert.match(r.body.message, /waiting for confirmation/);
});

test("double cancel puts stock back only once", async () => {
  const before = (await api.get("/api/products/4")).body.stock;
  const o = (await api.post("/api/orders").set(auth(cust)).send({ items: [{ productId: 4, qty: 2 }], address }).expect(201)).body;
  const results = await Promise.all([1, 2, 3].map(() => api.post(`/api/orders/${o.id}/cancel`).set(auth(cust))));
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.equal((await api.get("/api/products/4")).body.stock, before);
  // Admin cancelling at the same moment as the customer: still only once.
  const o2 = (await api.post("/api/orders").set(auth(cust)).send({ items: [{ productId: 4, qty: 1 }], address }).expect(201)).body;
  await Promise.all([api.post(`/api/orders/${o2.id}/cancel`).set(auth(cust)), api.patch(`/api/admin/orders/${o2.id}`).set(auth(admin)).send({ status: "cancelled" })]);
  assert.equal((await api.get("/api/products/4")).body.stock, before);
});

test("links must be http(s): no javascript: URLs", async () => {
  const bad = "javascript:alert(document.cookie)";
  const o = (await api.post("/api/orders").set(auth(cust)).send({ items: [{ productId: 5, qty: 1 }], address }).expect(201)).body;
  await api.post(`/api/admin/orders/${o.id}/ship`).set(auth(admin)).send({ mode: "manual", courier: "Delhivery", awb: "AWB12345", trackingUrl: bad }).expect(400);
  await api.post(`/api/admin/orders/${o.id}/ship`).set(auth(admin)).send({ mode: "manual", courier: "Delhivery", awb: "AWB12345", trackingUrl: "https://www.delhivery.com/track/AWB12345" }).expect(200);
  await api.patch("/api/admin/products/1").set(auth(admin)).send({ image: bad }).expect(400);
  await api.patch("/api/admin/products/1").set(auth(admin)).send({ images: ["data:text/html,<script>1</script>"] }).expect(400);
  await api.post("/api/admin/collections").set(auth(admin)).send({ name: "Evil", image: bad }).expect(400);
});

test("CORS: production allows only the configured storefront", async () => {
  // Checked in a separate production-mode process: with CORS_ORIGIN, only that site; without it, none.
  const { execFileSync } = require("child_process");
  const probe = `const r=require("supertest");const a=require("./src/app");
    Promise.all([r(a).get("/").set("Origin","https://evil.example"),r(a).get("/").set("Origin","https://shop.example")])
    .then(([e,s])=>{console.log(JSON.stringify([e.headers["access-control-allow-origin"]||null,s.headers["access-control-allow-origin"]||null]));process.exit(0)})`;
  const run = (env) => JSON.parse(execFileSync(process.execPath, ["-e", probe], { cwd: __dirname + "/..", env: { ...process.env, NODE_ENV: "production",
    MONGODB_URI: "mongodb://127.0.0.1:1/none", JWT_SECRET: "x".repeat(40), ...env }, encoding: "utf8" }).trim().split("\n").pop());
  assert.deepEqual(run({ CORS_ORIGIN: "https://shop.example" }), [null, "https://shop.example"]);
  assert.deepEqual(run({ CORS_ORIGIN: "" }), [null, null]);
});

test("mobile number is required at sign-up and stored as 10 digits", async () => {
  const base = { name: "Kiran", password: "secret-123" };
  const noPhone = await api.post("/api/auth/register").send({ ...base, email: "k1@sec.test" }).expect(400);
  assert.equal(noPhone.body.details[0].field, "phone");
  for (const bad of ["", "12345", "5876543210", "98765432101", "abcdefghij"]) {
    await api.post("/api/auth/register").send({ ...base, email: "k1@sec.test", phone: bad }).expect(400);
  }
  const ok = await api.post("/api/auth/register").send({ ...base, email: "k2@sec.test", phone: "+91 98765-43210" }).expect(201);
  assert.equal(ok.body.user.phone, "9876543210");
  const t = ok.body.token;
  assert.equal((await api.patch("/api/auth/me").set(auth(t)).send({ phone: "07012345678" }).expect(200)).body.phone, "7012345678");
  await api.patch("/api/auth/me").set(auth(t)).send({ phone: "" }).expect(400); // can't remove it
  await api.post("/api/addresses").set(auth(t)).send({ ...address, phone: "12345" }).expect(400);
  assert.equal((await api.post("/api/addresses").set(auth(t)).send({ ...address, phone: "+919876500000" }).expect(201)).body[0].phone, "9876500000");
});

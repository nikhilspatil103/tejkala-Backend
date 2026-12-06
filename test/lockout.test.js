// Account lockout, admin session length, password hashing, public endpoint list.
// Runs against a throwaway in-memory database (NODE_ENV=test).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");

process.env.ADMIN_EMAIL = "admin@test.local";
process.env.ADMIN_PASSWORD = "admin-pass-123";
const app = require("../src/app");
const User = require("../src/models/User");
const { connectDB, disconnectDB } = require("../src/db");

const api = request(app);
const login = (email, password) => api.post("/api/auth/login").send({ email, password });

before(async () => {
  await connectDB();
  await api.post("/api/auth/register").send({ name: "Lock Test", email: "lock@sec.test", phone: "9876543210", password: "right-pass-1" }).expect(201);
});
after(async () => { await disconnectDB(); });

test("10 wrong passwords lock the account, even with the right password", async () => {
  for (let i = 1; i < 10; i++) await login("lock@sec.test", "wrong-pass").expect(401);
  const locked = await login("lock@sec.test", "wrong-pass").expect(429);
  assert.match(locked.body.message, /locked for 15 minutes/);
  const still = await login("lock@sec.test", "right-pass-1").expect(429);
  assert.match(still.body.message, /locked for \d+ more minute/);

  // Lock runs out: the right password works again and the counter starts over.
  await User.updateOne({ email: "lock@sec.test" }, { $set: { lockUntil: new Date(Date.now() - 1000) } });
  const ok = await login("lock@sec.test", "right-pass-1").expect(200);
  assert.equal(ok.body.user.failedLogins, undefined); // never sent to the browser
  assert.equal(ok.body.user.lockUntil, undefined);
  const u = await User.findOne({ email: "lock@sec.test" }).select("+failedLogins +lockUntil");
  assert.equal(u.failedLogins, 0);
  assert.equal(u.lockUntil, undefined);
});

test("a successful login resets the wrong-password count", async () => {
  await login("lock@sec.test", "wrong-pass").expect(401);
  await login("lock@sec.test", "right-pass-1").expect(200);
  const u = await User.findOne({ email: "lock@sec.test" }).select("+failedLogins");
  assert.equal(u.failedLogins, 0);
});

test("admin sessions last 12 hours, customer sessions 7 days", async () => {
  const admin = jwt.decode((await login("admin@test.local", "admin-pass-123").expect(200)).body.token);
  assert.equal(admin.exp - admin.iat, 12 * 3600);
  const cust = jwt.decode((await login("lock@sec.test", "right-pass-1").expect(200)).body.token);
  assert.equal(cust.exp - cust.iat, 7 * 24 * 3600);
});

test("passwords are hashed at cost 12; old cost-10 hashes upgrade at login", async () => {
  const u = await User.findOne({ email: "lock@sec.test" }).select("+password");
  assert.equal(bcrypt.getRounds(u.password), 12);

  await User.collection.insertOne({ name: "Old Hash", email: "old@sec.test", phone: "9876543211", role: "customer",
    password: bcrypt.hashSync("old-pass-123", 10), tokenVersion: 0, cart: [], wishlist: [], addresses: [] });
  await login("old@sec.test", "old-pass-123").expect(200);
  const upgraded = await User.findOne({ email: "old@sec.test" }).select("+password");
  assert.equal(bcrypt.getRounds(upgraded.password), 12);
  await login("old@sec.test", "old-pass-123").expect(200); // still the same password
});

test("passwords over 72 bytes are refused, not cut short", async () => {
  const res = await api.post("/api/auth/register")
    .send({ name: "Long Pass", email: "long@sec.test", phone: "9876543212", password: "a".repeat(73) }).expect(400);
  assert.match(JSON.stringify(res.body), /too long/);
});

test("the public endpoint list doesn't mention admin routes", async () => {
  const res = await api.get("/api").expect(200);
  assert.doesNotMatch(JSON.stringify(res.body), /admin/i);
});

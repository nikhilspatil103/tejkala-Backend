/* Checks the CLOUDINARY_* settings in .env (or the environment):
     1. that the API key and secret belong together (and to that cloud name),
     2. that a signed upload works, and with which signing method.
   It uploads a 1-pixel test image and deletes it straight away.
   Run:  npm run check:cloudinary                                        */
require("dotenv").config();
const crypto = require("crypto");

const env = (k) => (process.env[k] || "").trim();
const cloud = env("CLOUDINARY_CLOUD_NAME");
const key = env("CLOUDINARY_API_KEY");
const secret = env("CLOUDINARY_API_SECRET");
const folder = env("CLOUDINARY_FOLDER") || "tejokaya/products";

const raw = (k) => process.env[k] || "";
const show = (k) => {
  const v = raw(k);
  const notes = [];
  if (v !== v.trim()) notes.push("has spaces or a line break at the start/end (now ignored)");
  if (/\s/.test(v.trim())) notes.push("has a space INSIDE it: copy it again");
  if (k.endsWith("SECRET") && /[•*]/.test(v)) notes.push("looks like the hidden (dotted) value: reveal it, then copy");
  const shown = k.endsWith("SECRET") ? `${v.trim().length} characters` : `"${v.trim()}"`;
  console.log(`  ${k}: ${v ? shown : "MISSING"}${notes.length ? `  ⚠ ${notes.join("; ")}` : ""}`);
};

const sign = (params, algo) => crypto.createHash(algo)
  .update(Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&") + secret).digest("hex");

async function tryUpload(algo) {
  const params = { folder, public_id: "signature-check", overwrite: "true", timestamp: Math.round(Date.now() / 1000) };
  const form = new FormData();
  Object.entries(params).forEach(([k, v]) => form.append(k, String(v)));
  form.append("api_key", key);
  form.append("signature", sign(params, algo));
  form.append("file", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=");
  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/upload`, { method: "POST", body: form });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

async function remove(publicId) {
  const params = { public_id: publicId, timestamp: Math.round(Date.now() / 1000) };
  const form = new FormData();
  Object.entries(params).forEach(([k, v]) => form.append(k, String(v)));
  form.append("api_key", key);
  form.append("signature", sign(params, "sha1"));
  await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/destroy`, { method: "POST", body: form }).catch(() => {});
}

(async () => {
  console.log("Settings:");
  ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"].forEach(show);
  if (!cloud || !key || !secret) { console.log("\n✗ Fill in all three in .env first."); process.exit(1); }

  // 1. Do the key and secret belong together? (read-only call)
  const ping = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/ping`, {
    headers: { Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}` },
  });
  if (ping.status === 401) {
    console.log("\n✗ Cloudinary rejected this API key + secret pair.");
    console.log("  Copy the API Key and API Secret again from the SAME row (Settings → API Keys),");
    console.log("  and check the cloud name is the one shown at the top of that page.");
    process.exit(1);
  }
  if (!ping.ok) { console.log(`\n✗ Cloudinary answered ${ping.status}: is the cloud name right?`); process.exit(1); }
  console.log("\n✓ API key, secret and cloud name match.");

  // 2. Signed upload, the way the admin page does it.
  for (const algo of ["sha1", "sha256"]) {
    const r = await tryUpload(algo);
    if (r.ok) {
      await remove(r.data.public_id);
      console.log(`✓ Signed upload works with ${algo.toUpperCase()} (test image uploaded and deleted).`);
      if (algo === "sha256") console.log('  → Set CLOUDINARY_SIGNATURE_ALGORITHM = sha256 on Render.');
      else console.log("  Put the same three values on Render and uploads will work.");
      process.exit(0);
    }
    console.log(`  ${algo.toUpperCase()}: ${r.data.error?.message || "failed"}`);
  }
  console.log("\n✗ Uploads are refused even though the keys match: check Settings → Security in Cloudinary");
  console.log("  (for example, that signed uploads aren't restricted).");
  process.exit(1);
})();

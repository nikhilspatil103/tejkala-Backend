/* Checks IMAGEKIT_PRIVATE_KEY in .env (or the environment): uploads a
   1-pixel test image, opens it through its public link, then deletes it.
   Run:  npm run check:imagekit                                          */
require("dotenv").config();
const config = require("../src/config");
const { uploadPhoto, deletePhoto } = require("../src/utils/imagekit");

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");

(async () => {
  const key = config.imagekit.privateKey;
  const raw = process.env.IMAGEKIT_PRIVATE_KEY || "";
  console.log(`IMAGEKIT_PRIVATE_KEY: ${!key ? "MISSING" : `${key.length} characters`}`
    + (raw !== raw.trim() ? "  (had spaces or a line break at the ends: now ignored)" : ""));
  if (!key) { console.log("\n✗ Add IMAGEKIT_PRIVATE_KEY to .env first."); process.exit(1); }
  if (!key.startsWith("private_")) console.log("  ⚠ Private keys start with \"private_\". Is this the PUBLIC key by mistake?");

  try {
    const { url, fileId } = await uploadPhoto(PIXEL, { fileName: "check-pixel.png", type: "image/png" });
    console.log(`\n✓ Upload works: ${url}`);
    const res = await fetch(url);
    console.log(res.ok ? "✓ The public link opens." : `✗ The link answered ${res.status}.`);
    await deletePhoto(fileId);
    console.log("✓ Test image deleted. Put the same key on Render and uploads will work.");
    process.exit(res.ok ? 0 : 1);
  } catch (e) {
    console.log(`\n✗ ${e.message}`);
    console.log("  Copy the PRIVATE key again: ImageKit dashboard → Developer options → API keys.");
    process.exit(1);
  }
})();

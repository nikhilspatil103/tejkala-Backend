const config = require("../config");
const HttpError = require("./httpError");

/* ImageKit photo storage (https://imagekit.io). Our server uploads with the
   account's private key, which never leaves the server; ImageKit answers
   with the photo's public link and serves it from its own fast network.
   Upload API: https://imagekit.io/docs/api-reference/upload-file/upload-file */

const UPLOAD_URL = "https://upload.imagekit.io/api/v1/files/upload";
const FILES_URL = "https://api.imagekit.io/v1/files";

// ImageKit's API takes the private key as the user name, with no password.
const authHeader = () => `Basic ${Buffer.from(`${config.imagekit.privateKey}:`).toString("base64")}`;

async function failed(res, what) {
  const data = await res.json().catch(() => ({}));
  const hint = res.status === 401 || res.status === 403 ? " Check IMAGEKIT_PRIVATE_KEY." : "";
  return new HttpError(502, `Photo storage refused the ${what}: ${data.message || res.status}.${hint}`);
}

/* Stores a photo and returns { url, fileId }. */
async function uploadPhoto(buffer, { fileName, type }) {
  const form = new FormData();
  form.append("file", new Blob([buffer], { type }), fileName);
  form.append("fileName", fileName);
  form.append("folder", config.imagekit.folder);
  form.append("useUniqueFileName", "true");
  const res = await fetch(UPLOAD_URL, { method: "POST", headers: { Authorization: authHeader() }, body: form });
  if (!res.ok) throw await failed(res, "upload");
  const data = await res.json();
  return { url: data.url, fileId: data.fileId };
}

async function deletePhoto(fileId) {
  const res = await fetch(`${FILES_URL}/${encodeURIComponent(fileId)}`, { method: "DELETE", headers: { Authorization: authHeader() } });
  if (!res.ok && res.status !== 404) throw await failed(res, "delete");
}

/* What kind of image the bytes really are (never trust the file name or the
   browser's label): only JPG, PNG and WebP are stored. */
function sniffImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: "jpg", type: "image/jpeg" };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: "png", type: "image/png" };
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return { ext: "webp", type: "image/webp" };
  return null;
}

module.exports = { uploadPhoto, deletePhoto, sniffImage };

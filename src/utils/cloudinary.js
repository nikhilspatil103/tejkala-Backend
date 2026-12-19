const crypto = require("crypto");
const config = require("../config");

/* Signature for a direct browser → Cloudinary upload. The browser sends the
   file straight to Cloudinary; our API secret never leaves the server.
   https://cloudinary.com/documentation/upload_images#generating_authentication_signatures */
function uploadSignature() {
  const { cloudName, apiKey, apiSecret, folder, signatureAlgorithm } = config.cloudinary;
  const timestamp = Math.round(Date.now() / 1000);
  const params = { folder, timestamp };
  const toSign = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&");
  const signature = crypto.createHash(signatureAlgorithm).update(toSign + apiSecret).digest("hex");
  return { cloudName, apiKey, folder, timestamp, signature, uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/image/upload` };
}

module.exports = { uploadSignature };

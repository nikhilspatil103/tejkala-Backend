const net = require("net");
const { ipKeyGenerator } = require("express-rate-limit");

/* The visitor's real IP, for rate limits.
   Render sits behind Cloudflare, which puts the visitor's address in
   CF-Connecting-IP (and refuses requests that try to set it themselves).
   req.ip would be one of Cloudflare's own addresses, which change from request
   to request and are shared by many visitors. */
function clientIp(req) {
  const cf = (req.get("cf-connecting-ip") || "").trim();
  return net.isIP(cf) ? cf : req.ip;
}

// IPv6 visitors are grouped by their /56 network, as one home connection gets a whole block.
const rateKey = (req) => ipKeyGenerator(clientIp(req));

module.exports = { clientIp, rateKey };

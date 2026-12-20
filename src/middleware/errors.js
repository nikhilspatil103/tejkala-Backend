const config = require("../config");

function notFound(req, res) {
  res.status(404).json({ message: `Not found: ${req.method} ${req.originalUrl}` });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let status = err.status || err.statusCode || 500;
  let message = err.message || "Something went wrong";

  if (err.type === "entity.parse.failed") { status = 400; message = "Malformed JSON body"; }
  if (err.type === "entity.too.large") { status = 413; message = "That file is too large"; }
  if (err.code === 11000) { status = 409; message = `That ${Object.keys(err.keyValue || {})[0] || "value"} is already in use`; }
  if (err.name === "ValidationError") { status = 400; }
  if (err.name === "CastError") { status = 400; message = "Invalid id"; }

  if (status >= 500) {
    console.error(err);
    if (config.isProd) message = "Something went wrong";
  }
  res.status(status).json({ message, ...(err.details ? { details: err.details } : {}) });
}

module.exports = { notFound, errorHandler };

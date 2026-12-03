const HttpError = require("../utils/httpError");

/* validate({ body, query, params }) — each a zod schema. Parsed values
   replace the raw ones (query lands on req.valid.query: it is read-only in Express 5). */
function validate(schemas) {
  return (req, res, next) => {
    req.valid = {};
    for (const part of ["body", "query", "params"]) {
      if (!schemas[part]) continue;
      const result = schemas[part].safeParse(req[part] ?? {});
      if (!result.success) {
        const details = result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message }));
        throw new HttpError(400, "Invalid request", details);
      }
      req.valid[part] = result.data;
    }
    next();
  };
}

module.exports = validate;

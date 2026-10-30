const Joi = require("joi");
const { validate } = require("../middleware/validation.middleware");

// List endpoints accept ?page=1&pageSize=10 (pageSize max 100, default 10) and add meta: { total, page, pageSize, totalPages }.
// Both are optional: without them the whole list comes back, as before, so existing screens keep working.
// ponytail: pages are cut here, after the procedure returns every row. That keeps responses small, but the database still
// reads the full list; when lists reach thousands of rows, ask the DB team for @PageNumber/@PageSize (OFFSET/FETCH) and pass them through.
const PAGE_KEYS = {
  page: Joi.number().integer().min(1),
  pageSize: Joi.number().integer().min(1).max(100),
};
const pageable = validate(Joi.object(PAGE_KEYS), { source: "query" });

function paginate(rows, { page, pageSize } = {}) {
  const total = rows.length;
  if (!page && !pageSize) return { data: rows, meta: { total, page: 1, pageSize: total, totalPages: total ? 1 : 0 } };
  const p = page || 1;
  const size = pageSize || 10;
  return { data: rows.slice((p - 1) * size, p * size), meta: { total, page: p, pageSize: size, totalPages: Math.ceil(total / size) } };
}

module.exports = { PAGE_KEYS, pageable, paginate };

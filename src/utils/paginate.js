const Joi = require("joi");
const { validate } = require("../middleware/validation.middleware");
const { ApiError } = require("../middleware/error.middleware");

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

// ---- search + filters (server-side, over the WHOLE list, before paging) ---------------------------------------------
// GET /list?search=raghu&filter[BloodGroup]=B%2B&page=2&pageSize=10
//  - search: every word must appear somewhere in the row (any column; names, phone, MRN, dates, ids...), case-insensitive.
//    Phone numbers also match without spaces/dashes/brackets. Password/hash columns are never searched.
//  - filter[Column]=value: exact (case-insensitive) match on one column; an empty value means "All". Unknown column -> 400
//    listing the real column names. "+" must be sent as %2B (blood groups B+, O+...): use encodeURIComponent.
//  - meta.total counts the rows AFTER search/filters; meta.overallTotal counts them BEFORE (for "56 total patients" badges).
const LIST_KEYS = {
  ...PAGE_KEYS,
  search: Joi.string().trim().max(100).empty(""),
  filter: Joi.object().pattern(Joi.string().trim().max(60), Joi.string().trim().max(100).allow("")),
};
const listable = validate(Joi.object(LIST_KEYS), { source: "query" });

const SKIP_COLUMNS = /hash|password|secret/i;
const cell = (v) => {
  if (v === null || v === undefined || Buffer.isBuffer(v)) return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 16).replace("T", " "); // 2026-10-27 09:15
  return String(v);
};
const squash = (s) => s.replace(/[\s().-]/g, "");

function refine(rows, { search, filter } = {}) {
  let out = rows;

  const wanted = Object.entries(filter || {}).filter(([, value]) => value !== "");
  if (wanted.length) {
    const columns = [...new Set(rows.flatMap(Object.keys))].filter((c) => !SKIP_COLUMNS.test(c));
    for (const [name, value] of wanted) {
      const column = columns.find((c) => c.toLowerCase() === name.toLowerCase());
      if (!column) {
        if (columns.length) throw new ApiError(400, `Can't filter by "${name}". Available columns: ${columns.join(", ")}.`);
        continue; // empty list: nothing to filter
      }
      out = out.filter((row) => cell(row[column]).trim().toLowerCase() === value.toLowerCase());
    }
  }

  if (search) {
    const words = search.toLowerCase().split(/\s+/);
    out = out.filter((row) => {
      const text = Object.entries(row).filter(([k]) => !SKIP_COLUMNS.test(k)).map(([, v]) => cell(v)).join(" ").toLowerCase();
      const squashed = squash(text);
      return words.every((w) => text.includes(w) || (squash(w).length >= 3 && squashed.includes(squash(w))));
    });
  }
  return out;
}

const isRefined = ({ search, filter } = {}) => Boolean(search) || Object.values(filter || {}).some((v) => v !== "");

// search + filters + paging in one call: { data, meta: { total, page, pageSize, totalPages, overallTotal } }
function listPage(rows, query = {}) {
  const { data, meta } = paginate(refine(rows, query), query);
  return { data, meta: { ...meta, overallTotal: rows.length } };
}

// ponytail: all of this runs in Node on the full list. Fine for hundreds or a few thousand rows; at that point ask the DB team
// for @Search / @PageNumber / @PageSize (OFFSET/FETCH) + a total-count column, and swap the body of listPage() for them.
// Pharmacy lists use pageNumber / pageSize, opt-in: pageSize 0 (or missing) returns every row. meta.totalRows = rows
// matching the request before paging. Pages are cut in Node after the procedure returns, as in paginate() above.
const PHARMACY_PAGE_KEYS = {
  pageNumber: Joi.number().integer().min(1).empty("").default(1),
  pageSize: Joi.number().integer().min(0).max(100000).empty("").default(0),
};
function pharmacyPage(rows, { pageNumber = 1, pageSize = 0 } = {}) {
  const { data, meta } = pageSize ? paginate(rows, { page: pageNumber, pageSize }) : paginate(rows);
  return { data, meta: { pageNumber, pageSize, count: data.length, totalRows: meta.total } };
}

module.exports = { PAGE_KEYS, LIST_KEYS, pageable, listable, paginate, refine, isRefined, listPage, PHARMACY_PAGE_KEYS, pharmacyPage };
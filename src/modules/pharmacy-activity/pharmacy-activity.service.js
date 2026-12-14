const { runSp } = require("../../utils/sp");

// sp_Pharmacy_GetActivityLog reads the entries written by sp_LogPharmacyActivity, newest first.
// The match count can come back on every row or as its own row; either way it moves into meta.
const countOf = (row) => row.TotalRows ?? row.total_rows ?? row.TotalCount;
const isCountRow = (row) => countOf(row) !== undefined && Object.keys(row).length === 1;

async function list(loggedInUserId, { search, category, fromDate, toDate, pageNumber, pageSize }) {
  const rows = await runSp(
    `EXEC dbo.sp_Pharmacy_GetActivityLog @LoggedInUserId = :loggedInUserId, @Search = :search, @Category = :category,
      @FromDate = :fromDate, @ToDate = :toDate, @PageNumber = :pageNumber, @PageSize = :pageSize`,
    { loggedInUserId, search, category, fromDate, toDate, pageNumber, pageSize }
  );
  const countRow = rows.find(isCountRow);
  const items = rows.filter((r) => !isCountRow(r)).map(({ TotalRows, total_rows, TotalCount, ...row }) => row);
  const counted = countRow ? countOf(countRow) : rows[0] && countOf(rows[0]);
  return {
    items,
    meta: { pageNumber, pageSize, count: items.length, totalRows: Number(counted ?? items.length) },
  };
}

module.exports = { list };

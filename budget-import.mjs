// Shared by the SQLite transaction and Pages' single storage commit.
export function budgetRows(rows) {
  function check(ok) {
    if (!ok)
      throw Object.assign(Error("预算表格式或金额无效，最多 1000 行"), {
        status: 422,
      });
  }
  check(Array.isArray(rows) && rows.length && rows.length <= 1000);
  return rows.map((row) => {
    check(Array.isArray(row) && row.length === 6);
    row
      .slice(0, 3)
      .forEach((v, i) =>
        check(
          typeof v === "string" && v.length <= 100 && (i === 1 || v.trim()),
        ),
      );
    row
      .slice(3)
      .forEach((v) =>
        check(
          v === null ||
            (Number.isSafeInteger(v) && v >= 0 && v <= 9000000000000),
        ),
      );
    return row;
  });
}

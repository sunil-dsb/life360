import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ts = require(path.resolve(__dirname, "../../../../../node_modules/typescript"));

function loadTs(filePath) {
  const resolved = path.resolve(filePath);
  const source = fs.readFileSync(resolved, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  new Function("exports", "require", "module", outputText)(mod.exports, require, mod);
  return mod.exports;
}

const dates = loadTs(path.resolve(__dirname, "..", "historyDate.ts"));
const {
  MAX_HISTORY_DAY_OFFSET,
  addLocalDays,
  canGoToNewerDay,
  canGoToOlderDay,
  clampDayOffset,
  formatDayHeading,
  getDayDate,
  getDayOffsetFromDate,
  getHistoryDayCells,
  getLocalDayRange,
  getMonthGrid,
  startOfLocalDay,
  stepDayOffset,
} = dates;

// Monday, 21 December 2026, mid-afternoon local time.
const NOW = new Date(2026, 11, 21, 15, 40, 0);

test("local day range is midnight to next midnight", () => {
  const { start, end } = getLocalDayRange(0, NOW);
  assert.equal(start.getFullYear(), 2026);
  assert.equal(start.getMonth(), 11);
  assert.equal(start.getDate(), 21);
  assert.equal(start.getHours(), 0);
  assert.equal(start.getMinutes(), 0);
  assert.equal(end.getDate(), 22);
  assert.equal(end.getHours(), 0);
  assert.equal(end.getTime() - start.getTime(), 24 * 60 * 60 * 1000);
});

test("retention window is exactly 30 local days", () => {
  assert.equal(MAX_HISTORY_DAY_OFFSET, 29);
  const earliest = getDayDate(MAX_HISTORY_DAY_OFFSET, NOW);
  assert.equal(getDayOffsetFromDate(earliest, NOW), 29);
  assert.equal(getDayOffsetFromDate(addLocalDays(earliest, -1), NOW), null);
  assert.equal(getDayOffsetFromDate(addLocalDays(startOfLocalDay(NOW), 1), NOW), null);
  assert.equal(clampDayOffset(50), 29);
  assert.equal(clampDayOffset(-3), 0);
});

test("day headings read naturally", () => {
  assert.match(formatDayHeading(0, NOW), /^Today, 21 December$/);
  assert.match(formatDayHeading(1, NOW), /^Yesterday, 20 December$/);
  assert.match(formatDayHeading(2, NOW), /^Saturday, 19 December$/);
});

test("date strip lists all 30 days oldest to today with the selection marked", () => {
  const cells = getHistoryDayCells(2, NOW);
  assert.equal(cells.length, 30);
  assert.equal(cells[0].dayOffset, MAX_HISTORY_DAY_OFFSET);
  assert.equal(cells[cells.length - 1].dayOffset, 0);
  assert.deepEqual(
    cells.map((cell) => cell.dayOffset),
    Array.from({ length: 30 }, (_, index) => MAX_HISTORY_DAY_OFFSET - index),
  );
  const selected = cells.filter((cell) => cell.isSelected);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].dayOffset, 2);
  assert.equal(selected[0].dayNumber, 19);
  assert.equal(cells[cells.length - 1].isToday, true);
  assert.equal(cells[cells.length - 1].weekday, "Mo");
});

test("day arrows move one calendar day and clamp at the retention edges", () => {
  // Monday 21 December 2026 -> Sunday 20 December, not the previous Monday.
  assert.equal(stepDayOffset(0, "older"), 1);
  assert.equal(getDayDate(stepDayOffset(0, "older"), NOW).getDay(), 0);
  assert.equal(getDayDate(stepDayOffset(1, "older"), NOW).getDate(), 19);
  assert.equal(stepDayOffset(2, "newer"), 1);
  assert.equal(stepDayOffset(0, "newer"), 0);
  assert.equal(stepDayOffset(MAX_HISTORY_DAY_OFFSET, "older"), MAX_HISTORY_DAY_OFFSET);
  assert.equal(canGoToOlderDay(0), true);
  assert.equal(canGoToOlderDay(MAX_HISTORY_DAY_OFFSET), false);
  assert.equal(canGoToNewerDay(0), false);
  assert.equal(canGoToNewerDay(1), true);
});

test("month grid aligns to Monday and marks only in-range days selectable", () => {
  const monthStart = new Date(2026, 11, 1);
  const cells = getMonthGrid(monthStart, 0, NOW);
  // 1 Dec 2026 is a Tuesday, so one leading blank (Monday).
  assert.equal(cells[0].date, null);
  assert.equal(cells[1].dayNumber, 1);
  const day21 = cells.find((cell) => cell.dayNumber === 21);
  assert.equal(day21?.isToday, true);
  assert.equal(day21?.isSelected, true);
  assert.equal(day21?.dayOffset, 0);
  const day22 = cells.find((cell) => cell.dayNumber === 22);
  assert.equal(day22?.dayOffset, null);
  assert.equal(day22?.isToday, false);
});

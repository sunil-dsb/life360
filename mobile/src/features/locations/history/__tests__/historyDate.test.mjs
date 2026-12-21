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
  canGoToNewerWeek,
  canGoToOlderWeek,
  clampDayOffset,
  formatDayHeading,
  getDayDate,
  getDayOffsetFromDate,
  getLocalDayRange,
  getMonthGrid,
  getWeekDays,
  getWeekStart,
  shiftDayOffsetByWeek,
  startOfLocalDay,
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

test("week strip starts on Monday and disables future days", () => {
  const cells = getWeekDays(startOfLocalDay(NOW), NOW);
  assert.equal(cells.length, 7);
  assert.equal(cells[0].date.getDay(), 1);
  assert.equal(cells[0].dayNumber, 21);
  assert.equal(cells[0].isSelected, true);
  assert.equal(cells[0].isToday, true);
  assert.equal(cells[0].disabled, false);
  assert.equal(cells[1].disabled, true);
  assert.equal(cells[6].date.getDay(), 0);
});

test("week strip shows the previous week and disables days older than 30 days", () => {
  const cells = getWeekDays(getDayDate(29, NOW), NOW);
  assert.equal(cells.every((cell) => cell.disabled || cell.dayOffset === 29), true);
  assert.equal(cells.filter((cell) => !cell.disabled).length, 1);
  assert.equal(cells.find((cell) => !cell.disabled)?.dayNumber, 22);
});

test("week navigation cannot leave the retention window", () => {
  assert.equal(canGoToNewerWeek(startOfLocalDay(NOW), NOW), false);
  assert.equal(canGoToOlderWeek(startOfLocalDay(NOW), NOW), true);
  assert.equal(canGoToNewerWeek(getDayDate(7, NOW), NOW), true);
  assert.equal(canGoToOlderWeek(getDayDate(29, NOW), NOW), false);
  assert.equal(shiftDayOffsetByWeek(0, "older"), 7);
  assert.equal(shiftDayOffsetByWeek(7, "newer"), 0);
  assert.equal(shiftDayOffsetByWeek(25, "older"), 29);
  assert.equal(shiftDayOffsetByWeek(2, "newer"), 0);
});

test("week start is Monday", () => {
  const monday = getWeekStart(NOW);
  assert.equal(monday.getDay(), 1);
  assert.equal(monday.getDate(), 21);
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

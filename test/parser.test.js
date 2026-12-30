import { test } from "node:test";
import assert from "node:assert/strict";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { parseStatement } from "../public/parser.js";
import { periodFor, profitAndLoss, mergeStatement, suggestRules, matches, flatRate, paymentIs } from "../public/rules.js";
import { toCsv, transactionRows, monthlySummaries, latestBalance, toBackup, parseBackup } from "../public/data.js";
import { combine, chartSlots } from "../public/dashboard.js";
import { makePdf, columnLayout, signedLayout } from "./sample.js";

async function read(layout) {
  const task = getDocument({ data: makePdf(layout) });
  const doc = await task.promise;
  const content = await (await doc.getPage(1)).getTextContent();
  await task.destroy();
  return parseStatement(content.items.map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], width: i.width, page: 1 })));
}

test("reads paid out / paid in columns", async () => {
  const rows = await read(columnLayout);
  assert.deepEqual(rows.map((r) => [r.date, r.description, r.amount]), [
    ["2026-11-03", "SHELL GARAGE", -6000],
    ["2026-11-03", "CLIENT PAYMENT ACME LTD INVOICE 104", 120000],
    ["2026-11-14", "TESCO STORES", -2350],
    ["2026-11-14", "TESCO STORES", -2350],
    ["2026-12-16", "ROYAL MAIL", -845],
  ]);
  assert.ok(rows.every((r) => r.check !== false && !r.guessed));
});

test("reads a signed amount column listed newest first", async () => {
  const rows = await read(signedLayout);
  assert.deepEqual(rows.map((r) => r.amount), [-3000, 15000, -5000]);
  assert.deepEqual(rows.map((r) => r.check), [true, true, null]);
});

test("applies rules, monthly periods and refunds", async () => {
  const rows = await read(columnLayout);
  rows.push({ date: "2026-11-10", description: "SHELL GARAGE REFUND", amount: 1000, balance: null });
  const rules = [
    { contains: "shell", direction: "any", type: "business", category: "Vehicle and travel" },
    { contains: "acme", direction: "in", type: "business", category: "Sales" },
    { contains: "tesco", direction: "out", type: "personal", category: "" },
  ];
  assert.deepEqual(periodFor("2026-11-03", 15), { start: "2026-10-15", end: "2026-11-14" });
  assert.deepEqual(periodFor("2027-02-28", 31), { start: "2027-02-28", end: "2027-03-30" });
  const report = profitAndLoss(rows, rules, { start: "2026-11-01", end: "2026-11-30" });
  assert.equal(report.totalIncome, 120000);
  assert.equal(report.totalExpenses, 5000);
  assert.equal(report.profit, 115000);
  assert.equal(report.unsorted, 0);
});

test("suggests one rule per payee, only guessing clear cases", () => {
  const tx = (description, amount) => ({ date: "2026-12-01", description, amount });
  const list = [
    tx("Contactless Payment TESCO STORES 1000 LEEDS GOOGLE ****1234", -900),
    tx("TESCO STORES LONDON", -100),
    tx("Google GOOGLE*ONE London", -159),
    tx("Bank credit DWP UC FASTER PAYM", 50000),
    tx("Payment to A PERSON", -2000),
  ];
  const found = suggestRules(list, []);
  assert.deepEqual(found.map((s) => [s.contains, s.count, s.type]), [
    ["TESCO STORES", 2, "personal"], ["DWP UC", 1, "personal"], ["A PERSON", 1, ""], ["Google", 1, ""],
  ]);
  const google = { contains: "Google", direction: "out" };
  assert.equal(matches(google, list[0]), false, "the phone wallet tag is not a Google payment");
  assert.equal(suggestRules(list, found.map((s) => ({ ...s, type: "personal" }))).length, 0);
});

test("works out use of home by either method, and the phone share", () => {
  const tx = (description, amount) => ({ date: "2026-12-05", description, amount });
  const list = [tx("CITY WATER", -4000), tx("COUNCIL", -3000), tx("BROADBAND CO", -5000)];
  const rules = [
    { contains: "water", direction: "any", type: "household", category: "" },
    { contains: "council", direction: "any", type: "household", category: "" },
    { contains: "broadband", direction: "any", type: "phone", category: "" },
  ];
  const period = { start: "2026-12-01", end: "2026-12-31" };
  const home = { method: "rooms", roomsUsed: 1, roomsTotal: 5, phonePercent: 20, hours: { "2026-12-01": 60 } };

  const rooms = profitAndLoss(list, rules, period, home);
  assert.deepEqual(rooms.home, { bills: 7000, rooms: 1400, flat: 1800 });
  assert.deepEqual(rooms.expenses, { "Use of home (share of bills)": 1400, "Telephone and internet": 1000 });
  assert.equal(rooms.profit, -2400);

  const flat = profitAndLoss(list, rules, period, { ...home, method: "flat" });
  assert.equal(flat.totalExpenses, 1800 + 1000);
  assert.equal(profitAndLoss(list, rules, period, { ...home, timePercent: 50 }).home.rooms, 700);
  assert.equal(profitAndLoss(list, rules, period).totalExpenses, 0, "nothing is claimed until it is set up");
  assert.deepEqual([24, 25, 50, 51, 100, 101].map(flatRate), [0, 1000, 1000, 1800, 1800, 2600]);
});

test("counts only the business part of a split payment", () => {
  const list = [
    { date: "2026-12-05", description: "FUEL", amount: -11909 },
    { date: "2026-12-06", description: "SHOP", amount: -1001, manual: { type: "business", category: "Cost of goods", percent: 50 } },
  ];
  const rules = [{ contains: "fuel", direction: "out", type: "business", category: "Vehicle and travel", percent: 30 }];
  const report = profitAndLoss(list, rules, { start: "2026-12-01", end: "2026-12-31" });
  assert.deepEqual(report.expenses, { "Vehicle and travel": 3573, "Cost of goods": 501 });
});

test("loading the same statement twice adds nothing, and keeps identical payments", async () => {
  const rows = await read(columnLayout);
  const first = mergeStatement([], rows);
  assert.equal(first.added, 5);
  assert.equal(mergeStatement(first.transactions, rows).added, 0);
});

test("exports, backs up and summarises months", () => {
  const tx = (date, description, amount, balance, manual) => ({ date, description, amount, balance, manual });
  const sales = { type: "business", category: "Sales" };
  const list = [
    tx("2026-10-02", "A", 1000, 1000, sales),
    tx("2026-11-02", "=HYPERLINK(1)", 2000, null, sales),
    tx("2026-12-02", "C", 3000, 6000, sales),
    tx("2026-12-02", "D", -500, 5500),
  ];
  const months = monthlySummaries(list, [], 1, {});
  assert.deepEqual(months.map((m) => [m.start, m.totalIncome, m.unsorted]), [["2026-12-01", 3000, 1], ["2026-11-01", 2000, 0], ["2026-10-01", 1000, 0]]);
  assert.equal(combine(months, "2026-09-01", "2026-12-01").totalIncome, 6000);
  assert.equal(combine(months, "2026-01-01", "2026-09-01"), null);
  const slots = chartSlots(months);
  assert.deepEqual(slots.map((s) => s.month?.start ?? null), [null, null, null, "2026-10-01", "2026-11-01", "2026-12-01"]);
  assert.equal(chartSlots([{ start: "2025-01-15" }, { start: "2026-03-15" }]).length, 15);
  assert.deepEqual(latestBalance(list), { date: "2026-12-02", balance: 5500 });
  assert.deepEqual(latestBalance([...list].reverse()), { date: "2026-12-02", balance: 5500 });

  const csv = toCsv(transactionRows(list, []));
  assert.ok(csv.includes(`"'=HYPERLINK(1)"`), "formulas are neutralised");
  assert.ok(csv.includes(",-5.00,"), "negative figures stay numbers");

  const state = { transactions: list, rules: [], startDay: 6 };
  assert.equal(parseBackup(toBackup(state)).startDay, 6);
  assert.throws(() => parseBackup("{}"), /not a backup/);
  assert.throws(() => parseBackup("nonsense"), /not a backup/);
});

test("a dashboard figure lists the payments it is made of", () => {
  const sale = { type: "business", category: "Sales" };
  const post = { type: "business", category: "Postage" };
  const water = { type: "household", category: "" };
  assert.ok(paymentIs(sale, "income") && !paymentIs(sale, "expenses"));
  assert.ok(paymentIs(post, "expenses") && paymentIs(water, "expenses") && !paymentIs(water, "income"));
  assert.ok(paymentIs(water, "categories", ["Use of home (share of bills)"]));
  assert.ok(paymentIs(post, "categories", ["Postage"]) && !paymentIs(sale, "categories", ["Postage"]));
  assert.ok(paymentIs({ type: "unsorted", category: "" }, "unsorted") && !paymentIs({ type: "personal" }, "counted"));
});

// Exports, backups and month-by-month figures. Pure functions, no browser APIs.
import { classify, periodFor, profitAndLoss, businessPart } from "./rules.js";

// Statement text is untrusted: stop a spreadsheet treating it as a formula.
const cell = (value) => {
  const text = String(value ?? "");
  if (/^-?\d+(\.\d+)?$/.test(text)) return text;
  return `"${text.replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
};
export const toCsv = (rows) => "﻿" + rows.map((row) => row.map(cell).join(",")).join("\r\n");

const pounds = (pence) => (pence / 100).toFixed(2);
const TYPES = { business: "Business", personal: "Personal", household: "Household bill", phone: "Phone or internet bill", unsorted: "Unsorted" };

export function transactionRows(transactions, rules) {
  const rows = [...transactions].sort((a, b) => a.date.localeCompare(b.date)).map((tx) => {
    const { type, category, percent } = classify(tx, rules);
    const business = type === "business";
    return [tx.date, tx.description, pounds(tx.amount), TYPES[type], category,
      business ? percent ?? 100 : "", business ? pounds(businessPart(tx.amount, percent)) : ""];
  });
  return [["Date", "Description", "Amount (GBP)", "Sorted as", "Category", "Business %", "Business amount (GBP)"], ...rows];
}

// Every period that has payments, newest first.
export function monthlySummaries(transactions, rules, startDay, home) {
  const periods = new Map(transactions.map((t) => {
    const period = periodFor(t.date, startDay);
    return [period.start, period];
  }));
  return [...periods.values()].sort((a, b) => b.start.localeCompare(a.start))
    .map((period) => ({ ...period, ...profitAndLoss(transactions, rules, period, home) }));
}

// The balance after the most recent payment, whichever order the bank lists them in.
export function latestBalance(transactions) {
  const known = transactions.filter((t) => t.balance !== null && t.balance !== undefined);
  if (!known.length) return null;
  const date = known.reduce((latest, t) => (t.date > latest ? t.date : latest), "");
  const sameDay = known.filter((t) => t.date === date);
  // The final balance is the one no other payment that day started from.
  const final = sameDay.filter((t) => !sameDay.some((o) => o !== t && o.balance - o.amount === t.balance));
  return { date, balance: (final.at(-1) ?? sameDay.at(-1)).balance };
}

export const toBackup = (state) => JSON.stringify({ app: "self-employed-accounting", version: 1, data: state }, null, 1);

// Returns the saved data, or throws if the file is not one of our backups.
export function parseBackup(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error("This is not a backup file.");
  }
  const data = file?.data;
  const isTransaction = (t) => /^\d{4}-\d{2}-\d{2}$/.test(t?.date) && typeof t.description === "string" && Number.isInteger(t.amount);
  const isRule = (r) => typeof r?.contains === "string" && typeof r.type === "string";
  if (file?.app !== "self-employed-accounting" || !data?.transactions?.every?.(isTransaction) || !data.rules?.every?.(isRule)) {
    throw new Error("This is not a backup file.");
  }
  return data;
}

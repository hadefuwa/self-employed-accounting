// Rules, monthly periods and profit and loss. Pure functions, no browser APIs.

export const EXPENSE_CATEGORIES = [
  "Cost of goods", "Vehicle and travel", "Rent and utilities", "Telephone and internet", "Office and software",
  "Advertising", "Accountancy and professional fees", "Insurance", "Bank and marketplace fees", "Equipment",
  "Postage", "Pension contributions", "Tax and National Insurance", "Other expense",
];
export const INCOME_CATEGORIES = ["Sales", "Other business income"];

export function matches(rule, tx) {
  if (rule.direction === "in" && tx.amount < 0) return false;
  if (rule.direction === "out" && tx.amount > 0) return false;
  return withoutWallet(tx.description).toLowerCase().includes(rule.contains.toLowerCase());
}

// "GOOGLE ****1234" is how a phone payment was made, not who was paid.
const withoutWallet = (description) => description.replace(/\b(google|apple) \*{4}\d+/gi, "").trim();

const PAYMENT_TYPE = /^(contactless payment|direct debit|standing order|returned standing order|payment to|bank credit|correction of direct debit|card payment( to)?|faster payment( to| from)?)\s+/i;

// The words naming who was paid: "Direct debit CITY WATER" gives "CITY WATER".
export function merchantName(description) {
  const words = [];
  for (const word of withoutWallet(description).replace(PAYMENT_TYPE, "").split(/\s+/)) {
    const name = word.split("*")[0];
    // A later "*" starts a reference, as in "eBay O*02-123".
    if (!name || /\d/.test(name) || (word !== name && words.length)) break;
    words.push(name);
    // Stop at two words, or three for names such as "Bank of Scotland".
    if (word !== name || (words.length >= 2 && !/^(of|and|&)$/i.test(name))) break;
  }
  return words.join(" ");
}

// Only clear cases get a ready-made answer. Anything that could go either way is left to the user.
const GUESSES = [
  ["in", /\bdwp\b|universal credit|child benefit/i, "personal", "", "Benefits are not business income"],
  ["in", /returned (standing order|direct debit)/i, "personal", "", "Your own payment coming back"],
  ["in", /\b(ebay|etsy|vinted|amazon payments)\b/i, "business", "Sales", "Looks like a marketplace sale"],
  ["out", /royal mail|post office|\bevri\b|\bdpd\b|parcelforce/i, "business", "Postage", "Looks like postage"],
  ["out", /\bintuit\b|quickbooks|\bxero\b|freeagent/i, "business", "Office and software", "Accounting software"],
  ["out", /\b(tesco|sainsbury'?s?|asda|aldi|lidl|morrisons|co-?op)\b(?!.*(pfs|pump|petrol))/i, "personal", "", "Usually groceries"],
  ["out", /\bwater\b|council|metropoli|\benergy\b|electric|british gas|octopus/i, "household", "", "Looks like a household bill"],
  ["out", /virgin media|\bsmarty\b|vodafone|giffgaff|talktalk|\bplusnet\b/i, "phone", "", "Looks like phone or internet"],
  ["out", /charity|\brelief\b|oxfam|cancer research|red cross/i, "personal", "", "Usually personal spending"],
];

// One suggestion for each payee that still has unsorted payments, clearest and most frequent first.
export function suggestRules(transactions, rules, ignored = []) {
  const groups = new Map();
  for (const tx of transactions) {
    if (classify(tx, rules).type !== "unsorted") continue;
    const contains = merchantName(tx.description);
    if (contains.length < 3) continue;
    const direction = tx.amount < 0 ? "out" : "in";
    const key = `${direction}|${contains.toLowerCase()}`;
    if (ignored.includes(key)) continue;
    if (!groups.has(key)) {
      const guess = GUESSES.find(([way, pattern]) => way === direction && pattern.test(tx.description));
      const [, , type = "", category = "", reason = ""] = guess || [];
      groups.set(key, { key, contains, direction, type, category, reason, count: 0, total: 0 });
    }
    const group = groups.get(key);
    group.count += 1;
    group.total += tx.amount;
  }
  return [...groups.values()].sort((a, b) => Boolean(b.type) - Boolean(a.type) || b.count - a.count || a.contains.localeCompare(b.contains));
}

// A choice made by hand wins. Otherwise the first matching rule wins.
export function classify(tx, rules) {
  if (tx.manual) return { ...tx.manual, source: "manual" };
  const rule = rules.find((r) => matches(r, tx));
  if (rule) return { type: rule.type, category: rule.category, percent: rule.percent, source: "rule" };
  return { type: "unsorted", category: "", source: "none" };
}

// The business part of a split payment, in pence. No percentage means all of it; the rest is personal.
export function businessPart(amount, percent) {
  return Math.sign(amount) * Math.round((Math.abs(amount) * (percent ?? 100)) / 100);
}

const iso = (d) => d.toISOString().slice(0, 10);

// Periods run monthly from a chosen start day, e.g. 15th to 14th.
export function periodFor(date, startDay) {
  const [y, m, d] = date.split("-").map(Number);
  const startIn = (year, month) => {
    const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, month, Math.min(startDay, length)));
  };
  let month = m - 1;
  if (d < startIn(y, month).getUTCDate()) month -= 1;
  const start = startIn(y, month);
  const end = new Date(startIn(y, month + 1).getTime() - 86400000);
  return { start: iso(start), end: iso(end) };
}

// Monthly flat rate, in pence, for hours of business work at home (HMRC simplified expenses).
export function flatRate(hours) {
  if (hours > 100) return 2600;
  if (hours > 50) return 1800;
  return hours >= 25 ? 1000 : 0;
}

const percent = (value, fallback) => Math.min(100, Math.max(0, Number(value ?? fallback) || 0)) / 100;

// Share of the household bills: rooms used for business, reduced if the room is also used personally.
export function roomShare(bills, home) {
  const total = Number(home.roomsTotal) || 0;
  if (total <= 0) return 0;
  const used = Math.min(total, Math.max(0, Number(home.roomsUsed) || 0));
  return Math.max(0, Math.round((bills * used * percent(home.timePercent, 100)) / total));
}

// Whether a sorted payment is part of a figure on the dashboard.
export function paymentIs({ type, category }, show, categories = []) {
  if (show === "unsorted") return type === "unsorted";
  const income = type === "business" && INCOME_CATEGORIES.includes(category);
  const expense = type === "household" || type === "phone" || (type === "business" && !income);
  if (show === "income") return income;
  if (show === "expenses") return expense;
  if (show === "counted") return income || expense;
  return (type === "business" && categories.includes(category)) ||
    (type === "household" && categories.includes("Use of home (share of bills)")) ||
    (type === "phone" && categories.includes("Telephone and internet"));
}

export function profitAndLoss(transactions, rules, period, home = {}) {
  const report = { income: {}, expenses: {}, totalIncome: 0, totalExpenses: 0, profit: 0, unsorted: 0 };
  let household = 0;
  let phone = 0;
  for (const tx of transactions) {
    if (tx.date < period.start || tx.date > period.end) continue;
    const { type, category, percent: share } = classify(tx, rules);
    if (type === "unsorted") report.unsorted += 1;
    if (type === "household") household -= tx.amount;
    if (type === "phone") phone -= tx.amount;
    if (type !== "business") continue;
    // The category decides the side, so a refund reduces its expense rather than counting as income.
    const isIncome = INCOME_CATEGORIES.includes(category);
    const side = isIncome ? report.income : report.expenses;
    const value = (isIncome ? 1 : -1) * businessPart(tx.amount, share);
    side[category] = (side[category] || 0) + value;
    if (isIncome) report.totalIncome += value;
    else report.totalExpenses += value;
  }
  const addExpense = (name, value) => {
    if (!value) return;
    report.expenses[name] = (report.expenses[name] || 0) + value;
    report.totalExpenses += value;
  };
  // Only one use-of-home method counts; both are worked out so they can be compared.
  report.home = { bills: household, rooms: roomShare(household, home), flat: flatRate(Number(home.hours?.[period.start]) || 0) };
  if (home.method === "flat") addExpense("Use of home (flat rate)", report.home.flat);
  else addExpense("Use of home (share of bills)", report.home.rooms);
  addExpense("Telephone and internet", Math.round(phone * percent(home.phonePercent, 0)));
  report.profit = report.totalIncome - report.totalExpenses;
  return report;
}

// Adds a statement, skipping rows already loaded from an earlier one (overlapping dates).
// Identical rows within one statement are all kept: two coffees on one day are two payments.
export function mergeStatement(existing, incoming) {
  const key = (t) => [t.date, t.amount, t.balance, t.description.toLowerCase().replace(/\s+/g, " ")].join("|");
  const seen = new Map();
  for (const t of existing) seen.set(key(t), (seen.get(key(t)) || 0) + 1);
  const added = incoming.filter((t) => {
    const left = seen.get(key(t)) || 0;
    if (left) seen.set(key(t), left - 1);
    return !left;
  });
  return { transactions: [...existing, ...added], added: added.length, skipped: incoming.length - added.length };
}

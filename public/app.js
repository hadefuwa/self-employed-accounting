import * as pdfjs from "./vendor/pdf.min.mjs";
import { parseStatement } from "./parser.js";
import { toCsv, transactionRows, monthlySummaries, latestBalance, toBackup, parseBackup } from "./data.js";
import { renderDashboard } from "./dashboard.js";
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, classify, periodFor, profitAndLoss, mergeStatement, suggestRules, businessPart, merchantName, paymentIs } from "./rules.js";

pdfjs.GlobalWorkerOptions.workerSrc = "./vendor/pdf.worker.min.mjs";

const KEY = "accounting-v1";
const $ = (id) => document.getElementById(id);
const state = { transactions: [], rules: [], startDay: 1, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
let range = 1; // months the dashboard covers
let filter = null; // the figure clicked on the dashboard, narrowing the list of payments
const money = (pence) => (pence / 100).toLocaleString("en-GB", { style: "currency", currency: "GBP" });
const day = (date) => date.split("-").reverse().join("/");

// All statement text goes in through textContent, never as HTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function fillChoices(select, placeholder) {
  select.append(el("option", { value: "", textContent: placeholder }), el("option", { value: "personal|", textContent: "Personal" }));
  select.append(el("optgroup", { label: "Home" },
    el("option", { value: "household|", textContent: "Household bill" }),
    el("option", { value: "phone|", textContent: "Phone or internet bill" })));
  for (const [label, list] of [["Business income", INCOME_CATEGORIES], ["Business expense", EXPENSE_CATEGORIES]]) {
    select.append(el("optgroup", { label }, ...list.map((c) => el("option", { value: `business|${c}`, textContent: c }))));
  }
  return select;
}

const toChoice = (value) => {
  const [type, category] = value.split("|");
  return { type, category };
};

function save() {
  localStorage.setItem(KEY, JSON.stringify(state));
  render();
}

async function readPdf(file) {
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
  const doc = await task.promise;
  const items = [];
  for (let page = 1; page <= doc.numPages; page++) {
    const content = await (await doc.getPage(page)).getTextContent();
    for (const i of content.items) items.push({ str: i.str, x: i.transform[4], y: i.transform[5], width: i.width, page });
  }
  await task.destroy();
  return items;
}

$("file").addEventListener("change", async (event) => {
  const messages = [];
  for (const file of event.target.files) {
    $("status").textContent = `Reading ${file.name}…`;
    try {
      const items = await readPdf(file);
      const rows = parseStatement(items);
      if (!rows.length) {
        messages.push(items.some((i) => i.str.trim())
          ? `${file.name}: no transactions recognised. This bank's layout needs adding.`
          : `${file.name}: this PDF is a scanned image with no text, which is not supported yet.`);
        continue;
      }
      const result = mergeStatement(state.transactions, rows.map((r) => ({ ...r, id: crypto.randomUUID(), file: file.name })));
      state.transactions = result.transactions;
      const doubtful = rows.filter((r) => r.check === false || r.guessed).length;
      messages.push(`${file.name}: added ${result.added}` +
        (result.skipped ? `, skipped ${result.skipped} already loaded` : "") +
        (doubtful ? `. Check the ${doubtful} highlighted rows against your statement` : "") + ".");
    } catch (error) {
      messages.push(`${file.name}: could not be read (${error.name === "PasswordException" ? "it is password protected" : error.message}).`);
    }
  }
  event.target.value = "";
  $("status").textContent = messages.join(" ");
  save();
});

fillChoices($("rule-choice"), "Sort as…").required = true;

$("rule-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const contains = $("rule-contains").value.trim();
  if (!contains) return;
  const choice = withShare(toChoice($("rule-choice").value), $("rule-percent").value);
  state.rules.push({ contains, direction: $("rule-direction").value, ...choice });
  event.target.reset();
  save();
});

for (const tab of document.querySelectorAll("[data-tab]")) {
  tab.addEventListener("click", () => {
    if (filter) { filter = null; renderTransactions(); }
    for (const other of document.querySelectorAll("[data-tab]")) other.setAttribute("aria-pressed", String(other === tab));
    for (const panel of document.querySelectorAll("[data-panel]")) panel.hidden = panel.dataset.panel !== tab.dataset.tab;
  });
}

$("period").addEventListener("change", () => { filter = null; refreshPeriod(); });
for (const id of ["all-months", "only-unsorted"]) $(id).addEventListener("change", () => { filter = null; renderTransactions(); });
$("clear-filter").addEventListener("click", () => { filter = null; renderTransactions(); });
$("start-day").addEventListener("change", (event) => {
  state.startDay = Math.min(31, Math.max(1, Math.round(Number(event.target.value)) || 1));
  save();
});
$("clear").addEventListener("click", () => {
  if (!confirm("Delete every transaction and rule stored in this browser?")) return;
  localStorage.removeItem(KEY);
  location.reload();
});

function renderRules() {
  $("rules").replaceChildren(...state.rules.map((rule, index) => {
    const remove = el("button", { type: "button", textContent: "Remove" });
    remove.onclick = () => { state.rules.splice(index, 1); save(); };
    const direction = { in: " (money in)", out: " (money out)" }[rule.direction] || "";
    const text = `"${rule.contains}"${direction} → ${{ personal: "Personal", household: "Household bill", phone: "Phone or internet bill" }[rule.type] || rule.category} `;
    let split = "";
    if (rule.type === "business") {
      const percent = shareInput(rule.percent, `Business percentage for ${rule.contains}`);
      percent.onchange = () => {
        const { percent: _old, ...rest } = rule;
        state.rules[index] = withShare(rest, percent.value);
        save();
      };
      split = el("label", { className: "split" }, "Business ", percent, " %");
    }
    return el("li", {}, el("span", {}, text), split, remove);
  }));
}

const toRule = ({ contains, direction }, choice) => ({ contains, direction, ...choice });

// Choices made in the suggestion list but not yet added, so they survive a redraw.
const drafts = new Map();
const draftFor = (s) => drafts.get(s.key) ?? (s.type ? `${s.type}|${s.category}` : "");
const sideOf = (value) => (!value ? "" : value.startsWith("personal") ? "personal" : "business");

const shares = new Map(); // business percentage typed against a suggestion

// A rule choice with its split, if the choice is a business category and the share is below 100%.
function withShare(choice, percent) {
  const value = Math.round(Number(percent));
  return choice.type === "business" && value >= 1 && value < 100 ? { ...choice, percent: value } : choice;
}

function shareInput(value, label) {
  return el("input", { type: "number", min: 1, max: 100, value: value ?? 100, ariaLabel: label });
}

// The Business / Personal switch and the dropdown, whose options follow the switch.
function suggestionPicker(s, add) {
  let side = sideOf(draftFor(s));
  const select = el("select", { ariaLabel: `Sort ${s.contains} as` });
  const option = (value, textContent) => el("option", { value, textContent });
  const group = (label, type, list) => el("optgroup", { label }, ...list.map((c) => option(`${type}|${c}`, c)));
  const toggle = el("div", { className: "switch", role: "group", ariaLabel: `${s.contains}: business or personal` });
  const buttons = ["business", "personal"].map((name) => {
    const button = el("button", { type: "button", textContent: name === "business" ? "Business" : "Personal" });
    button.onclick = () => {
      side = name;
      drafts.set(s.key, name === "personal" ? "personal|" : "");
      show();
    };
    return [name, button];
  });
  toggle.append(...buttons.map(([, button]) => button));

  function show() {
    for (const [name, button] of buttons) button.setAttribute("aria-pressed", String(name === side));
    if (side === "personal") select.replaceChildren(option("personal|", "Personal"));
    else if (side === "business") {
      select.replaceChildren(option("", "Choose a category…"));
      if (s.direction === "in") select.append(group("Business income", "business", INCOME_CATEGORIES));
      else {
        select.append(el("optgroup", { label: "Shared home bills" },
          option("household|", "Household bill"), option("phone|", "Phone or internet bill")),
        group("Business expense", "business", EXPENSE_CATEGORIES));
      }
    } else select.replaceChildren(option("", "Pick business or personal"));
    select.disabled = side !== "business";
    select.value = draftFor(s);
    changed();
  }
  const percent = shareInput(shares.get(s.key), `Business percentage for ${s.contains}`);
  percent.oninput = () => shares.set(s.key, percent.value);
  const split = el("label", { className: "split" }, "Business ", percent, " %");
  // Only a business category can be split; home bills have their own percentages.
  function changed() {
    add.disabled = !select.value;
    split.hidden = !select.value.startsWith("business|");
  }
  select.onchange = () => { drafts.set(s.key, select.value); changed(); };
  show();
  return { toggle, select, split };
}

function renderSuggestions() {
  const suggestions = suggestRules(state.transactions, state.rules, state.ignored);
  $("add-all").disabled = !suggestions.some(draftFor);
  $("suggestion-count").textContent = suggestions.length || "";
  if (!suggestions.length) {
    const text = state.transactions.length ? "Nothing left to suggest." : "Add a statement to get suggestions.";
    return $("suggestions").replaceChildren(el("tr", {}, el("td", { colSpan: 6, textContent: text })));
  }
  $("suggestions").replaceChildren(...suggestions.map((s) => {
    const add = el("button", { type: "button", textContent: "Add rule" });
    const { toggle, select, split } = suggestionPicker(s, add);
    add.onclick = () => { state.rules.push(toRule(s, withShare(toChoice(select.value), shares.get(s.key)))); save(); };
    // "Add all" depends on what has been chosen in any row.
    for (const control of [toggle, select]) {
      for (const event of ["click", "change"]) control.addEventListener(event, () => { $("add-all").disabled = !suggestions.some(draftFor); });
    }
    const ignore = el("button", { type: "button", textContent: "Ignore" });
    ignore.onclick = () => { state.ignored = [...(state.ignored || []), s.key]; save(); };
    return el("tr", {},
      el("td", {}, `${s.contains}${s.direction === "in" ? " (money in)" : ""}`, el("br"), el("small", { textContent: s.reason })),
      el("td", { className: "num", textContent: s.count }),
      el("td", { className: "num", textContent: money(s.total) }),
      el("td", {}, toggle),
      el("td", {}, select, split),
      el("td", { className: "actions" }, add, " ", ignore));
  }));
}

$("add-all").addEventListener("click", () => {
  const ready = suggestRules(state.transactions, state.rules, state.ignored).filter(draftFor);
  state.rules.push(...ready.map((s) => toRule(s, withShare(toChoice(draftFor(s)), shares.get(s.key)))));
  save();
});

// The percentage box under a split payment. 100% is all business, 0% is all personal.
function splitControl(tx, result) {
  const input = el("input", { type: "number", min: 0, max: 100, value: result.percent, ariaLabel: `Business percentage of ${tx.description}` });
  input.onchange = () => {
    if (input.value === "") return render();
    const percent = Math.min(100, Math.max(0, Math.round(Number(input.value))));
    if (percent === 0) tx.manual = { type: "personal", category: "" };
    else tx.manual = { type: "business", category: result.category, percent };
    save();
  };
  const business = businessPart(tx.amount, result.percent);
  return el("div", { className: "split" }, el("label", {}, "Business ", input, " %"),
    el("small", { textContent: `${money(business)} business, ${money(tx.amount - business)} personal` }));
}

function renderTransactions() {
  const only = !filter && $("only-unsorted").checked;
  $("filter").hidden = !filter;
  if (filter) {
    // Home bills are listed in full though only the business share is counted.
    const shared = filter.show !== "unsorted" && visibleTransactions().some((tx) => ["household", "phone"].includes(classify(tx, state.rules).type));
    $("filter-label").textContent = `Showing: ${filter.label}.${shared ? " Home and phone bills show in full; only your business share counts." : ""}`;
  }
  const shown = visibleTransactions();
  const hidden = state.transactions.length - shown.length;
  $("hidden-count").textContent = hidden ? `${hidden} more in other months.` : "";
  const rows = [...shown].sort((a, b) => a.date.localeCompare(b.date));
  $("transactions").replaceChildren(...rows.flatMap((tx) => {
    const result = classify(tx, state.rules);
    if (only && result.type !== "unsorted") return [];
    const select = fillChoices(el("select", { ariaLabel: `Sort ${tx.description}` }), "Unsorted");
    select.value = result.type === "unsorted" ? "" : `${result.type}|${result.category}`;
    select.onchange = () => {
      tx.manual = select.value ? toChoice(select.value) : null;
      // Changing the category of a split payment keeps its percentage.
      if (tx.manual?.type === "business" && result.percent) tx.manual.percent = result.percent;
      save();
    };
    const split = el("button", { type: "button", textContent: "Split" });
    split.onclick = () => {
      const fallback = tx.amount > 0 ? "Other business income" : "Other expense";
      tx.manual = { type: "business", category: result.type === "business" ? result.category : fallback, percent: 50 };
      save();
    };
    const rule = el("button", { type: "button", textContent: "Make rule" });
    rule.onclick = () => {
      $("rule-contains").value = merchantName(tx.description) || tx.description;
      $("rule-direction").value = tx.amount < 0 ? "out" : "in";
      $("rule-choice").value = select.value;
      $("rule-percent").value = result.percent ?? 100;
      document.querySelector('[data-tab="rules"]').click();
      $("rule-contains").focus();
    };
    const flip = el("button", { type: "button", textContent: "Swap in/out" });
    flip.onclick = () => { tx.amount = -tx.amount; tx.check = null; tx.guessed = false; save(); };
    const doubtful = tx.check === false || tx.guessed;
    return el("tr", { className: doubtful ? "doubtful" : result.type },
      el("td", { textContent: day(tx.date) }),
      el("td", { textContent: tx.description }),
      el("td", { className: tx.amount > 0 ? "num in" : "num", textContent: money(tx.amount) }),
      el("td", {}, select, result.source === "rule" ? el("small", { textContent: " by rule" }) : "",
        result.type === "business" && result.percent && result.percent < 100 ? splitControl(tx, result) : ""),
      el("td", { className: "actions" }, split, " ", rule, " ", flip));
  }));
  if (filter && !shown.length) $("transactions").replaceChildren(el("tr", {}, el("td", { colSpan: 5, textContent: "No payments make up this figure." })));
}

function renderPeriods() {
  const periods = new Map(state.transactions.map((t) => {
    const p = periodFor(t.date, state.startDay);
    return [p.start, p];
  }));
  const current = $("period").value;
  const options = [...periods.values()].sort((a, b) => b.start.localeCompare(a.start))
    .map((p) => el("option", { value: `${p.start}|${p.end}`, textContent: `${day(p.start)} to ${day(p.end)}` }));
  $("period").replaceChildren(...options);
  if (options.some((o) => o.value === current)) $("period").value = current;
}

function selectedReport() {
  const [start, end] = $("period").value.split("|");
  return start ? { start, end, ...profitAndLoss(state.transactions, state.rules, { start, end }, state.home) } : null;
}

const HOME_FIELDS = { "rooms-used": "roomsUsed", "rooms-total": "roomsTotal", "time-percent": "timePercent", "phone-percent": "phonePercent" };

function renderHome(report) {
  const home = state.home || {};
  for (const [id, key] of Object.entries(HOME_FIELDS)) $(id).value = home[key] ?? (key === "timePercent" ? 100 : "");
  for (const radio of document.getElementsByName("method")) radio.checked = radio.value === (home.method || "rooms");
  $("hours").disabled = !report;
  $("hours").value = (report && home.hours?.[report.start]) ?? "";
  if (!report) return $("comparison").replaceChildren("Add a statement to compare the two methods.");
  const { bills, rooms, flat } = report.home;
  let verdict = "Both methods give the same amount for this period.";
  if (rooms > flat) verdict = `The share of bills is ${money(rooms - flat)} higher for this period.`;
  if (flat > rooms) verdict = `The flat rate is ${money(flat - rooms)} higher for this period.`;
  const missing = [!home.roomsTotal && "your rooms", home.hours?.[report.start] === undefined && "your hours"].filter(Boolean);
  if (missing.length) verdict = `Enter ${missing.join(" and ")} to compare the two methods.`;
  $("comparison").replaceChildren(
    el("p", { textContent: `Household bills this period: ${money(bills)}. Share of bills: ${money(rooms)}. Flat rate: ${money(flat)}.` }),
    el("p", { textContent: verdict }));
}

for (const [id, key] of Object.entries(HOME_FIELDS)) {
  $(id).addEventListener("change", (event) => {
    state.home = { ...state.home, [key]: event.target.value === "" ? undefined : Number(event.target.value) };
    save();
  });
}
for (const radio of document.getElementsByName("method")) {
  radio.addEventListener("change", () => { state.home = { ...state.home, method: radio.value }; save(); });
}
$("hours").addEventListener("change", (event) => {
  const [start] = $("period").value.split("|");
  const hours = { ...state.home?.hours };
  if (event.target.value === "") delete hours[start];
  else hours[start] = Number(event.target.value);
  state.home = { ...state.home, hours };
  save();
});

function renderReport() {
  const report = selectedReport();
  renderHome(report);
  $("export").disabled = !report;
  if (!report) return $("report").replaceChildren("Add a statement to see your figures.");
  const line = (label, value, className = "") => el("tr", { className }, el("td", { textContent: label }), el("td", { className: "num", textContent: money(value) }));
  const table = el("table", { className: "report" },
    ...Object.entries(report.income).map(([k, v]) => line(k, v)),
    line("Total income", report.totalIncome, "total"),
    ...Object.entries(report.expenses).map(([k, v]) => line(k, v)),
    line("Total expenses", report.totalExpenses, "total"),
    line("Profit or loss", report.profit, "total"));
  const warning = report.unsorted ? el("p", { className: "warning", textContent: `Still unsorted and not counted in this period: ${report.unsorted}.` }) : "";
  $("report").replaceChildren(warning, table);
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$("export").addEventListener("click", () => {
  const report = selectedReport();
  const pounds = (p) => (p / 100).toFixed(2);
  const rows = [["Period", `${day(report.start)} to ${day(report.end)}`], [], ["Section", "Category", "Amount (GBP)"],
    ...Object.entries(report.income).map(([k, v]) => ["Income", k, pounds(v)]),
    ...Object.entries(report.expenses).map(([k, v]) => ["Expense", k, pounds(v)]),
    ["Total", "Income", pounds(report.totalIncome)], ["Total", "Expenses", pounds(report.totalExpenses)], ["Total", "Profit or loss", pounds(report.profit)]];
  download(`profit-and-loss-${report.start}.csv`, toCsv(rows), "text/csv");
});

// The transactions on screen: the chosen month, or all of them.
function visibleTransactions() {
  if (filter) {
    return state.transactions.filter((t) => t.date >= filter.from && t.date <= filter.to && paymentIs(classify(t, state.rules), filter.show, filter.categories));
  }
  const [start, end] = $("period").value.split("|");
  if ($("all-months").checked || !start) return state.transactions;
  return state.transactions.filter((t) => t.date >= start && t.date <= end);
}

$("export-transactions").addEventListener("click", () => {
  const name = filter ? "selected" : $("all-months").checked ? "all" : $("period").value.split("|")[0];
  download(`transactions-${name}.csv`, toCsv(transactionRows(visibleTransactions(), state.rules)), "text/csv");
});

$("backup").addEventListener("click", () => {
  download(`accounting-backup-${new Date().toISOString().slice(0, 10)}.json`, toBackup(state), "application/json");
});

$("restore").addEventListener("change", async (event) => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  try {
    const data = parseBackup(await file.text());
    if (state.transactions.length + state.rules.length && !confirm("Replace everything in this browser with the backup?")) return;
    localStorage.setItem(KEY, JSON.stringify(data));
    location.reload();
  } catch (error) {
    $("status").textContent = `${file.name}: ${error.message}`;
  }
});

function renderOverview() {
  const months = monthlySummaries(state.transactions, state.rules, state.startDay, state.home);
  renderDashboard($("dashboard"), {
    months, selected: $("period").value.split("|")[0], range, balance: latestBalance(state.transactions), el, money, day,
    choose: (month) => { $("period").value = `${month.start}|${month.end}`; refreshPeriod(); },
    chooseRange: (value) => { range = value; renderOverview(); },
    open: openFigure,
  });
}

// Goes to what a dashboard figure is made of.
function openFigure({ to, filter: next, all }) {
  const tab = document.querySelector(`[data-tab="${to}"]`);
  tab.click();
  if (to === "transactions") {
    $("all-months").checked = Boolean(all);
    $("only-unsorted").checked = false;
    filter = next ?? null;
    renderTransactions();
  }
  tab.scrollIntoView({ block: "start", behavior: "smooth" });
}

// Everything that follows the chosen month.
function refreshPeriod() {
  renderTransactions();
  renderReport();
  renderOverview();
}

function render() {
  $("start-day").value = state.startDay;
  renderRules();
  renderSuggestions();
  renderPeriods();
  refreshPeriod();
}

render();

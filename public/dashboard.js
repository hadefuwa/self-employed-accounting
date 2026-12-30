// Draws the dashboard: profit and loss, expenses, balance and the months side by side.
// Every figure opens what it is made of, through `open`.

const SVG = "http://www.w3.org/2000/svg";

function svg(tag, attributes, ...children) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

// A bar as a share of the larger of income and expenses.
function bar(value, max, className) {
  const width = max > 0 ? Math.max(0, (value / max) * 100) : 0;
  return svg("svg", { viewBox: "0 0 100 8", preserveAspectRatio: "none", class: "bar", "aria-hidden": "true" },
    svg("rect", { width, height: 8, rx: 1, class: className }));
}

// A ring whose circumference is 100, so each slice length is its percentage.
function donut(slices, total, choose) {
  let used = 0;
  const rings = slices.map(([, value], i) => {
    const share = (value / total) * 100;
    const ring = svg("circle", { cx: 21, cy: 21, r: 15.915, class: `slice s${i}`, "stroke-dasharray": `${share} ${100 - share}`, "stroke-dashoffset": 25 - used });
    used += share;
    ring.addEventListener("click", (event) => { event.stopPropagation(); choose(i); });
    return ring;
  });
  return svg("svg", { viewBox: "0 0 42 42", class: "donut", "aria-hidden": "true" }, ...rings);
}

// The largest four categories, with everything else together.
function topCategories(expenses) {
  const sorted = Object.entries(expenses).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const rest = sorted.slice(4).reduce((sum, [, v]) => sum + v, 0);
  const names = (list) => list.map(([name, value]) => [name, value, [name]]);
  return rest ? [...names(sorted.slice(0, 4)), ["Everything else", rest, sorted.slice(4).map(([name]) => name)]] : names(sorted);
}

// The first day of the period `count` months before this one.
function monthsBefore(start, count) {
  const [y, m, d] = start.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m - count, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - count, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

// Totals for the months that start after `after` and no later than `upTo`.
export function combine(months, after, upTo) {
  const included = months.filter((m) => m.start > after && m.start <= upTo);
  if (!included.length) return null;
  const total = { income: {}, expenses: {}, totalIncome: 0, totalExpenses: 0, profit: 0, unsorted: 0 };
  for (const month of included) {
    for (const key of ["totalIncome", "totalExpenses", "profit", "unsorted"]) total[key] += month[key];
    for (const side of ["income", "expenses"]) {
      for (const [name, value] of Object.entries(month[side])) total[side][name] = (total[side][name] || 0) + value;
    }
  }
  return total;
}

// Every calendar month from the first statement to the last, at least six, so gaps show as gaps.
export function chartSlots(months) {
  if (!months.length) return [];
  const index = (start) => Number(start.slice(0, 4)) * 12 + Number(start.slice(5, 7)) - 1;
  const found = new Map(months.map((m) => [index(m.start), m]));
  const last = Math.max(...found.keys());
  const first = Math.min(last - 5, ...found.keys());
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const at = first + i;
    const label = new Date(Date.UTC(Math.floor(at / 12), at % 12, 1)).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });
    return { label, month: found.get(at) ?? null };
  });
}

// One pair of bars per month. Choosing a pair selects that month.
function monthChart({ months, selected, el, money, day, choose }) {
  const max = Math.max(1, ...months.flatMap((m) => [m.totalIncome, m.totalExpenses]));
  const column = (x, value, className) => {
    const height = Math.max(0, (value / max) * 100);
    return svg("rect", { x, y: 100 - height, width: 9, height, class: className });
  };
  const columns = chartSlots(months).map(({ label, month }) => {
    const bars = svg("svg", { viewBox: "0 0 20 100", preserveAspectRatio: "none", "aria-hidden": "true" },
      ...(month ? [column(0, month.totalIncome, "income"), column(11, month.totalExpenses, "spend")] : []));
    const summary = month
      ? `${day(month.start)} to ${day(month.end)}: income ${money(month.totalIncome)}, expenses ${money(month.totalExpenses)}, profit or loss ${money(month.profit)}`
      : `${label}: no statement`;
    const button = el("button", { type: "button", className: "month", title: summary, ariaLabel: summary, disabled: !month },
      bars, el("span", { textContent: label }), el("small", { textContent: month ? money(month.profit) : "No data" }));
    if (month) {
      button.setAttribute("aria-pressed", String(month.start === selected));
      button.onclick = () => choose(month);
    }
    return button;
  });
  const key = el("p", { className: "key muted" }, el("i", { className: "s-income" }), "Income", el("i", { className: "s-spend" }), "Expenses",
    "  The figure under each month is its profit or loss. Choose a month to open it.");
  return [key, el("div", { className: "months" }, ...columns)];
}

export function renderDashboard(root, { months, selected, range, balance, el, money, day, choose, chooseRange, open }) {
  const month = months.find((m) => m.start === selected);
  if (!month) return root.replaceChildren(el("div", { className: "card" }, "Add a bank statement to see your dashboard."));
  // A period that starts exactly `range` months back belongs to the range before.
  const report = combine(months, monthsBefore(selected, range), selected);
  const previous = combine(months, monthsBefore(selected, range * 2), monthsBefore(selected, range));
  const span = range === 1 ? "month" : `${range} months`;
  const change = (now, before) => {
    if (!previous) return `No earlier ${span} to compare with.`;
    if (now === before) return `Same as the ${span} before.`;
    return `${now > before ? "Up" : "Down"} ${money(Math.abs(now - before))} on the ${span} before.`;
  };
  const picker = el("select", { ariaLabel: "Dashboard covers" },
    ...[[1, "This month"], [3, "Last 3 months"], [12, "Last 12 months"]].map(([value, text]) => el("option", { value, textContent: text })));
  picker.value = String(range);
  picker.onchange = () => chooseRange(Number(picker.value));
  // The months the figures cover, for the list of payments behind them.
  const covered = months.filter((m) => m.start > monthsBefore(selected, range) && m.start <= selected);
  const period = { from: covered.at(-1).start, to: month.end };
  const dates = (p) => `${day(p.from)} to ${day(p.to)}`;
  const payments = (show, what, p = period, extra = {}) => () => open({ to: "transactions", filter: { show, ...p, label: `${what}, ${dates(p)}`, ...extra } });

  const link = (action, ...content) => {
    const button = el("button", { type: "button", className: "link" }, ...content);
    button.onclick = action;
    return button;
  };
  // A click anywhere on a card does what its heading does.
  const card = (title, action, ...children) => {
    const node = el("div", { className: action ? "card clickable" : "card" }, el("h2", {}, action ? link(action, title) : title), ...children);
    if (action) node.onclick = (event) => { if (!event.target.closest("button, select, a")) action(); };
    return node;
  };
  const figure = (action, value) => el("p", { className: "figure" }, link(action, value));
  const note = (text) => el("p", { className: "muted", textContent: text });

  // Several months have no single profit and loss page, so list what went into the figure.
  const counted = payments("counted", "Everything counted");
  const profitAndLossPage = range === 1 ? () => open({ to: "report" }) : counted;
  const income = payments("income", "Business income");
  const spending = payments("expenses", "Business expenses");

  const max = Math.max(report.totalIncome, report.totalExpenses);
  const line = (action, label, value, className) => link(action, el("span", { textContent: `${label} ${money(value)}` }), bar(value, max, className));
  const profit = card("Profit and loss", profitAndLossPage, figure(profitAndLossPage, money(report.profit)), note(change(report.profit, previous?.profit)),
    line(income, "Income", report.totalIncome, "income"), line(spending, "Expenses", report.totalExpenses, "spend"));

  const slices = topCategories(report.expenses);
  const total = slices.reduce((sum, [, v]) => sum + v, 0);
  // The flat rate comes from hours worked, not from any payment.
  const category = ([name, , names]) => name === "Use of home (flat rate)"
    ? () => open({ to: "home" })
    : payments("categories", name, period, { categories: names });
  const expenses = card("Expenses", spending, figure(spending, money(report.totalExpenses)), note(change(report.totalExpenses, previous?.totalExpenses)),
    total
      ? el("div", { className: "chart" }, donut(slices, total, (i) => category(slices[i])()), el("ul", { className: "legend" },
        ...slices.map((slice, i) => el("li", {}, link(category(slice), el("i", { className: `s${i}` }), el("span", { textContent: slice[0] }), money(slice[1]))))))
      : note("No business expenses sorted for this time yet."));

  const statement = () => open({ to: "transactions", all: true });
  const toSort = payments("unsorted", "Still to sort");
  const account = card("Account", statement,
    balance ? figure(statement, money(balance.balance)) : el("p", { className: "figure", textContent: "–" }),
    note(balance ? `Balance on ${day(balance.date)}, from your statements.` : "Your statements show no balance."),
    figure(toSort, String(report.unsorted)), note(`Payments still to sort in ${range === 1 ? "this month" : `these ${range} months`}.`));

  const rows = months.map((m) => {
    const its = { from: m.start, to: m.end };
    const cell = (show, what, text) => el("td", { className: "num" }, link(() => { choose(m); payments(show, what, its)(); }, text));
    const name = el("button", { type: "button", textContent: `${day(m.start)} to ${day(m.end)}` });
    name.onclick = () => choose(m);
    const row = el("tr", { className: m.start === selected ? "current clickable" : "clickable" }, el("td", {}, name),
      cell("income", "Business income", money(m.totalIncome)),
      cell("expenses", "Business expenses", money(m.totalExpenses)),
      el("td", { className: "num" }, link(() => { choose(m); open({ to: "report" }); }, money(m.profit))),
      cell("unsorted", "Still to sort", String(m.unsorted)));
    row.onclick = (event) => { if (!event.target.closest("button")) choose(m); };
    return row;
  });
  const head = el("tr", {}, ...["Month", "Income", "Expenses", "Profit or loss", "To sort"].map((t, i) => el("th", { textContent: t, className: i ? "num" : "" })));
  const history = card("Month by month", null, el("div", { className: "wide" }, el("table", {}, el("thead", {}, head), el("tbody", {}, ...rows))));

  const graph = card("Income and expenses by month", null, ...monthChart({ months, selected, el, money, day, choose }));
  root.replaceChildren(el("label", { className: "range" }, "Show ", picker), graph, el("div", { className: "dash" }, profit, expenses, account), history);
  // With many months the chart scrolls; keep the chosen one in view.
  const strip = graph.querySelector(".months");
  const chosen = strip.querySelector('[aria-pressed="true"]');
  if (chosen) strip.scrollLeft = chosen.offsetLeft - strip.clientWidth / 2;
}

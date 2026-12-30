// Draws the dashboard: profit and loss, expenses, balance and the months side by side.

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
function donut(slices, total) {
  let used = 0;
  const rings = slices.map(([, value], i) => {
    const share = (value / total) * 100;
    const ring = svg("circle", { cx: 21, cy: 21, r: 15.915, class: `slice s${i}`, "stroke-dasharray": `${share} ${100 - share}`, "stroke-dashoffset": 25 - used });
    used += share;
    return ring;
  });
  return svg("svg", { viewBox: "0 0 42 42", class: "donut", "aria-hidden": "true" }, ...rings);
}

// The largest four categories, with everything else together.
function topCategories(expenses) {
  const sorted = Object.entries(expenses).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const rest = sorted.slice(4).reduce((sum, [, v]) => sum + v, 0);
  return rest ? [...sorted.slice(0, 4), ["Everything else", rest]] : sorted;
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

export function renderDashboard(root, { months, selected, range, balance, el, money, day, choose, chooseRange }) {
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
  const card = (title, ...children) => el("div", { className: "card" }, el("h2", { textContent: title }), ...children);
  const figure = (value) => el("p", { className: "figure", textContent: money(value) });
  const note = (text) => el("p", { className: "muted", textContent: text });

  const max = Math.max(report.totalIncome, report.totalExpenses);
  const profit = card("Profit and loss", figure(report.profit), note(change(report.profit, previous?.profit)),
    el("p", { textContent: `Income ${money(report.totalIncome)}` }), bar(report.totalIncome, max, "income"),
    el("p", { textContent: `Expenses ${money(report.totalExpenses)}` }), bar(report.totalExpenses, max, "spend"));

  const slices = topCategories(report.expenses);
  const total = slices.reduce((sum, [, v]) => sum + v, 0);
  const expenses = card("Expenses", figure(report.totalExpenses), note(change(report.totalExpenses, previous?.totalExpenses)),
    total
      ? el("div", { className: "chart" }, donut(slices, total), el("ul", { className: "legend" },
        ...slices.map(([name, value], i) => el("li", {}, el("i", { className: `s${i}` }), el("span", { textContent: name }), money(value)))))
      : note("No business expenses sorted for this time yet."));

  const account = card("Account",
    balance ? figure(balance.balance) : el("p", { className: "figure", textContent: "–" }),
    note(balance ? `Balance on ${day(balance.date)}, from your statements.` : "Your statements show no balance."),
    el("p", { className: "figure", textContent: report.unsorted }), note(`Payments still to sort in ${range === 1 ? "this month" : `these ${range} months`}.`));

  const rows = months.map((m) => {
    const open = el("button", { type: "button", textContent: `${day(m.start)} to ${day(m.end)}` });
    open.onclick = () => choose(m);
    const cells = [m.totalIncome, m.totalExpenses, m.profit].map((v) => el("td", { className: "num", textContent: money(v) }));
    return el("tr", { className: m.start === selected ? "current" : "" }, el("td", {}, open), ...cells, el("td", { className: "num", textContent: m.unsorted }));
  });
  const head = el("tr", {}, ...["Month", "Income", "Expenses", "Profit or loss", "To sort"].map((t, i) => el("th", { textContent: t, className: i ? "num" : "" })));
  const history = card("Month by month", el("div", { className: "wide" }, el("table", {}, el("thead", {}, head), el("tbody", {}, ...rows))));

  root.replaceChildren(el("label", { className: "range" }, "Show ", picker), el("div", { className: "dash" }, profit, expenses, account), history);
}

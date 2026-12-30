// Turns positioned PDF text into transactions. Pure functions, no browser APIs.
// An "item" is { str, x, y, width, page } with PDF coordinates (y grows upwards).

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const MONTH = "(\\d{1,2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)";
const DATE_RE = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?[\\s\\/.-]+${MONTH}(?:[\\s\\/.-]+(\\d{4}|\\d{2}))?(?![\\d.,])`, "i");
const FULL_DATE_RE = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s\\/.-]+${MONTH}[\\s\\/.-]+(20\\d{2})\\b`, "gi");
const MONEY_RE = /^([-+−])?\s*£?\s*([-+−])?((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})\s*(CR|DR|OD|-)?$/i;
const HEADERS = {
  out: /^(?:£ )?(paid out|money out|debits?|withdrawals?|payments?( out)?|out)( ?\(£\))?$/i,
  in: /^(?:£ )?(paid in|money in|credits?|deposits?|receipts|in)( ?\(£\))?$/i,
  amount: /^(?:£ )?(amount|value)( ?\(£\))?$/i,
  balance: /^(?:£ )?balance( ?\(£\))?$/i,
};
const STOP_RE = /(balance (brought|carried) forward|balance from statement|(opening|closing|start|end) balance|^total)/i;

export function groupLines(items) {
  const sorted = items.filter((i) => i.str.trim()).sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
  const lines = [];
  for (const item of sorted) {
    const line = lines[lines.length - 1];
    if (line && line.page === item.page && Math.abs(line.y - item.y) <= 2.5) line.items.push(item);
    else lines.push({ page: item.page, y: item.y, items: [item] });
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    line.text = line.items.map((i) => i.str.trim()).join(" ");
  }
  return lines;
}

function findColumns(line) {
  const cols = {};
  for (const item of line.items) {
    for (const [name, re] of Object.entries(HEADERS)) {
      if (re.test(item.str.trim())) cols[name] = item.x + item.width; // figures are right-aligned
    }
  }
  const usable = (cols.out && cols.in) || (cols.amount && cols.balance);
  return usable ? cols : null;
}

function parseMoney(str) {
  const m = str.trim().match(MONEY_RE);
  if (!m) return null;
  const sign = m[1] || m[2];
  const suffix = (m[4] || "").toUpperCase();
  return {
    value: Math.round(Number(m[3].replace(/,/g, "")) * 100), // pence
    negative: sign === "-" || sign === "−" || suffix === "DR" || suffix === "OD" || suffix === "-",
    positive: sign === "+" || suffix === "CR",
  };
}

const signed = (figure) => (figure.negative ? -figure.value : figure.value);
const monthNumber = (text) => (/^\d/.test(text) ? Number(text) : MONTHS[text.slice(0, 3).toLowerCase()]);

function parseDate(text, end) {
  const m = text.match(DATE_RE);
  if (!m) return null;
  const day = Number(m[1]);
  const month = monthNumber(m[2]);
  let year = m[3] ? Number(m[3]) : end.year;
  if (year < 100) year += 2000;
  // A date with no year that falls after the statement's end month belongs to the year before.
  if (!m[3] && month > end.month) year -= 1;
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;
  return { iso: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`, length: m[0].length };
}

// The latest full date printed on the statement, used for rows that omit the year.
function statementEnd(lines) {
  let best = 0;
  for (const line of lines) {
    for (const m of line.text.matchAll(FULL_DATE_RE)) {
      const month = monthNumber(m[2]);
      if (month >= 1 && month <= 12) best = Math.max(best, Number(m[3]) * 100 + month);
    }
  }
  if (best) return { year: Math.floor(best / 100), month: best % 100 };
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

// Some banks list the newest payment first, so each balance follows from the row below it.
function checkNewestFirst(rows) {
  const reversed = rows.map((row, i) => {
    const below = rows[i + 1];
    return below && row.balance !== null && below.balance !== null ? below.balance + row.amount === row.balance : null;
  });
  const passes = (checks) => checks.filter(Boolean).length;
  if (passes(reversed) > passes(rows.map((r) => r.check))) rows.forEach((row, i) => (row.check = reversed[i]));
}

export function parseStatement(items) {
  const lines = groupLines(items);
  const end = statementEnd(lines);
  const rows = [];
  let cols = null;
  let date = null;
  let pending = []; // description lines waiting for their amount
  let last = null; // row that may receive continuation lines
  let balance = null;

  for (const line of lines) {
    const header = findColumns(line);
    if (header) {
      cols = header;
      pending = [];
      last = null;
      continue;
    }

    const money = [];
    const words = [];
    // Anything starting right of the balance column is a sidebar, not part of the table.
    const edge = cols?.balance ? cols.balance + 15 : Infinity;
    for (const item of line.items.filter((i) => i.x < edge)) {
      const value = parseMoney(item.str);
      if (value) money.push({ ...value, right: item.x + item.width });
      else words.push(item.str.trim());
    }
    let text = words.join(" ").trim();
    const found = parseDate(text, end);
    if (found) {
      date = found.iso;
      text = text.slice(found.length).trim();
      pending = [];
    }

    if (STOP_RE.test(text)) {
      const figure = money[money.length - 1];
      if (figure && /(brought forward|from statement|opening|start)/i.test(text)) balance = signed(figure);
      pending = [];
      last = null;
      continue;
    }

    let amount = null;
    let rowBalance = null;
    let guessed = false;
    if (money.length && date) {
      if (cols) {
        for (const figure of money) {
          let nearest = null;
          for (const [name, right] of Object.entries(cols)) {
            const distance = Math.abs(figure.right - right);
            if (distance < 45 && (!nearest || distance < nearest.distance)) nearest = { name, distance };
          }
          if (!nearest) continue;
          if (nearest.name === "balance") rowBalance = signed(figure);
          else if (nearest.name === "out") amount = -figure.value;
          else if (nearest.name === "in") amount = figure.value;
          else amount = signed(figure);
        }
      } else if (found) {
        // No recognised column headings: take the first figure, and the last as the balance.
        const first = money[0];
        if (money.length > 1) rowBalance = signed(money[money.length - 1]);
        const change = rowBalance !== null && balance !== null ? rowBalance - balance : null;
        if (change !== null && Math.abs(change) === first.value) amount = change;
        else {
          amount = first.positive ? first.value : -first.value;
          guessed = !first.positive && !first.negative;
        }
      }
    }

    if (amount !== null) {
      const description = [...pending, text].filter(Boolean).join(" ");
      let check = null; // true or false once it can be tested against the running balance
      if (rowBalance !== null && balance !== null) check = balance + amount === rowBalance;
      last = { date, description, amount, balance: rowBalance, check, guessed, page: line.page, y: line.y };
      rows.push(last);
      if (rowBalance !== null) balance = rowBalance;
      else if (balance !== null) balance += amount;
      pending = [];
    } else if (text && !money.length) {
      // Wrapped description: below the last row if close to it, otherwise the start of the next one.
      if (last && !found && last.page === line.page && last.y - line.y < 18) {
        last.description += " " + text;
        last.y = line.y;
      } else if (date) pending.push(text);
    }
  }
  checkNewestFirst(rows);
  return rows.map(({ page, y, ...row }) => row);
}

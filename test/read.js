// Reads a statement on this computer: node test/read.js "<file.pdf>" [--lines | --csv out.csv]
import { readFile, writeFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { parseStatement, groupLines } from "../public/parser.js";

const [file, mode, out] = process.argv.slice(2);
const doc = await getDocument({ data: new Uint8Array(await readFile(file)), verbosity: 0 }).promise;
const items = [];
for (let page = 1; page <= doc.numPages; page++) {
  const content = await (await doc.getPage(page)).getTextContent();
  for (const i of content.items) items.push({ str: i.str, x: i.transform[4], y: i.transform[5], width: i.width, page });
}

if (mode === "--lines") {
  for (const line of groupLines(items)) {
    console.log(`p${line.page} ` + line.items.map((i) => `[${Math.round(i.x)}-${Math.round(i.x + i.width)}]${i.str.trim()}`).join(" "));
  }
} else {
  const rows = parseStatement(items);
  const pounds = (p) => (p === null ? "" : (p / 100).toFixed(2));
  const flag = (r) => (r.check === false || r.guessed ? "CHECK" : "");
  if (mode === "--csv") {
    const quote = (s) => `"${s.replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
    const body = rows.map((r) => [r.date, quote(r.description), pounds(r.amount), pounds(r.balance), flag(r)].join(","));
    await writeFile(out, ["Date,Description,Amount,Balance,Note", ...body].join("\r\n"));
  } else for (const r of rows) console.log(r.date, pounds(r.amount), pounds(r.balance), flag(r), r.description);
  const sum = (list) => pounds(list.reduce((t, r) => t + r.amount, 0));
  console.log(`rows ${rows.length}; in ${sum(rows.filter((r) => r.amount > 0))}; out ${sum(rows.filter((r) => r.amount < 0))}; flagged ${rows.filter(flag).length}`);
}

// Builds made-up statement PDFs for testing. Run directly to write statements/sample.pdf.
import { writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// Helvetica widths for the characters that appear in right-aligned figures.
const width = (s) => [...s].reduce((w, c) => w + ({ ",": 278, ".": 278, "-": 333, " ": 278 }[c] ?? 556), 0) * 0.009;
const text = (x, y, s) => `BT /F1 9 Tf ${x} ${y} Td (${s.replace(/[()\\]/g, "\\$&")}) Tj ET`;
const right = (x, y, s) => text((x - width(s)).toFixed(2), y, s);

export function makePdf(rows) {
  const stream = rows.map(({ y, date, description, figures = [] }) => [
    date && text(40, y, date),
    description && text(110, y, description),
    ...figures.map(([x, s]) => right(x, y, s)),
  ].filter(Boolean).join("\n")).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

// Separate "paid out / paid in" columns, dates without a year, wrapped descriptions.
export const columnLayout = [
  { y: 800, description: "Example Bank statement 1 November 2026 to 30 December 2026" },
  { y: 760, date: "Date", description: "Description" },
  { y: 760, figures: [[390, "Paid out"], [470, "Paid in"], [550, "Balance"]] },
  { y: 740, date: "02 Nov", description: "Balance brought forward", figures: [[550, "1,000.00"]] },
  { y: 720, date: "03 Nov", description: "SHELL GARAGE", figures: [[390, "60.00"], [550, "940.00"]] },
  { y: 700, description: "CLIENT PAYMENT ACME LTD", figures: [[470, "1,200.00"], [550, "2,140.00"]] },
  { y: 689, description: "INVOICE 104" },
  { y: 660, date: "14 Nov", description: "TESCO STORES", figures: [[390, "23.50"]] },
  { y: 640, date: "14 Nov", description: "TESCO STORES", figures: [[390, "23.50"], [550, "2,093.00"]] },
  { y: 620, date: "16 Dec", description: "ROYAL MAIL", figures: [[390, "8.45"], [550, "2,084.55"]] },
];

// One signed amount column, newest payment first.
export const signedLayout = [
  { y: 760, date: "Date", description: "Description" },
  { y: 760, figures: [[470, "Amount"], [550, "Balance"]] },
  { y: 720, date: "05/12/2026", description: "VODAFONE", figures: [[470, "-30.00"], [550, "170.00"]] },
  { y: 700, date: "04/12/2026", description: "EBAY PAYOUT", figures: [[470, "150.00"], [550, "200.00"]] },
  { y: 680, date: "01/12/2026", description: "CASH MACHINE", figures: [[470, "-50.00"], [550, "50.00"]] },
];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = new URL("../statements/", import.meta.url);
  await mkdir(folder, { recursive: true });
  await writeFile(new URL("sample.pdf", folder), makePdf(columnLayout));
}

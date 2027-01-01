import PDFDocument from "pdfkit";
export const days = (m) =>
  new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate();
export function calculate(month, records) {
  const rows = Array.from({ length: days(month) }, (_, i) => {
    const day = i + 1,
      r = records.find((d) => d.day === day);
    if (!r) return { day };
    const cow = r.a + r.c,
      buffalo = r.b + r.d;
    return {
      ...r,
      cow,
      buffalo,
      amount: Math.round((cow * r.cprice + buffalo * r.bprice) / 1000),
    };
  });
  const sum = (k) => rows.reduce((s, r) => s + (r[k] || 0), 0);
  return {
    rows,
    cow: sum("cow"),
    buffalo: sum("buffalo"),
    amount: sum("amount"),
  };
}
export const money = (p) => (p / 100).toFixed(2);
export function pdf(name, month, bill) {
  const doc = new PDFDocument({ size: "A4", margin: 28 }),
    parts = [];
  const output = new Promise((resolve, reject) =>
    doc
      .on("data", (v) => parts.push(v))
      .on("end", () => resolve(Buffer.concat(parts)))
      .on("error", reject),
  );
  const line = (s, x, y, size = 10, color = "#183441") =>
    doc
      .fillColor(color)
      .fontSize(size)
      .text(String(s), x, y, { lineBreak: false });
  doc.font("Helvetica-Bold");
  line("Brajwasi Dairy", 32, 34, 23, "#087968");
  line("MONTHLY BILL   /   " + month, 395, 40, 12);
  line(
    name
      .replace(/[^ -~]/g, "")
      .trim()
      .slice(0, 48) || "Customer",
    32,
    79,
    14,
  );
  doc.font("Helvetica");
  line("Quantities in litres    /    Rates and amounts in INR", 32, 105);
  const row = (values, y) =>
    values.forEach((s, i) =>
      line(s, [35, 74, 138, 210, 275, 343, 413, 498][i], y, 9),
    );
  row(
    [
      "Day",
      "AM cow",
      "AM buffalo",
      "PM cow",
      "PM buffalo",
      "Cow / L",
      "Buffalo / L",
      "Amount",
    ],
    134,
  );
  for (const r of bill.rows) {
    const y = 142 + r.day * 18;
    if (r.day % 2) doc.rect(30, y - 5, 535, 17).fill("#edf7f4");
    row(
      r.amount == null
        ? [r.day, "-", "-", "-", "-", "-", "-", "-"]
        : [
            r.day,
            ...[r.a, r.b, r.c, r.d].map((x) => x / 1000),
            money(r.cprice),
            money(r.bprice),
            money(r.amount),
          ],
      y,
    );
  }
  line(
    "Cow   " +
      bill.cow / 1000 +
      " L       Buffalo   " +
      bill.buffalo / 1000 +
      " L",
    32,
    743,
    12,
  );
  doc.font("Helvetica-Bold");
  line("Total     Rs. " + money(bill.amount), 345, 740, 16, "#087968");
  doc.end();
  return output;
}

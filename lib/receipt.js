import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { formatKes } from "./pricing.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function pdfEscape(value) {
  return String(value ?? "").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export function receiptHtml(order, kind = "receipt") {
  const title = kind === "pod" ? "Proof of delivery" : "EcErrands receipt";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${title} ${escapeHtml(order.id)}</title>
  <style>
    body { font-family: Georgia, serif; background: #fff4d6; color: #3b0a0a; padding: 24px; }
    .card { border: 8px dashed #c41e3a; background: #fff; padding: 20px; max-width: 640px; }
    h1 { color: #0b6b2e; margin-top: 0; }
    .stamp { color: #c41e3a; font-weight: bold; letter-spacing: 2px; }
  </style>
</head>
<body>
  <div class="card">
    <p class="stamp">ECERRANDS · NAIROBI · HACK-MAS</p>
    <h1>${title}</h1>
    <p><strong>Order</strong> ${escapeHtml(order.id)}</p>
    <p><strong>Status</strong> ${escapeHtml(order.status)}</p>
    <p><strong>Pickup</strong> ${escapeHtml(order.pickup)}</p>
    <p><strong>Drop-off</strong> ${escapeHtml(order.dropoff)}</p>
    <p><strong>When</strong> ${escapeHtml(order.pickupTime || "ASAP")}</p>
    <p><strong>Parcel</strong> ${escapeHtml(order.size)}</p>
    <p><strong>Recipient</strong> ${escapeHtml(order.recipient || "—")} ${escapeHtml(order.phone || "")}</p>
    <p><strong>Rider</strong> ${escapeHtml(order.riderName || "—")}</p>
    <p><strong>Fare</strong> ${escapeHtml(formatKes(order.priceKes || 0))}</p>
    <p><strong>Distance</strong> ${escapeHtml(order.distanceKm)} km · ETA ${escapeHtml(order.etaMinutes)} min</p>
    ${kind === "pod" ? `<p><strong>Delivered</strong> ${escapeHtml(order.deliveredAt || new Date().toISOString())}</p>` : ""}
    <p>Asante! Your parcel rode with a reindeer in a very loud sweater.</p>
  </div>
</body>
</html>`;
}

export function receiptPdf(order, kind = "receipt") {
  const lines = [
    kind === "pod" ? "EcErrands proof of delivery" : "EcErrands receipt",
    `Order ${order.id}`,
    `Status ${order.status}`,
    `Pickup ${order.pickup}`,
    `Drop-off ${order.dropoff}`,
    `Parcel ${order.size}  Fare ${formatKes(order.priceKes || 0)}`,
    `Rider ${order.riderName || "-"}`,
    `Recipient ${order.recipient || "-"} ${order.phone || ""}`,
  ];
  const content = lines
    .map((line, index) => `BT /F1 12 Tf 50 ${740 - index * 22} Td (${pdfEscape(line)}) Tj ET`)
    .join("\n");
  const objects = [];
  objects.push("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n");
  objects.push("2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n");
  objects.push(
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n"
  );
  objects.push(`4 0 obj << /Length ${content.length} >> stream\n${content}\nendstream endobj\n`);
  objects.push("5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n");
  let offset = 9;
  const offsets = [0];
  let body = "";
  for (const object of objects) {
    offsets.push(offset);
    body += object;
    offset += object.length;
  }
  const xrefStart = 9 + body.length;
  let xref = `xref\n0 6\n0000000000 65535 f \n`;
  for (let i = 1; i <= 5; i += 1) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  return Buffer.from(
    `%PDF-1.4\n${body}${xref}trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  );
}

export function saveReceiptFiles(order, kind = "receipt") {
  const dir = path.join(config.dataDir, "receipts");
  fs.mkdirSync(dir, { recursive: true });
  const base = `${order.id}-${kind}`;
  const htmlPath = path.join(dir, `${base}.html`);
  const pdfPath = path.join(dir, `${base}.pdf`);
  fs.writeFileSync(htmlPath, receiptHtml(order, kind));
  fs.writeFileSync(pdfPath, receiptPdf(order, kind));
  return {
    htmlPath,
    pdfPath,
    htmlUrl: `/receipts/${base}.html`,
    pdfUrl: `/receipts/${base}.pdf`,
  };
}

import { pragueTime } from "./contract.ts";
import type { Lang } from "./email-templates.ts";
import { tiers } from "./pricing.ts";
import { generateCode } from "./vouchers.ts";

// Keep the stream ASCII so byte offsets in the cross-reference table equal string offsets.
export function giftPdf(code: string, expires: number) {
  const until = new Date(expires * 1000).toISOString().slice(0, 19).replace("T", " ");
  const stream = String.raw`0.11 0.34 0.33 RG 2 w 12 12 396 273 re S
0.11 0.34 0.33 rg
BT /F 14 Tf 34 245 Td (ZAHRAJ NOTY) Tj ET
BT /F 26 Tf 34 199 Td (D\341rkov\375 poukaz) Tj ET
BT /F 17 Tf 34 171 Td (${tiers.gift_20.songs} p\355sni\200ek) Tj ET
0.95 0.93 0.85 rg 32 102 356 48 re f
0.11 0.34 0.33 rg
BT /F 25 Tf 48 118 Td (${code}) Tj ET
BT /F 12 Tf 34 75 Td (K\363d uplatni v \372\200tu na zahrajnoty.cz) Tj ET
BT /F 11 Tf 34 50 Td (Platnost do ${until} UTC) Tj ET
`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 297] /Resources << /Font << /F 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding << /BaseEncoding /WinAnsiEncoding /Differences [128 /ccaron] >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const entries = objects.map((body, i) => {
    const offset = String(pdf.length).padStart(10, "0");
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset + " 00000 n \n";
  });
  const size = objects.length + 1;
  return pdf + `xref\n0 ${size}\n0000000000 65535 f \n${entries.join("")}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
}

export async function issueGift(db: D1Database, order: string, lang: Lang) {
  const paid = await db.prepare("SELECT paid_at FROM orders WHERE id=?").bind(order).first<number>("paid_at");
  if (!paid) throw new Error("Unpaid gift");
  const end = new Date(paid * 1000);
  const day = end.getUTCDate();
  end.setUTCMonth(end.getUTCMonth() + 7, 0);
  end.setUTCDate(Math.min(day, end.getUTCDate()));
  await db.prepare(
    `INSERT INTO vouchers(code,batch_id,order_id,songs,created_at,expires_at)
     SELECT ?,id,id,?,paid_at,? FROM orders WHERE id=? AND withdrawn_at IS NULL AND refunded_at IS NULL
     ON CONFLICT(order_id) DO NOTHING`,
  ).bind(generateCode(), tiers.gift_20.songs, end.getTime() / 1000, order).run();
  const gift = await db.prepare("SELECT code,expires_at FROM vouchers WHERE order_id=? AND voided_at IS NULL")
    .bind(order).first<{ code: string; expires_at: number }>();
  if (!gift) return null;
  const { code, expires_at } = gift;
  const title = lang === "cs" ? "Uplatnit poukaz" : "Redeem voucher";
  const until = lang === "cs" ? "Platí do" : "Valid until";
  return {
    html: `<h2>${code}</h2><p><a href="https://zahrajnoty.cz/#poukaz=${code}">${title}</a> · ${until} ${pragueTime(expires_at, lang)}</p>`,
    attachment: { filename: "Zahraj-noty.pdf", content: btoa(giftPdf(code, expires_at)) },
  };
}

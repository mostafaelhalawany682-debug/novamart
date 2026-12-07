// Novamart — Order status lookup endpoint (Vercel serverless function)
// POST /api/order-status  { orderNum, phone }  ->  { found, orderNum, stage, cancelled, summary, total, updated }
//
// The order page («صفحة طلبك») is the ONLY confirmation/tracking channel
// (zero-WhatsApp model, user decision 2026-12-07). Lookup succeeds ONLY when
// BOTH the order number AND the full mobile number match the record in
// statuses.json (maintained by ops batches — see novamart-zero-touch-ops.md).
// Any mismatch returns the same generic { found:false } so the response never
// reveals which field was wrong, and the phone number is never returned.

const STATUSES = require("./statuses.json");
const crypto = require("crypto");

// Server-side secret (Vercel env var). Phone hashes in statuses.json are
// HMAC-SHA256(key = STATUS_SECRET, msg = normalized phone). Without the
// secret the endpoint fails closed: every lookup returns { found:false }.
const STATUS_SECRET = process.env.STATUS_SECRET || "";

function phoneHash(p) {
  if (!STATUS_SECRET) return null;
  return crypto.createHmac("sha256", STATUS_SECRET).update(p, "utf8").digest("hex");
}

const ALLOWED_ORIGINS = [
  "https://novamart-teal-mu.vercel.app",
  "https://mostafaelhalawany682-debug.github.io"
];

const MAX_FIELD_CHARS = 40;
const RATE_LIMIT_PER_MIN = 30;
const ipHits = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const windowStart = now - 60000;
  const hits = (ipHits.get(ip) || []).filter(function (t) { return t > windowStart; });
  hits.push(now);
  ipHits.set(ip, hits);
  return hits.length > RATE_LIMIT_PER_MIN;
}

function corsOrigin(req) {
  const origin = req.headers.origin || "";
  return ALLOWED_ORIGINS.indexOf(origin) !== -1 ? origin : ALLOWED_ORIGINS[0];
}

function normPhone(p) {
  p = String(p || "").replace(/[\s-]/g, "");
  if (p.indexOf("+20") === 0) p = "0" + p.slice(3);
  else if (p.indexOf("0020") === 0) p = "0" + p.slice(4);
  else if (p.indexOf("20") === 0 && p.length === 12) p = "0" + p.slice(2);
  else if (p.indexOf("+966") === 0) p = "0" + p.slice(4);
  else if (p.indexOf("00966") === 0) p = "0" + p.slice(5);
  else if (p.indexOf("966") === 0 && p.length === 12) p = "0" + p.slice(3);
  return p;
}

function normNum(n) {
  return String(n || "").trim().toUpperCase().slice(0, MAX_FIELD_CHARS);
}

module.exports = async function handler(req, res) {
  const origin = corsOrigin(req);
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") { res.status(204).end(); return; }
  if (req.method !== "POST") { res.status(405).json({ found: false }); return; }

  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (rateLimited(ip)) { res.status(429).json({ found: false }); return; }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch (e) { body = null; }
  }
  if (!body || typeof body !== "object") { res.status(400).json({ found: false }); return; }

  const orderNum = normNum(body.orderNum);
  const phone = normPhone(body.phone).slice(0, MAX_FIELD_CHARS);
  if (!orderNum || !(/^01[0-9]{9}$/.test(phone) || /^05[0-9]{8}$/.test(phone))) { res.status(200).json({ found: false }); return; }

  if (!STATUS_SECRET) { res.status(200).json({ found: false }); return; }

  const rec = STATUSES[orderNum];
  if (!rec) { res.status(200).json({ found: false }); return; }
  const phoneOk = typeof rec.phoneHash === "string"
    ? rec.phoneHash === phoneHash(phone)
    : normPhone(rec.phone) === phone;
  if (!phoneOk) { res.status(200).json({ found: false }); return; }

  res.status(200).json({
    found: true,
    orderNum: orderNum,
    stage: typeof rec.stage === "number" ? rec.stage : 1,
    cancelled: rec.cancelled === true,
    summary: typeof rec.summary === "string" ? rec.summary : "",
    total: typeof rec.total === "string" ? rec.total : "",
    updated: typeof rec.updated === "string" ? rec.updated : ""
  });
};

// Shared helpers for the Telegram Mini App backend (Vercel Node functions).
// Env: BOT_TOKEN, ADMIN_IDS (comma-separated Telegram user ids),
//      KV_REST_API_URL + KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN).
const crypto = require("crypto");

const BOT_TOKEN = process.env.BOT_TOKEN || "";
const ADMIN_IDS = (process.env.ADMIN_IDS || "").split(/[\s,]+/).filter(Boolean).map(String);
const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "";
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";
const MAX_AGE = 24 * 3600; // initData older than this is rejected

const isAdmin = id => ADMIN_IDS.includes(String(id));

// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
function verifyInitData(initData) {
  if (!BOT_TOKEN || !initData || typeof initData !== "string") return null;
  const p = new URLSearchParams(initData);
  const hash = p.get("hash");
  if (!hash) return null;
  p.delete("hash");
  const dcs = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  const calc = crypto.createHmac("sha256", secret).update(dcs).digest("hex");
  if (calc.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) return null;
  if (Date.now() / 1000 - Number(p.get("auth_date") || 0) > MAX_AGE) return null;
  try { return JSON.parse(p.get("user") || "null"); } catch { return null; }
}

// Secret Telegram sends back in X-Telegram-Bot-Api-Secret-Token on every webhook call.
const webhookSecret = () => crypto.createHash("sha256").update("wh:" + BOT_TOKEN).digest("hex").slice(0, 48);

// --- storage: Upstash Redis REST, in-memory fallback for local runs only ---
const mem = new Map();
async function kv(...cmd) {
  if (!KV_URL) return memCmd(cmd);
  const r = await fetch(KV_URL, { method: "POST", headers: { Authorization: `Bearer ${KV_TOKEN}` }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
// Several commands in one round trip; returns their results in order.
async function kvPipe(cmds) {
  if (!cmds.length) return [];
  if (!KV_URL) return cmds.map(memCmd);
  const r = await fetch(KV_URL.replace(/\/$/, "") + "/pipeline", { method: "POST", headers: { Authorization: `Bearer ${KV_TOKEN}` }, body: JSON.stringify(cmds) });
  const j = await r.json();
  return j.map(x => { if (x.error) throw new Error(x.error); return x.result; });
}
function memCmd([op, k, ...a]) {
  if (op === "INCR") { op = "INCRBY"; a = [1]; }
  if (op === "DECRBY") { op = "INCRBY"; a = [-Number(a[0])]; }
  const h = () => { const x = mem.get(k) || new Map(); mem.set(k, x); return x; };
  const l = () => { const x = mem.get(k) || []; mem.set(k, x); return x; };
  switch (op) {
    case "EXPIRE": return 1;
    case "HSETNX": { const x = h(); if (x.has(String(a[0]))) return 0; x.set(String(a[0]), String(a[1])); return 1; }
    case "HINCRBY": { const x = h(), v = Number(x.get(String(a[0])) || 0) + Number(a[1]); x.set(String(a[0]), String(v)); return v; }
    case "HDEL": return h().delete(String(a[0])) ? 1 : 0;
    case "LPUSH": { const x = l(); a.forEach(v => x.unshift(String(v))); return x.length; }
    case "LTRIM": mem.set(k, l().slice(Number(a[0]), Number(a[1]) === -1 ? undefined : Number(a[1]) + 1)); return "OK";
    case "LSET": { const x = l(); x[Number(a[0])] = String(a[1]); return "OK"; }
    case "LRANGE": return l().slice(Number(a[0]), Number(a[1]) === -1 ? undefined : Number(a[1]) + 1);
    case "DEL": return mem.delete(k) ? 1 : 0;
    case "INCRBY": { const v = Number(mem.get(k) || 0) + Number(a[0]); mem.set(k, String(v)); return v; }
    case "HSET": { const h = mem.get(k) || new Map(); for (let i = 0; i < a.length; i += 2) h.set(String(a[i]), String(a[i + 1])); mem.set(k, h); return 1; }
    case "HGET": { const h = mem.get(k); return h && h.has(String(a[0])) ? h.get(String(a[0])) : null; }
    case "HGETALL": return [...(mem.get(k) || new Map())].flat();
    case "SISMEMBER": return (mem.get(k) || new Set()).has(String(a[0])) ? 1 : 0;
    case "GET": return mem.get(k) ?? null;
    case "SET": if (a[1] === "NX" && mem.has(k)) return null; mem.set(k, a[0]); return "OK";
    case "SADD": { const s = mem.get(k) || new Set(); a.forEach(x => s.add(String(x))); mem.set(k, s); return 1; }
    case "SREM": { const s = mem.get(k); if (s) a.forEach(x => s.delete(String(x))); return 1; }
    case "SMEMBERS": return [...(mem.get(k) || [])];
  }
  throw new Error("unsupported " + op);
}

// --- where users come from ---
// A source is a short code from a /start or startapp payload:
//   t<teacherId>  personal link of a teacher      m_<missionId> invite link of a mission
//   r_<code>      any other campaign (poster, chat, channel), e.g. r_poster1, r_parents5a
const cleanSrc = s => { s = String(s || "").trim().slice(0, 40); return /^(t\d{1,15}|m_[0-9a-f]{12}|r_[a-z0-9_]{1,30})$/.test(s) ? s : ""; };
const teacherLink = id => `https://t.me/goodaiuz_bot?start=t${id}`;
const campaignLink = code => `https://t.me/goodaiuz_bot?start=r_${code}`;

const hash = arr => { const o = {}; for (let i = 0; i < (arr || []).length; i += 2) o[arr[i]] = arr[i + 1]; return o; };
const getUser = async id => { const v = await kv("GET", `user:${id}`); return v ? JSON.parse(v) : null; };
const saveUser = u => kv("SET", `user:${u.id}`, JSON.stringify(u));
async function listPending() {
  const ids = await kv("SMEMBERS", "pending_teachers");
  return (await Promise.all(ids.map(getUser))).filter(u => u && u.status === "pending");
}

// Every registered user, read in one round trip (fine for a school: hundreds, not millions).
async function allUsers() {
  const ids = await kv("SMEMBERS", "users");
  const raw = await kvPipe(ids.map(id => ["GET", `user:${id}`]));
  return raw.filter(Boolean).map(v => JSON.parse(v));
}

// Aggregate numbers for admins: totals, funnel, sign-ups per day, classes and sources.
async function stats() {
  const [users, starts] = await Promise.all([allUsers(), kv("SMEMBERS", "starts")]);
  const tz = 5 * 3600e3; // Tashkent, UTC+5
  const day = t => new Date(t + tz).toISOString().slice(0, 10);
  const cnt = (arr, f) => arr.reduce((o, x) => { const k = f(x); if (k) o[k] = (o[k] || 0) + 1; return o; }, {});
  const students = users.filter(u => u.role === "student"), teachers = users.filter(u => u.role === "teacher");
  const names = Object.fromEntries(teachers.map(u => [String(u.id), u.name]));
  const srcLabel = u => !u.src ? "без ссылки" : u.src[0] === "t" ? `учитель: ${names[u.src.slice(1)] || u.src}`
    : u.src.startsWith("m_") ? `миссия${u.refTeacher && names[u.refTeacher] ? " (" + names[u.refTeacher] + ")" : ""}` : u.src;
  const since = Date.now() - 7 * 86400e3;
  return {
    total: users.length, botStarts: starts.length,
    students: students.length,
    teachers: { active: teachers.filter(u => u.status === "active").length, pending: teachers.filter(u => u.status === "pending").length, rejected: teachers.filter(u => u.status === "rejected").length },
    last7days: users.filter(u => u.createdAt >= since).length,
    firstAt: users.length ? Math.min(...users.map(u => u.createdAt)) : null,
    byDay: cnt(users, u => day(u.createdAt)),
    byGrade: cnt(students, u => u.grade),
    bySource: cnt(users, srcLabel),
    byTeacher: cnt(users.filter(u => u.refTeacher), u => names[u.refTeacher] || String(u.refTeacher)),
  };
}

// Approve or reject a pending teacher; notifies the teacher in Telegram.
async function decideTeacher(id, approve, adminId) {
  const u = await getUser(id);
  if (!u || u.role !== "teacher") return null;
  if (u.status !== "pending") return u;
  u.status = approve ? "active" : "rejected";
  u.decidedBy = adminId; u.decidedAt = Date.now();
  await saveUser(u);
  await kv("SREM", "pending_teachers", id);
  await tg("sendMessage", { chat_id: id, text: approve
    ? "✅ Администратор подтвердил ваш аккаунт учителя. Откройте 61 GOOD AI — панель учителя уже доступна."
    : "❌ Заявка учителя отклонена. Если это ошибка, обратитесь к администрации школы." }).catch(() => {});
  return u;
}

async function tg(method, body) {
  if (!BOT_TOKEN) return null;
  const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
}

// Public view of a user record sent to the client.
const pub = u => u && ({ role: u.role, status: u.status, name: u.name, grade: u.grade, subject: u.subject, interests: u.interests || [],
  kids: (u.kids || []).length, parents: (u.parents || []).length, homeroom: u.homeroom || null, psych: !!u.psych });

function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  try { return JSON.parse(req.body || "{}"); } catch { return {}; }
}
const send = (res, code, obj) => { res.statusCode = code; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(obj)); };

// Authenticates the request from its initData; sends 401 and returns null when invalid.
function auth(req, res) {
  const body = readBody(req);
  const user = verifyInitData(body.initData || req.headers["x-init-data"]);
  if (!user) { send(res, 401, { error: BOT_TOKEN ? "bad_init_data" : "bot_not_configured" }); return null; }
  return { user, body };
}

module.exports = { cleanSrc, teacherLink, campaignLink, allUsers, stats, BOT_TOKEN, ADMIN_IDS, isAdmin, verifyInitData, webhookSecret, kv, kvPipe, hash, getUser, saveUser, listPending, decideTeacher, tg, pub, readBody, send, auth, storage: KV_URL ? "redis" : "memory" };

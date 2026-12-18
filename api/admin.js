// POST {initData} -> pending teachers; POST {initData, id, approve} -> decide;
// POST {initData, action:"stats"} -> sign-up numbers and sources;
// POST {initData, action:"dashboard"} -> teachers, clubs, sessions, attendance, points (admin page /admin). Admins only.
// POST {initData, action:"profiles"} -> development profiles of all students (full view), saved to the database on the way.
// Attendance by QR from the admin page (for a club or a mission, on behalf of its author):
//   sess_start {mid} -> opens a session (or returns the open one) with a QR code
//   sess_qr {sid}    -> fresh QR code and who has come: name, class, @username, Telegram ID, signed up or not, guest
//   sess_end {sid}   -> closes the session
const { auth, isAdmin, listPending, decideTeacher, pub, send, stats, allUsers, kv, hash, getUser } = require("./_lib");
const { dashboard, getSess, startSession, endSession, sessionView, qrCode } = require("./_attend");

const BOT = "https://t.me/goodaiuz_bot";

async function sessionOut(s) {
  const joins = hash(await kv("HGETALL", `joins:${s.mid}`));
  const v = await sessionView(s, joins);
  if (v.open) { const q = qrCode(s.id); v.qr = { url: `${BOT}?start=${q.code}`, ttl: q.ttl }; }
  v.teacherName = s.teacherName;
  return { session: v };
}
const { allProfiles } = require("./_profile");

module.exports = async (req, res) => {
  const a = auth(req, res); if (!a) return;
  if (!isAdmin(a.user.id)) return send(res, 403, { error: "not_admin" });
  if (a.body.action === "stats") return send(res, 200, await stats());
  if (a.body.action === "sess_start") {
    const m = JSON.parse(await kv("GET", `mission:${String(a.body.mid || "")}`) || "null");
    if (!m) return send(res, 404, { error: "not_found" });
    const author = (await getUser(m.authorId)) || { id: a.user.id, name: [a.user.first_name, a.user.last_name].filter(Boolean).join(" ") };
    return send(res, 200, await sessionOut(await startSession(author, m)));
  }
  if (a.body.action === "sess_qr" || a.body.action === "sess_end") {
    const s = await getSess(String(a.body.sid || ""));
    if (!s) return send(res, 404, { error: "not_found" });
    return send(res, 200, await sessionOut(a.body.action === "sess_end" ? await endSession(s) : s));
  }
  if (a.body.action === "profiles") return send(res, 200, { profiles: Object.values(await allProfiles()) });
  if (a.body.action === "dashboard") {
    const [d, pending] = await Promise.all([allUsers().then(dashboard), listPending()]);
    return send(res, 200, { ...d, pending: pending.map(u => ({ id: u.id, ...pub(u), username: u.tg.username, createdAt: u.createdAt })) });
  }
  const { id, approve } = a.body;
  if (id) {
    const u = await decideTeacher(String(id), !!approve, a.user.id);
    if (!u) return send(res, 404, { error: "not_found" });
  }
  const pending = await listPending();
  send(res, 200, { pending: pending.map(u => ({ id: u.id, ...pub(u), username: u.tg.username, createdAt: u.createdAt })) });
};

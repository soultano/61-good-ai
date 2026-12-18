// POST {initData, action, ...}: club sessions, QR check-in and teacher bonuses.
// Teacher (author of the club):
//   start   {mid}                         -> opens a session of own club, returns it with the first QR code
//   qr      {sid}                         -> fresh QR code (+ ms it stays shown) and the live attendee list
//   end     {sid}                         -> closes the session
//   mark    {sid, student}                -> marks a student by hand (no phone), same points as a scan
//   revoke  {sid, student}                -> removes a check-in and takes its points back
//   bonus   {sid, student, amount, reason} -> 3/5/10 GOOD within the session pool and weekly limits
//   observe {sid, student, tags}          -> what the teacher noticed (feeds the student's development profile)
// Student:
//   checkin {code}                        -> check in with the text read by the Mini App's QR scanner
//   history                               -> level, recent GOOD log, club streaks
const { auth, getUser, kv, kvPipe, hash, send } = require("./_lib");
const A = require("./_attend");
const P = require("./_profile");

const BOT = "https://t.me/goodaiuz_bot";

module.exports = async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { error: "method" });
  const a = auth(req, res); if (!a) return;
  const me = await getUser(a.user.id);
  if (!me || me.status !== "active") return send(res, 403, { error: "not_active" });
  const b = a.body;

  if (me.role === "student") {
    if (b.action === "checkin") {
      const c = A.readCode(b.code);
      if (c.error) return send(res, 400, c);
      const s = await A.getSess(c.sid);
      if (!A.isOpen(s)) return send(res, 409, { error: "closed" });
      const r = await A.checkIn(me, s, "qr");
      const pts = Number(await kv("GET", `pts:${me.id}`) || 0);
      return send(res, r.error ? 409 : 200, { ...r, points: pts, level: A.level(pts) });
    }
    if (b.action === "history") {
      const [p, log, st] = await kvPipe([["GET", `pts:${me.id}`], ["LRANGE", `log:${me.id}`, 0, 49], ["HGETALL", `streak:${me.id}`]]);
      const pts = Number(p || 0);
      return send(res, 200, { points: pts, level: A.level(pts), levels: A.LEVELS,
        log: log.map(x => JSON.parse(x)).map(e => ({ t: e.t, a: e.a, type: e.type, title: e.title, reason: e.reason || "" })),
        streaks: Object.values(hash(st)).map(v => JSON.parse(v).n) });
    }
    return send(res, 400, { error: "bad_action" });
  }

  // Teachers: every action works on one of their own clubs or sessions.
  const club = async mid => {
    const m = JSON.parse(await kv("GET", `mission:${mid}`) || "null");
    if (!m) { send(res, 404, { error: "not_found" }); return null; }
    if (String(m.authorId) !== String(me.id)) { send(res, 403, { error: "not_author" }); return null; }
    m.joins = hash(await kv("HGETALL", `joins:${m.id}`));
    return m;
  };
  const own = async sid => {
    const s = await A.getSess(String(sid || ""));
    if (!s) { send(res, 404, { error: "not_found" }); return null; }
    if (s.teacherId !== String(me.id)) { send(res, 403, { error: "not_author" }); return null; }
    return s;
  };
  const view = async (s, extra = {}) => {
    const m = JSON.parse(await kv("GET", `mission:${s.mid}`) || "null");
    const joins = m ? hash(await kv("HGETALL", `joins:${m.id}`)) : {};
    const v = await A.sessionView(s, joins);
    v.obs = await P.sessionObs(s.id);
    v.obsTags = P.OBS.map(([k, e, n]) => ({ k, e, n }));
    if (v.open) { const q = A.qrCode(s.id); v.qr = { url: `${BOT}?start=${q.code}`, ttl: q.ttl }; }
    return send(res, 200, { session: v, ...extra });
  };
  if (me.role !== "teacher") return send(res, 403, { error: "teachers_only" });

  switch (b.action) {
    case "start": {
      const m = await club(b.mid); if (!m) return;
      if (m.type !== "c") return send(res, 400, { error: "clubs_only" });
      return view(await A.startSession(me, m));
    }
    case "current": {
      const s = await A.openSessionOf(me.id);
      return s ? view(s) : send(res, 200, { session: null });
    }
    case "qr": { const s = await own(b.sid); if (!s) return; return view(s); }
    case "end": { const s = await own(b.sid); if (!s) return; return view(await A.endSession(s)); }
    case "mark": {
      const s = await own(b.sid); if (!s) return;
      if (Date.now() - s.startedAt > A.RULES.BONUS_MS) return send(res, 409, { error: "too_late" });
      const r = await A.checkIn(await getUser(String(b.student)), s, "hand");
      return r.error ? send(res, 409, r) : view(s, { result: r });
    }
    case "revoke": {
      const s = await own(b.sid); if (!s) return;
      if (Date.now() - s.startedAt > A.RULES.BONUS_MS) return send(res, 409, { error: "too_late" });
      const r = await A.revoke(s, b.student);
      return r.error ? send(res, 409, r) : view(s);
    }
    case "observe": {
      const s = await own(b.sid); if (!s) return;
      if (Date.now() - s.startedAt > A.RULES.BONUS_MS) return send(res, 409, { error: "too_late" });
      const r = await P.observe(me, s, b.student, b.tags);
      return r.error ? send(res, 409, r) : view(s, { result: r });
    }
    case "bonus": {
      const s = await own(b.sid); if (!s) return;
      const r = await A.bonus(me, s, b.student, b.amount, Number(b.reason));
      return r.error ? send(res, 409, r) : view(s, { result: r });
    }
  }
  send(res, 400, { error: "bad_action" });
};

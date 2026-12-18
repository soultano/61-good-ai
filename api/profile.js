// Development profile of a student (see api/_profile.js for the model).
// POST {initData, action, ...}:
//   get    {student?}  -> profile cut to the viewer: student (own), parent (children), homeroom teacher (class),
//                         psychologist / admin (everyone). Without student: own profile or the first child.
//   list               -> students this user may open, with archetype, confidence and flags
//   invite             -> student: personal link that connects a parent (t.me/goodaiuz_bot?start=p_...)
//   unlink             -> student: disconnects all parents and makes the old link stop working
// GET /api/profile?cron=weekly with Authorization: Bearer $CRON_SECRET -> weekly digest (Vercel Cron).
const crypto = require("crypto");
const { auth, getUser, saveUser, allUsers, send, isAdmin, tg } = require("./_lib");
const P = require("./_profile");

const BOT = "https://t.me/goodaiuz_bot";

module.exports = async (req, res) => {
  if (req.method === "GET") {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.authorization !== `Bearer ${secret}`) return send(res, 401, { error: "cron_only" });
    return send(res, 200, await P.digest(`https://${req.headers.host}/tg`));
  }
  if (req.method !== "POST") return send(res, 405, { error: "method" });
  const a = auth(req, res); if (!a) return;
  const me = await getUser(a.user.id);
  if (!me || me.status !== "active") return send(res, 403, { error: "not_active" });
  const b = a.body;

  switch (b.action) {
    case "get": {
      const id = String(b.student || (me.role === "student" ? me.id : (me.kids || [])[0] || ""));
      const st = id && await getUser(id);
      const view = P.access(me, st);
      if (!view) return send(res, 403, { error: "no_access" });
      const p = await P.profileOf(id);
      if (!p) return send(res, 404, { error: "not_found" });
      const out = P.forView(p, view);
      if (view === "student") out.parents = (me.parents || []).length;
      return send(res, 200, { profile: out, obsTags: P.OBS.map(([k, e, n]) => ({ k, e, n, concern: P.CONCERN.has(k) })) });
    }
    case "list": case undefined: {
      const users = await allUsers();
      const list = P.visibleStudents(me, users);
      const profs = await P.profiles(list.map(u => u.id));
      const rows = list.map(u => {
        const p = profs[String(u.id)], view = P.access(me, u);
        return p && { id: String(u.id), name: u.name, grade: u.grade, view, kid: (me.kids || []).map(String).includes(String(u.id)),
          arch: p.archetype && { e: p.archetype.e, name: p.archetype.name }, confidence: p.confidence, events: p.events, last7: p.stats.last7,
          flags: view === "psych" || view === "teacher" ? p.flags.map(f => f.level) : [] };
      }).filter(Boolean).sort((x, y) => (y.kid - x.kid) || (y.flags.length - x.flags.length) || String(x.grade).localeCompare(String(y.grade)) || x.name.localeCompare(y.name));
      return send(res, 200, { students: rows, homeroom: me.homeroom || null, psych: !!me.psych || isAdmin(me.id) });
    }
    case "invite": {
      if (me.role !== "student") return send(res, 403, { error: "students_only" });
      return send(res, 200, { link: `${BOT}?start=${P.inviteCode(me)}`, parents: (me.parents || []).length });
    }
    case "unlink": {
      if (me.role !== "student") return send(res, 403, { error: "students_only" });
      for (const pid of me.parents || []) {
        const par = await getUser(pid);
        if (par) { par.kids = (par.kids || []).filter(k => String(k) !== String(me.id)); await saveUser(par); }
        tg("sendMessage", { chat_id: pid, text: `${me.name} отключил(а) доступ к своему профилю в 61 GOOD AI.` }).catch(() => {});
      }
      me.parents = []; me.pnonce = crypto.randomBytes(4).toString("hex");
      await saveUser(me);
      return send(res, 200, { ok: true, link: `${BOT}?start=${P.inviteCode(me)}`, parents: 0 });
    }
  }
  send(res, 400, { error: "bad_action" });
};

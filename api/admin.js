// POST {initData} -> pending teachers; POST {initData, id, approve} -> decide;
// POST {initData, action:"stats"} -> sign-up numbers and sources;
// POST {initData, action:"dashboard"} -> teachers, clubs, sessions, attendance, points (admin page /admin). Admins only.
// POST {initData, action:"profiles"} -> development profiles of all students (full view), saved to the database on the way.
const { auth, isAdmin, listPending, decideTeacher, pub, send, stats, allUsers } = require("./_lib");
const { dashboard } = require("./_attend");
const { allProfiles } = require("./_profile");

module.exports = async (req, res) => {
  const a = auth(req, res); if (!a) return;
  if (!isAdmin(a.user.id)) return send(res, 403, { error: "not_admin" });
  if (a.body.action === "stats") return send(res, 200, await stats());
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

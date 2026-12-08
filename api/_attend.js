// Club sessions, QR check-in and the GOOD points economy. Shared by api/attend.js, api/bot.js and api/admin.js.
//
// A session is one meeting of a club. While it is open the teacher's screen shows a QR code that changes every
// STEP seconds. The code is a bot deep link t.me/goodaiuz_bot?start=q_<session>_<step>_<sig>, signed with a key
// derived from BOT_TOKEN, so it cannot be forged and a forwarded screenshot stops working within 2 steps.
//
// Keys: sess:{sid} JSON, sessions / msess:{mid} / tsess:{teacher} sets, topen:{teacher} open session id,
//       mlast:{mid} last session of a club, att:{sid} hash student -> JSON {t,pts,streak,via}, uatt:{student} set,
//       streak:{student} hash mid -> JSON {n,last}, day:{student}:{date} check-ins with points that day,
//       bon:{sid} hash student -> bonus given, bonsum:{sid}, bwk:{teacher}:{week}, bsw:{teacher}:{student}:{week},
//       log:{student} list, ledger list, wk:{week} hash type -> GOOD issued, pts:{student}, cls:{grade}.
const crypto = require("crypto");
const { BOT_TOKEN, kv, kvPipe, hash, getUser, tg } = require("./_lib");

// Every number of the economy in one place (see the spec: 5 GOOD per attendee pool, 300/week per teacher, ...).
const RULES = {
  CHECKIN: 10,              // GOOD for attending a session
  STREAK_EVERY: 4,          // every 4th session in a row of the same club...
  STREAK_BONUS: 15,         // ...gives this on top
  DAY_MAX: 3,               // check-ins with points per student per day
  POOL_PER: 5,              // teacher bonus pool per session = POOL_PER x attendees...
  POOL_MAX: 50,             // ...capped here
  BONUS: [3, 5, 10],        // amounts a teacher can give
  BONUS_STUDENT_SESSION: 10,
  BONUS_STUDENT_WEEK: 20,   // from one teacher to one student
  BONUS_TEACHER_WEEK: 300,
  STEP: 20,                 // seconds a QR code is shown; accepted for 2 steps
  SESSION_MS: 2 * 3600e3,   // a session closes itself after this
  BONUS_MS: 24 * 3600e3,    // bonuses, manual marks and revokes stay possible this long after the start
};
const REASONS = ["активность", "помощь", "результат", "творчество"];
// Levels grow with visits (club check-ins + completed missions), each one harder than the last:
// level n needs n(n-1)/2 visits: 1 visit -> level 2, 3 -> level 3, 6 -> level 4, 10 -> 5, 15 -> 6, 21 -> 7, ...
// GOOD points stay the currency and the rating; they no longer set the level.
const TITLES = ["Новичок", "Участник", "Активист", "Энтузиаст", "Лидер", "Амбассадор", "Легенда"];
const TEACHER_TITLES = ["Новый наставник", "Наставник", "Опытный наставник", "Мастер", "Старший мастер", "Гуру", "Легенда школы"];
const need = n => n * (n - 1) / 2;
function level(visits, titles = TITLES) {
  let n = 1; while (visits >= need(n + 1)) n++;
  return { n, name: titles[Math.min(n, titles.length) - 1], visits, from: need(n), next: need(n + 1) };
}
const TZ = 5 * 3600e3; // Tashkent, UTC+5

const dayKey = (t = Date.now()) => new Date(t + TZ).toISOString().slice(0, 10);
// Monday of the week in Tashkent, e.g. 2026-12-07.
const weekKey = (t = Date.now()) => { const d = new Date(t + TZ); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10); };

// --- QR codes ---
const QR_KEY = crypto.createHash("sha256").update("qr:" + (BOT_TOKEN || "dev")).digest();
const sig = (sid, step) => crypto.createHmac("sha256", QR_KEY).update(`${sid}:${step}`).digest("hex").slice(0, 10);
const stepNow = (t = Date.now()) => Math.floor(t / 1000 / RULES.STEP);
function qrCode(sid, t = Date.now()) {
  const step = stepNow(t);
  return { code: `q_${sid}_${step.toString(36)}_${sig(sid, step)}`, ttl: (step + 1) * RULES.STEP * 1000 - t };
}
const CODE_RE = /q_([0-9a-f]{8})_([0-9a-z]{1,10})_([0-9a-f]{10})/;
// Accepts the bare code or any text containing it (the scanned URL). Returns {sid} or {error}.
function readCode(text, t = Date.now()) {
  const m = String(text || "").match(CODE_RE);
  if (!m) return { error: "bad_code" };
  const step = parseInt(m[2], 36);
  const good = sig(m[1], step);
  if (good.length !== m[3].length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(m[3]))) return { error: "bad_code" };
  const now = stepNow(t);
  if (step > now || step < now - 1) return { error: "expired" };
  return { sid: m[1] };
}

// --- sessions ---
const getSess = async sid => { const v = sid && await kv("GET", `sess:${sid}`); return v ? JSON.parse(v) : null; };
const isOpen = (s, t = Date.now()) => s && !s.closedAt && t < s.endsAt;
const saveSess = s => kv("SET", `sess:${s.id}`, JSON.stringify(s));

// Opens a session of a club; closes the teacher's other open session first. Returns the session.
async function startSession(teacher, m) {
  const cur = await getSess(await kv("GET", `topen:${teacher.id}`));
  if (isOpen(cur)) {
    if (cur.mid === m.id) return cur;
    cur.closedAt = Date.now(); await saveSess(cur);
  }
  const now = Date.now();
  const s = { id: crypto.randomBytes(4).toString("hex"), mid: m.id, title: m.title, teacherId: String(teacher.id), teacherName: teacher.name,
    prev: (await kv("GET", `mlast:${m.id}`)) || null, startedAt: now, endsAt: now + RULES.SESSION_MS, closedAt: null };
  await kvPipe([["SET", `sess:${s.id}`, JSON.stringify(s)], ["SADD", "sessions", s.id], ["SADD", `msess:${m.id}`, s.id],
    ["SADD", `tsess:${teacher.id}`, s.id], ["SET", `topen:${teacher.id}`, s.id], ["SET", `mlast:${m.id}`, s.id]]);
  return s;
}
async function endSession(s) {
  if (!s.closedAt) { s.closedAt = Math.min(Date.now(), s.endsAt); await saveSess(s); }
  await kv("DEL", `topen:${s.teacherId}`);
  return s;
}
async function openSessionOf(teacherId) {
  const s = await getSess(await kv("GET", `topen:${teacherId}`));
  return isOpen(s) ? s : null;
}
const attendance = async sid => Object.fromEntries(Object.entries(hash(await kv("HGETALL", `att:${sid}`))).map(([k, v]) => [k, JSON.parse(v)]));

// --- points ---
// Writes GOOD to a student's balance, class total, own log, global ledger and weekly totals.
async function award(student, amount, type, meta = {}) {
  if (!amount) return;
  const e = JSON.stringify({ t: Date.now(), s: String(student.id), n: student.name, g: student.grade || "", a: amount, type, ...meta });
  await kvPipe([["INCRBY", `pts:${student.id}`, amount], ...(student.grade ? [["INCRBY", `cls:${student.grade}`, amount]] : []),
    ["LPUSH", `log:${student.id}`, e], ["LTRIM", `log:${student.id}`, 0, 199],
    ["LPUSH", "ledger", e], ["LTRIM", "ledger", 0, 1999], ["HINCRBY", `wk:${weekKey()}`, type, amount]]);
}

// Records attendance and gives points. via: "qr" (student scanned) or "hand" (teacher marked).
// Returns {ok, title, pts, streak, streakBonus} or {error}.
async function checkIn(student, s, via) {
  if (!student || student.role !== "student" || student.status !== "active") return { error: "students_only" };
  const sid = String(student.id), now = Date.now();
  const first = await kv("HSETNX", `att:${s.id}`, sid, JSON.stringify({ t: now, pts: 0, via }));
  if (!first) return { error: "already", title: s.title };
  const [day, st] = await kvPipe([["INCR", `day:${sid}:${dayKey()}`], ["HGET", `streak:${sid}`, s.mid]]);
  const old = st ? JSON.parse(st) : { n: 0, last: null };
  const n = old.last && old.last === s.prev ? old.n + 1 : 1;
  const counts = day <= RULES.DAY_MAX;
  const streakBonus = counts && n % RULES.STREAK_EVERY === 0 ? RULES.STREAK_BONUS : 0;
  const pts = counts ? RULES.CHECKIN : 0;
  await kvPipe([["HSET", `att:${s.id}`, sid, JSON.stringify({ t: now, pts, bonusStreak: streakBonus, streak: n, via })],
    ["HSET", `streak:${sid}`, s.mid, JSON.stringify({ n, last: s.id })], ["SADD", `uatt:${sid}`, s.id], ["EXPIRE", `day:${sid}:${dayKey()}`, 172800]]);
  const meta = { sid: s.id, title: s.title, by: s.teacherId, via };
  await award(student, pts, "checkin", meta);
  await award(student, streakBonus, "streak", { ...meta, streak: n });
  return { ok: true, title: s.title, pts, streak: n, streakBonus, capped: !counts };
}

// Takes a check-in back (wrong person, forwarded QR) and subtracts what it gave.
async function revoke(s, studentId) {
  const sid = String(studentId);
  const rec = JSON.parse(await kv("HGET", `att:${s.id}`, sid) || "null");
  if (!rec) return { error: "not_found" };
  const student = await getUser(sid);
  // Bonuses given in this session go back too, and free the teacher's pool and weekly limits.
  const given = Number(await kv("HGET", `bon:${s.id}`, sid) || 0), wk = weekKey(s.startedAt);
  if (given) await kvPipe([["HDEL", `bon:${s.id}`, sid], ["INCRBY", `bonsum:${s.id}`, -given],
    ["INCRBY", `bsw:${s.teacherId}:${sid}:${wk}`, -given], ["INCRBY", `bwk:${s.teacherId}:${wk}`, -given]]);
  const back = (rec.pts || 0) + (rec.bonusStreak || 0) + given;
  const st = JSON.parse(await kv("HGET", `streak:${sid}`, s.mid) || "null");
  await kvPipe([["HDEL", `att:${s.id}`, sid], ["SREM", `uatt:${sid}`, s.id],
    ...(rec.pts ? [["DECRBY", `day:${sid}:${dayKey(rec.t)}`, 1]] : []),
    ...(st && st.last === s.id ? [["HSET", `streak:${sid}`, s.mid, JSON.stringify({ n: Math.max(0, (rec.streak || 1) - 1), last: s.prev })]] : [])]);
  if (student && back) await award(student, -back, "revoke", { sid: s.id, title: s.title, by: s.teacherId });
  return { ok: true };
}

// Teacher bonus with every limit checked on the server. Rolls back counters when a limit is hit.
async function bonus(teacher, s, studentId, amount, reason) {
  amount = Number(amount);
  if (!RULES.BONUS.includes(amount) || !(reason >= 0 && reason < REASONS.length)) return { error: "bad_input" };
  if (Date.now() - s.startedAt > RULES.BONUS_MS) return { error: "too_late" };
  const sid = String(studentId);
  const att = await attendance(s.id);
  if (!att[sid]) return { error: "not_attended" };
  const pool = Math.min(RULES.POOL_MAX, RULES.POOL_PER * Object.keys(att).length), wk = weekKey(), tid = String(teacher.id);
  const steps = [
    [`bonsum:${s.id}`, null, pool, "pool"],
    [`bon:${s.id}`, sid, RULES.BONUS_STUDENT_SESSION, "student_session"],
    [`bsw:${tid}:${sid}:${wk}`, null, RULES.BONUS_STUDENT_WEEK, "student_week"],
    [`bwk:${tid}:${wk}`, null, RULES.BONUS_TEACHER_WEEK, "teacher_week"],
  ];
  const done = [];
  for (const [key, field, cap, err] of steps) {
    const v = field ? await kv("HINCRBY", key, field, amount) : await kv("INCRBY", key, amount);
    done.push([key, field]);
    if (v > cap) {
      await kvPipe(done.map(([k, f]) => f ? ["HINCRBY", k, f, -amount] : ["INCRBY", k, -amount]));
      return { error: err, cap };
    }
  }
  await kvPipe([["EXPIRE", `bsw:${tid}:${sid}:${wk}`, 15 * 86400], ["EXPIRE", `bwk:${tid}:${wk}`, 15 * 86400]]);
  const student = await getUser(sid);
  await award(student, amount, "bonus", { sid: s.id, title: s.title, by: tid, reason: REASONS[reason] });
  tg("sendMessage", { chat_id: sid, text: `🌟 +${amount} GOOD от ${teacher.name}: ${REASONS[reason]} («${s.title}»)` }).catch(() => {});
  return { ok: true };
}

// Teacher's live view of a session: attendees, signed-up students not yet here, pool left, week budget left.
async function sessionView(s, joins = {}) {
  const att = await attendance(s.id);
  const ids = [...new Set([...Object.keys(att), ...Object.keys(joins)])];
  const wk = weekKey();
  const [given, used, weekUsed, ...raw] = await kvPipe([["HGETALL", `bon:${s.id}`], ["GET", `bonsum:${s.id}`], ["GET", `bwk:${s.teacherId}:${wk}`],
    ...ids.map(id => ["GET", `user:${id}`])]);
  const users = Object.fromEntries(ids.map((id, i) => [id, raw[i] ? JSON.parse(raw[i]) : null]));
  const g = hash(given);
  const row = id => ({ id, name: users[id] ? users[id].name : "?", grade: users[id] ? users[id].grade : "" });
  const here = Object.entries(att).sort((a, b) => b[1].t - a[1].t).map(([id, r]) => ({ ...row(id), t: r.t, via: r.via, pts: r.pts + (r.bonusStreak || 0), streak: r.streak, bonus: Number(g[id] || 0) }));
  const pool = Math.min(RULES.POOL_MAX, RULES.POOL_PER * here.length);
  return { id: s.id, mid: s.mid, title: s.title, startedAt: s.startedAt, endsAt: s.endsAt, open: isOpen(s), closedAt: s.closedAt,
    canEdit: Date.now() - s.startedAt <= RULES.BONUS_MS,
    here, absent: Object.keys(joins).filter(id => !att[id]).map(row),
    pool, poolLeft: Math.max(0, pool - Number(used || 0)), weekLeft: Math.max(0, RULES.BONUS_TEACHER_WEEK - Number(weekUsed || 0)),
    amounts: RULES.BONUS, maxPer: RULES.BONUS_STUDENT_SESSION, reasons: REASONS };
}

// Everything the admin dashboard needs, in a few round trips.
async function dashboard(users) {
  const [sids, mids, ledgerRaw] = await kvPipe([["SMEMBERS", "sessions"], ["SMEMBERS", "missions"], ["LRANGE", "ledger", 0, 99]]);
  const sessRaw = sids.length ? await kvPipe(sids.flatMap(id => [["GET", `sess:${id}`], ["HGETALL", `att:${id}`], ["GET", `bonsum:${id}`]])) : [];
  const sessions = sids.map((id, i) => {
    const s = sessRaw[3 * i] && JSON.parse(sessRaw[3 * i]);
    if (!s) return null;
    s.att = Object.fromEntries(Object.entries(hash(sessRaw[3 * i + 1])).map(([k, v]) => [k, JSON.parse(v)]));
    s.bonus = Number(sessRaw[3 * i + 2] || 0);
    return s;
  }).filter(Boolean).sort((a, b) => b.startedAt - a.startedAt);
  const missRaw = mids.length ? await kvPipe(mids.flatMap(id => [["GET", `mission:${id}`], ["HGETALL", `joins:${id}`]])) : [];
  const missions = mids.map((id, i) => { const m = missRaw[2 * i] && JSON.parse(missRaw[2 * i]); if (m) m.joins = hash(missRaw[2 * i + 1]); return m; }).filter(Boolean);
  const students = users.filter(u => u.role === "student"), teachers = users.filter(u => u.role === "teacher");
  const ptsRaw = students.length ? await kvPipe(students.map(u => ["GET", `pts:${u.id}`])) : [];
  const wk = weekKey(), prevWk = weekKey(Date.now() - 7 * 86400e3);
  const [wkNow, wkPrev, ...bw] = await kvPipe([["HGETALL", `wk:${wk}`], ["HGETALL", `wk:${prevWk}`], ...teachers.map(t => ["GET", `bwk:${t.id}:${wk}`])]);
  const name = Object.fromEntries(users.map(u => [String(u.id), u.name]));
  const since = Date.now() - 7 * 86400e3;
  const recent = sessions.filter(s => s.startedAt >= since);
  const visits = {};
  sessions.forEach(s => Object.keys(s.att).forEach(id => { visits[id] = (visits[id] || 0) + 1; }));
  missions.forEach(m => Object.entries(m.joins).forEach(([id, st]) => { if (st === "done") visits[id] = (visits[id] || 0) + 1; }));
  const grade = Object.fromEntries(users.map(u => [String(u.id), u.grade || ""]));
  const people = joins => Object.entries(joins).map(([id, st]) => ({ name: name[id] || id, grade: grade[id] || "", state: st }));
  const place = m => ({ school: m.school || "", district: m.district, address: m.address || "", lat: m.lat || null, lng: m.lng || null });
  const num = o => Object.fromEntries(Object.entries(hash(o)).map(([k, v]) => [k, Number(v)]));

  return {
    week: wk,
    totals: {
      students: students.length,
      teachers: teachers.filter(t => t.status === "active").length,
      pending: teachers.filter(t => t.status === "pending").length,
      clubs: missions.filter(m => m.type === "c").length,
      missions: missions.filter(m => m.type === "m").length,
      sessions7: recent.length,
      checkins7: recent.reduce((n, s) => n + Object.keys(s.att).length, 0),
      unique7: new Set(recent.flatMap(s => Object.keys(s.att))).size,
      openNow: sessions.filter(s => isOpen(s)).length,
    },
    pointsWeek: num(wkNow), pointsPrevWeek: num(wkPrev),
    teachers: teachers.map((t, i) => {
      const mine = missions.filter(m => String(m.authorId) === String(t.id));
      const ss = sessions.filter(s => s.teacherId === String(t.id));
      const checks = ss.reduce((n, s) => n + Object.keys(s.att).length, 0);
      const hand = ss.reduce((n, s) => n + Object.values(s.att).filter(r => r.via === "hand").length, 0);
      const missionsDone = mine.filter(m => m.type === "m" && Object.values(m.joins).includes("done")).length;
      const given = ss.reduce((n, s) => n + s.bonus + Object.values(s.att).reduce((k, r) => k + (r.pts || 0) + (r.bonusStreak || 0), 0), 0)
        + mine.reduce((n, m) => n + (m.type === "m" ? m.gp * Object.values(m.joins).filter(x => x === "done").length : 0), 0);
      return { id: String(t.id), name: t.name, subject: t.subject, status: t.status, username: t.tg && t.tg.username,
        clubs: mine.filter(m => m.type === "c").length, missions: mine.filter(m => m.type === "m").length,
        sessions: ss.length, checkins: checks, avg: ss.length ? Math.round(checks / ss.length * 10) / 10 : 0,
        handShare: checks ? Math.round(hand / checks * 100) : 0, bonusWeek: Number(bw[i] || 0), bonusWeekCap: RULES.BONUS_TEACHER_WEEK,
        lastSession: ss[0] ? ss[0].startedAt : null, given, level: level(ss.length + missionsDone, TEACHER_TITLES).name,
        students: new Set(ss.flatMap(s => Object.keys(s.att))).size };
    }).sort((a, b) => b.checkins - a.checkins || b.clubs + b.missions - a.clubs - a.missions),
    clubs: missions.filter(m => m.type === "c").map(m => {
      const ss = sessions.filter(s => s.mid === m.id);
      const checks = ss.reduce((n, s) => n + Object.keys(s.att).length, 0);
      return { id: m.id, title: m.title, teacher: m.authorName, signed: Object.keys(m.joins).length, spots: m.spots, sessions: ss.length,
        avg: ss.length ? Math.round(checks / ss.length * 10) / 10 : 0, last: ss[0] ? ss[0].startedAt : null, live: ss.some(s => isOpen(s)),
        date: m.date, time: m.time, where: m.where, ...place(m), people: people(m.joins) };
    }).sort((a, b) => b.sessions - a.sessions),
    missions: missions.filter(m => m.type === "m").map(m => ({ id: m.id, title: m.title, teacher: m.authorName, gp: m.gp, date: m.date,
      signed: Object.keys(m.joins).length, done: Object.values(m.joins).filter(x => x === "done").length, status: m.status,
      time: m.time, where: m.where, ...place(m), people: people(m.joins) })),
    sessions: sessions.slice(0, 40).map(s => ({ id: s.id, title: s.title, teacher: s.teacherName, startedAt: s.startedAt, live: isOpen(s), bonus: s.bonus,
      here: Object.entries(s.att).map(([id, r]) => ({ name: name[id] || id, via: r.via })) })),
    students: students.map((u, i) => { const p = Number(ptsRaw[i] || 0); return { id: String(u.id), name: u.name, grade: u.grade, pts: p, level: level(visits[u.id] || 0).n, levelName: level(visits[u.id] || 0).name, visits: visits[u.id] || 0 }; })
      .sort((a, b) => b.pts - a.pts),
    ledger: ledgerRaw.map(x => JSON.parse(x)).map(e => ({ ...e, byName: name[e.by] || "" })),
  };
}

// --- personal cabinets ---
// Consecutive weeks (Mon-Sun, Tashkent) with at least one visit; this week counts once it has a visit,
// and an empty current week does not break the streak yet.
function weekStreaks(times) {
  const weeks = new Set(times.map(t => weekKey(t)));
  const prev = w => weekKey(Date.parse(w + "T12:00:00Z") - 7 * 86400e3 - TZ);
  let w = weekKey(), cur = 0;
  if (!weeks.has(w)) w = prev(w);
  while (weeks.has(w)) { cur++; w = prev(w); }
  let best = 0, run = 0, last = null;
  [...weeks].sort().forEach(k => { run = last && prev(k) === last ? run + 1 : 1; best = Math.max(best, run); last = k; });
  return { current: cur, best };
}

// Student cabinet: visit level, GOOD, clubs attended, missions done, week streak, recent log.
async function studentCabinet(u) {
  const id = String(u.id);
  const [p, sids, mids, log, cls] = await kvPipe([["GET", `pts:${id}`], ["SMEMBERS", `uatt:${id}`], ["SMEMBERS", `uj:${id}`],
    ["LRANGE", `log:${id}`, 0, 49], ["GET", `cls:${u.grade}`]]);
  const raw = await kvPipe([...sids.map(s => ["GET", `sess:${s}`]), ...mids.flatMap(m => [["GET", `mission:${m}`], ["HGET", `joins:${m}`, id]])]);
  const sessions = sids.map((s, i) => raw[i] && JSON.parse(raw[i])).filter(Boolean);
  const done = mids.map((m, i) => ({ m: raw[sids.length + 2 * i] && JSON.parse(raw[sids.length + 2 * i]), st: raw[sids.length + 2 * i + 1] }))
    .filter(x => x.m && x.st === "done").map(x => x.m);
  const clubs = {};
  sessions.forEach(s => { const c = clubs[s.mid] || (clubs[s.mid] = { id: s.mid, title: s.title, teacher: s.teacherName, visits: 0, last: 0 }); c.visits++; c.last = Math.max(c.last, s.startedAt); });
  const visits = sessions.length + done.length;
  const times = [...sessions.map(s => s.startedAt), ...done.map(m => Date.parse((m.date || "2000-01-01") + "T12:00:00+05:00"))];
  return { role: "student", points: Number(p || 0), classPoints: Number(cls || 0), level: level(visits), titles: TITLES,
    visits, sessions: sessions.length, missionsDone: done.length, clubs: Object.values(clubs).sort((a, b) => b.visits - a.visits),
    missions: done.map(m => ({ id: m.id, title: m.title, gp: m.gp, date: m.date })), streak: weekStreaks(times),
    log: log.map(x => JSON.parse(x)).map(e => ({ t: e.t, a: e.a, type: e.type, title: e.title, reason: e.reason || "" })) };
}

// Teacher cabinet: experience level by sessions held + missions completed, attendance, GOOD given.
async function teacherCabinet(u) {
  const id = String(u.id), wk = weekKey();
  const [sids, mids, bw] = await kvPipe([["SMEMBERS", `tsess:${id}`], ["SMEMBERS", "missions"], ["GET", `bwk:${id}:${wk}`]]);
  const raw = await kvPipe([...sids.flatMap(s => [["GET", `sess:${s}`], ["HGETALL", `att:${s}`], ["GET", `bonsum:${s}`]]), ...mids.map(m => ["GET", `mission:${m}`])]);
  const sessions = sids.map((s, i) => {
    const x = raw[3 * i] && JSON.parse(raw[3 * i]); if (!x) return null;
    x.att = Object.values(hash(raw[3 * i + 1])).map(v => JSON.parse(v)); x.att.ids = Object.keys(hash(raw[3 * i + 1])); x.bonus = Number(raw[3 * i + 2] || 0);
    return x;
  }).filter(Boolean);
  const mine = mids.map((m, i) => raw[3 * sids.length + i] && JSON.parse(raw[3 * sids.length + i])).filter(m => m && String(m.authorId) === id);
  const mj = mine.length ? await kvPipe(mine.map(m => ["HGETALL", `joins:${m.id}`])) : [];
  mine.forEach((m, i) => { m.joins = hash(mj[i]); });
  const doneMissions = mine.filter(m => m.type === "m" && Object.values(m.joins).includes("done"));
  const checkins = sessions.reduce((n, s) => n + s.att.length, 0);
  const attendGood = sessions.reduce((n, s) => n + s.att.reduce((k, r) => k + (r.pts || 0) + (r.bonusStreak || 0), 0), 0);
  const bonusGood = sessions.reduce((n, s) => n + s.bonus, 0);
  const missionGood = mine.reduce((n, m) => n + (m.type === "m" ? m.gp * Object.values(m.joins).filter(x => x === "done").length : 0), 0);
  const exp = sessions.length + doneMissions.length;
  return { role: "teacher", level: level(exp, TEACHER_TITLES), titles: TEACHER_TITLES,
    clubs: mine.filter(m => m.type === "c").length, missions: mine.filter(m => m.type === "m").length,
    sessions: sessions.length, checkins, students: new Set(sessions.flatMap(s => s.att.ids)).size,
    avg: sessions.length ? Math.round(checkins / sessions.length * 10) / 10 : 0,
    given: { total: attendGood + bonusGood + missionGood, attendance: attendGood, bonus: bonusGood, missions: missionGood },
    bonusWeek: Number(bw || 0), bonusWeekCap: RULES.BONUS_TEACHER_WEEK,
    streak: weekStreaks([...sessions.map(s => s.startedAt), ...doneMissions.map(m => Date.parse((m.date || "2000-01-01") + "T12:00:00+05:00"))]),
    since: u.decidedAt || u.createdAt };
}

module.exports = { RULES, REASONS, TITLES, TEACHER_TITLES, level, studentCabinet, teacherCabinet, weekStreaks, dayKey, weekKey, qrCode, readCode, getSess, isOpen, startSession, endSession, openSessionOf,
  attendance, award, checkIn, revoke, bonus, sessionView, dashboard };

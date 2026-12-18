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
// Sessions work for clubs and missions alike. Whoever scans is counted, signed up or not:
//   a registered student who had not signed up is added to the club/mission (joins:{mid} -> joined, walk-in);
//   someone not registered yet is saved as a guest: guest:{tg id} JSON {id,name,username}, guests set,
//   gatt:{tg id} set of sessions, and att:{sid} gets {guest:true}. Registering later keeps these visits.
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
const LEVELS = [[0, "Новичок"], [100, "Активист"], [250, "Энтузиаст"], [500, "Лидер"], [1000, "Амбассадор"], [2000, "Легенда"]];
const TZ = 5 * 3600e3; // Tashkent, UTC+5

const level = pts => {
  let i = 0; while (i + 1 < LEVELS.length && pts >= LEVELS[i + 1][0]) i++;
  return { n: i + 1, name: LEVELS[i][1], from: LEVELS[i][0], next: LEVELS[i + 1] ? LEVELS[i + 1][0] : null };
};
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
  const s = { id: crypto.randomBytes(4).toString("hex"), mid: m.id, type: m.type || "c", title: m.title, teacherId: String(teacher.id), teacherName: teacher.name,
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
  const [day, st, joined] = await kvPipe([["INCR", `day:${sid}:${dayKey()}`], ["HGET", `streak:${sid}`, s.mid], ["HGET", `joins:${s.mid}`, sid]]);
  // Came without signing up: count them in the club/mission, so the teacher sees them and can confirm a mission.
  const signed = !!joined;
  if (!signed) await kvPipe([["HSET", `joins:${s.mid}`, sid, "joined"], ["SADD", `uj:${sid}`, s.mid]]);
  const old = st ? JSON.parse(st) : { n: 0, last: null };
  const n = old.last && old.last === s.prev ? old.n + 1 : 1;
  const counts = day <= RULES.DAY_MAX;
  const streakBonus = counts && n % RULES.STREAK_EVERY === 0 ? RULES.STREAK_BONUS : 0;
  const pts = counts ? RULES.CHECKIN : 0;
  await kvPipe([["HSET", `att:${s.id}`, sid, JSON.stringify({ t: now, pts, bonusStreak: streakBonus, streak: n, via, signed })],
    ["HSET", `streak:${sid}`, s.mid, JSON.stringify({ n, last: s.id })], ["SADD", `uatt:${sid}`, s.id], ["EXPIRE", `day:${sid}:${dayKey()}`, 172800]]);
  const meta = { sid: s.id, title: s.title, by: s.teacherId, via };
  await award(student, pts, "checkin", meta);
  await award(student, streakBonus, "streak", { ...meta, streak: n });
  return { ok: true, title: s.title, pts, streak: n, streakBonus, capped: !counts, signed };
}

// Someone who scanned the QR but has not registered in the app yet: saved with their Telegram data, no points.
async function guestCheckIn(from, s) {
  const id = String(from.id), now = Date.now();
  const g = { id, name: [from.first_name, from.last_name].filter(Boolean).join(" ") || (from.username ? "@" + from.username : "Гость"),
    username: from.username || null, lang: from.language_code || null, at: now };
  const first = await kv("HSETNX", `att:${s.id}`, id, JSON.stringify({ t: now, pts: 0, via: "qr", guest: true, signed: false }));
  if (!first) return { error: "already", title: s.title };
  await kvPipe([["SET", `guest:${id}`, JSON.stringify(g)], ["SADD", "guests", id], ["SADD", `gatt:${id}`, s.id]]);
  return { ok: true, title: s.title, guest: true };
}

// After a guest registers as a student: their visits become their own (no points for the past, profile counts them).
async function adoptGuest(u) {
  const id = String(u.id);
  const sids = await kv("SMEMBERS", `gatt:${id}`);
  if (!sids || !sids.length) return 0;
  const raw = await kvPipe(sids.flatMap(sid => [["HGET", `att:${sid}`, id], ["GET", `sess:${sid}`]]));
  const cmds = [];
  sids.forEach((sid, i) => {
    if (!raw[2 * i]) return;
    const r = JSON.parse(raw[2 * i]); delete r.guest; r.wasGuest = true;
    cmds.push(["HSET", `att:${sid}`, id, JSON.stringify(r)], ["SADD", `uatt:${id}`, sid]);
    const s = raw[2 * i + 1] && JSON.parse(raw[2 * i + 1]);
    if (s) cmds.push(["HSETNX", `joins:${s.mid}`, id, "joined"], ["SADD", `uj:${id}`, s.mid]);
  });
  cmds.push(["DEL", `gatt:${id}`], ["SREM", "guests", id]);
  await kvPipe(cmds);
  return sids.length;
}

// Names and Telegram data for a list of ids: registered users first, guests for the rest.
async function people(ids) {
  if (!ids.length) return {};
  const raw = await kvPipe(ids.flatMap(id => [["GET", `user:${id}`], ["GET", `guest:${id}`]]));
  return Object.fromEntries(ids.map((id, i) => {
    const u = raw[2 * i] && JSON.parse(raw[2 * i]), g = raw[2 * i + 1] && JSON.parse(raw[2 * i + 1]);
    if (u) return [id, { name: u.name, grade: u.grade || "", username: u.tg && u.tg.username || null, role: u.role, guest: false }];
    if (g) return [id, { name: g.name, grade: "", username: g.username, role: "guest", guest: true }];
    return [id, { name: "?", grade: "", username: null, role: null, guest: false }];
  }));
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
  await kvPipe([["HDEL", `att:${s.id}`, sid], ["SREM", `uatt:${sid}`, s.id], ["SREM", `gatt:${sid}`, s.id],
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
  const pool = Math.min(RULES.POOL_MAX, RULES.POOL_PER * Object.values(att).filter(r => !r.guest).length), wk = weekKey(), tid = String(teacher.id);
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
  const [given, used, weekUsed] = await kvPipe([["HGETALL", `bon:${s.id}`], ["GET", `bonsum:${s.id}`], ["GET", `bwk:${s.teacherId}:${wk}`]]);
  const who = await people(ids);
  const g = hash(given);
  const row = id => ({ id, name: who[id].name, grade: who[id].grade, username: who[id].username });
  const here = Object.entries(att).sort((a, b) => b[1].t - a[1].t).map(([id, r]) => ({ ...row(id), t: r.t, via: r.via, pts: r.pts + (r.bonusStreak || 0), streak: r.streak,
    bonus: Number(g[id] || 0), guest: !!r.guest, signed: r.signed !== false }));
  const pool = Math.min(RULES.POOL_MAX, RULES.POOL_PER * here.filter(h => !h.guest).length);
  return { id: s.id, mid: s.mid, type: s.type || "c", title: s.title, startedAt: s.startedAt, endsAt: s.endsAt, open: isOpen(s), closedAt: s.closedAt,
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
  const byId = Object.fromEntries(users.map(u => [String(u.id), u]));
  const guestIds = [...new Set(sessions.flatMap(s => Object.keys(s.att)).filter(id => !byId[id]))];
  const guestRaw = guestIds.length ? await kvPipe(guestIds.map(id => ["GET", `guest:${id}`])) : [];
  const guests = Object.fromEntries(guestIds.map((id, i) => [id, guestRaw[i] ? JSON.parse(guestRaw[i]) : { id, name: id, username: null }]));
  const person = (id, r) => { const u = byId[id], g = guests[id];
    return { id, name: u ? u.name : g ? g.name : id, grade: u ? u.grade || "" : "", username: u ? u.tg && u.tg.username || null : g ? g.username : null,
      guest: !u, signed: r.signed !== false, via: r.via, t: r.t }; };
  const since = Date.now() - 7 * 86400e3;
  const recent = sessions.filter(s => s.startedAt >= since);
  const visits = {};
  sessions.forEach(s => Object.keys(s.att).forEach(id => { visits[id] = (visits[id] || 0) + 1; }));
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
      guests: guestIds.length,
    },
    pointsWeek: num(wkNow), pointsPrevWeek: num(wkPrev),
    teachers: teachers.map((t, i) => {
      const mine = missions.filter(m => String(m.authorId) === String(t.id));
      const ss = sessions.filter(s => s.teacherId === String(t.id));
      const checks = ss.reduce((n, s) => n + Object.keys(s.att).length, 0);
      const hand = ss.reduce((n, s) => n + Object.values(s.att).filter(r => r.via === "hand").length, 0);
      return { id: String(t.id), name: t.name, subject: t.subject, status: t.status, username: t.tg && t.tg.username, homeroom: t.homeroom || null, psych: !!t.psych,
        clubs: mine.filter(m => m.type === "c").length, missions: mine.filter(m => m.type === "m").length,
        sessions: ss.length, checkins: checks, avg: ss.length ? Math.round(checks / ss.length * 10) / 10 : 0,
        handShare: checks ? Math.round(hand / checks * 100) : 0, bonusWeek: Number(bw[i] || 0), bonusWeekCap: RULES.BONUS_TEACHER_WEEK,
        lastSession: ss[0] ? ss[0].startedAt : null };
    }).sort((a, b) => b.checkins - a.checkins || b.clubs + b.missions - a.clubs - a.missions),
    clubs: missions.filter(m => m.type === "c").map(m => {
      const ss = sessions.filter(s => s.mid === m.id);
      const checks = ss.reduce((n, s) => n + Object.keys(s.att).length, 0);
      return { id: m.id, title: m.title, teacher: m.authorName, signed: Object.keys(m.joins).length, spots: m.spots, sessions: ss.length,
        avg: ss.length ? Math.round(checks / ss.length * 10) / 10 : 0, last: ss[0] ? ss[0].startedAt : null, live: ss.some(s => isOpen(s)),
        liveSid: (ss.find(s => isOpen(s)) || {}).id || null };
    }).sort((a, b) => b.sessions - a.sessions),
    missions: missions.filter(m => m.type === "m").map(m => { const ss = sessions.filter(s => s.mid === m.id);
      return { id: m.id, title: m.title, teacher: m.authorName, gp: m.gp, date: m.date, time: m.time || "",
        signed: Object.keys(m.joins).length, done: Object.values(m.joins).filter(x => x === "done").length, status: m.status,
        came: new Set(ss.flatMap(s => Object.keys(s.att))).size, live: ss.some(s => isOpen(s)), liveSid: (ss.find(s => isOpen(s)) || {}).id || null }; }),
    sessions: sessions.slice(0, 60).map(s => ({ id: s.id, mid: s.mid, type: s.type || (missions.find(m => m.id === s.mid) || {}).type || "c", title: s.title, teacher: s.teacherName,
      startedAt: s.startedAt, live: isOpen(s), bonus: s.bonus,
      here: Object.entries(s.att).sort((a, b) => a[1].t - b[1].t).map(([id, r]) => person(id, r)) })),
    students: students.map((u, i) => { const p = Number(ptsRaw[i] || 0); return { id: String(u.id), name: u.name, grade: u.grade, pts: p, level: level(p).name, visits: visits[u.id] || 0 }; })
      .sort((a, b) => b.pts - a.pts),
    ledger: ledgerRaw.map(x => JSON.parse(x)).map(e => ({ ...e, byName: name[e.by] || "" })),
  };
}

module.exports = { RULES, REASONS, LEVELS, level, dayKey, weekKey, qrCode, readCode, getSess, isOpen, startSession, endSession, openSessionOf,
  attendance, award, checkIn, guestCheckIn, adoptGuest, people, revoke, bonus, sessionView, dashboard };

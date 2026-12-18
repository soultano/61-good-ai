// Development profile of a student, built only from what they choose and how they take part:
// clubs attended, missions done, teacher bonuses with their reason, teacher observations, streaks, punctuality.
// It is a guide for parents, the homeroom teacher and the school psychologist, not a test or a diagnosis.
//
// Models behind it (all well-known and school-safe):
//   - Holland RIASEC (career interests) -> archetype and career fields;
//   - Prediger's people / things / ideas / data -> where the student's attention goes;
//   - Gardner's multiple intelligences -> wording of the directions;
//   - observed behaviour traits (persistence, curiosity, social, initiative, creativity, organisation, self-regulation).
//
// Keys read: user:{id}, uatt:{id}, uj:{id}, log:{id}, streak:{id}, sess:{sid}, att:{sid}, sobs:{sid}, mission:{mid}, joins:{mid}.
// Keys written: sobs:{sid} hash student -> JSON {t, by, tags} (teacher observations, see observe()),
//   prof:{student} last full profile (JSON), profh:{student} weekly history (list, newest first, 52 weeks).
const crypto = require("crypto");
const { BOT_TOKEN, kv, kvPipe, hash, tg, allUsers, isAdmin } = require("./_lib");

const DAY = 86400e3;
const sat = (x, k) => Math.round(100 * (1 - Math.exp(-Math.max(0, x) / k)));

// The 8 categories of clubs and missions (same order as in the app).
const CATS = [
  { name: "Спорт", e: "⚽", mi: "телесно-кинестетический", riasec: { R: 1 }, focus: { things: 1 } },
  { name: "IT", e: "💻", mi: "логико-математический", riasec: { I: .6, C: .4 }, focus: { data: .6, things: .4 } },
  { name: "Творчество", e: "🎨", mi: "визуально-пространственный", riasec: { A: 1 }, focus: { ideas: 1 } },
  { name: "Книги и языки", e: "📚", mi: "лингвистический", riasec: { A: .5, S: .5 }, focus: { ideas: .5, people: .5 } },
  { name: "Медиа", e: "📸", mi: "межличностный", riasec: { E: .5, A: .5 }, focus: { people: .6, ideas: .4 } },
  { name: "Экология", e: "🌱", mi: "натуралистический", riasec: { R: .5, S: .5 }, focus: { things: .6, people: .4 } },
  { name: "Музыка", e: "🎧", mi: "музыкальный", riasec: { A: 1 }, focus: { ideas: .7, people: .3 } },
  { name: "Наука", e: "🔬", mi: "логико-математический", riasec: { I: 1 }, focus: { data: .5, ideas: .5 } },
];

// What a teacher can note about a student at a session. The last three are wellbeing signals:
// they are shown only to the homeroom teacher and the psychologist, never to the student or parents.
const OBS = [
  ["lead", "👑", "Ведёт за собой"], ["team", "🤝", "Командный игрок"], ["help", "🫶", "Помогает другим"],
  ["focus", "🎯", "Сосредоточенность"], ["curious", "❓", "Задаёт вопросы"], ["creative", "💡", "Необычные идеи"],
  ["careful", "🧩", "Доводит до конца"], ["speak", "🗣", "Хорошо объясняет"], ["calm", "🧘", "Спокойствие в трудном"],
  ["quiet", "🌙", "Держится в стороне"], ["tired", "😔", "Усталость или грусть"], ["distract", "🌀", "Отвлекается"],
];
const CONCERN = new Set(["quiet", "tired", "distract"]);
const OBS_KEYS = OBS.map(o => o[0]);

const TRAITS = {
  persistence: { name: "Настойчивость", e: "🔥",
    strong: "Ходит регулярно и доводит начатое до конца: держит серии занятий подряд.",
    grow: "Пока ходит урывками, ритм только складывается.",
    tip: "Выберите вместе одно занятие и договоритесь о 4 встречах подряд. Серия в приложении поможет увидеть прогресс." },
  curiosity: { name: "Любознательность", e: "❓",
    strong: "Пробует разные направления и задаёт вопросы: открытость новому.",
    grow: "Держится знакомого, новое пробует редко.",
    tip: "Предложите одно «пробное» занятие в новом для него направлении раз в месяц, без обязательств продолжать." },
  social: { name: "Отзывчивость и командность", e: "🫶",
    strong: "Помогает другим, хорошо работает в команде, участвует в общих делах школы.",
    grow: "Пока больше действует сам, чем вместе с другими.",
    tip: "Подойдут командные миссии и волонтёрство: небольшая роль в общем деле, где его вклад заметен." },
  initiative: { name: "Инициативность", e: "👑",
    strong: "Проявляет активность, берёт слово и ведёт за собой.",
    grow: "Пока редко берёт инициативу на себя.",
    tip: "Дайте небольшую роль с ответственностью: рассказать о результате, провести разминку, помочь младшим." },
  creativity: { name: "Креативность", e: "💡",
    strong: "Предлагает необычные идеи и решения, тянется к творчеству.",
    grow: "Творческая сторона пока мало проявлялась.",
    tip: "Задачи без одного правильного ответа: придумать, нарисовать, снять, сочинить. Хвалите за идею, а не за «красиво»." },
  organisation: { name: "Организованность", e: "🧩",
    strong: "Приходит вовремя, работает аккуратно, доводит дело до результата.",
    grow: "Пунктуальность и доведение до результата пока даются непросто.",
    tip: "Помогите с планированием: общий календарь кружков, напоминание за час, разбор «что получилось» после занятия." },
  selfreg: { name: "Саморегуляция и внимание", e: "🎯",
    strong: "Умеет сосредоточиться и сохраняет спокойствие в трудной ситуации.",
    grow: "Удерживать внимание пока бывает трудно.",
    tip: "Короткие задачи с понятным финишем, перерывы на движение, спокойная похвала за сосредоточенность." },
};

// Archetypes follow Holland's six RIASEC types.
const ARCH = {
  R: { e: "🛠", name: "Деятель", tagline: "Учится руками и движением",
    desc: "Раскрывается в практике: спорт, техника, работа на природе. Ценит конкретный результат, который можно увидеть и потрогать.",
    parent: ["Давайте задачи «сделать руками»: собрать, починить, приготовить, сходить в поход.", "Хвалите за усилие и конкретный результат."],
    teacher: ["Включайте практику и роли с действием: капитан, техник, ведущий опыта.", "Объясняйте через пример и модель, а не только текстом."],
    career: ["инженерия и робототехника", "спорт и тренерская работа", "архитектура и строительство", "агро- и эко-технологии", "медицина: хирургия, реабилитация"],
    psych: ["Может терять мотивацию на теоретических предметах: важно показывать практический смысл.", "Нужна возможность двигаться: долгая неподвижность снижает внимание."] },
  I: { e: "🔬", name: "Исследователь", tagline: "Хочет понять, как всё устроено",
    desc: "Тянется к науке, технологиям и загадкам. Любит разбираться в причинах, ставить вопросы и проверять гипотезы.",
    parent: ["Поддерживайте вопросы «почему?»: ищите ответы вместе, ходите в музеи, на научные выставки.", "Дайте время на собственные проекты, даже если они кажутся несерьёзными."],
    teacher: ["Давайте задачи-исследования и «трудные» вопросы со звёздочкой.", "Предложите олимпиады, проектную работу, роль эксперта в группе."],
    career: ["программирование и анализ данных", "медицина и биотехнологии", "инженерные науки", "физика, химия, научные исследования", "кибербезопасность"],
    psych: ["Следить за балансом: увлечённость может уводить от общения со сверстниками.", "Может болезненно переживать ошибки: важна культура «ошибка = данные»."] },
  A: { e: "🎨", name: "Творец", tagline: "Видит мир по-своему",
    desc: "Выражает себя через образы, звук, слово и идеи. Ценит свободу, оригинальность и возможность сделать по-своему.",
    parent: ["Оставляйте место для свободного творчества без оценок.", "Показывайте работы семье, ведите «портфолио» его идей."],
    teacher: ["Давайте выбор формы результата: рисунок, видео, рассказ, музыка.", "Оценивайте идею и смелость, а не только аккуратность."],
    career: ["дизайн и архитектура", "медиа, кино и фотография", "музыка и сцена", "журналистика и литература", "UX/UI и гейм-дизайн"],
    psych: ["Высокая чувствительность к критике: обратная связь лучше в формате «что сильно, что попробовать».", "Строгие рамки без выбора могут вызывать протест или апатию."] },
  S: { e: "🤝", name: "Наставник", tagline: "Силён в людях",
    desc: "Замечает других, помогает, объясняет и объединяет. Получает энергию от общего дела и пользы для людей.",
    parent: ["Отмечайте заботу о других: это настоящая сила, а не «мягкость».", "Учите говорить «нет»: отзывчивым детям важно беречь себя."],
    teacher: ["Дайте роль помощника, наставника младших, модератора в группе.", "Подходят волонтёрские и социальные миссии."],
    career: ["педагогика и психология", "медицина и уход", "социальная работа и НКО", "HR и управление командами", "сервис и гостеприимство"],
    psych: ["Риск перегрузки чужими задачами и трудности с границами.", "Остро реагирует на конфликты в коллективе: стоит замечать изменения в настроении."] },
  E: { e: "🚀", name: "Лидер", tagline: "Берёт инициативу",
    desc: "Любит влиять, организовывать и вести за собой. Много энергии, готовность рисковать и брать ответственность.",
    parent: ["Давайте реальную ответственность: семейный проект, бюджет поездки, организация праздника.", "Обсуждайте не только успех, но и как он учитывает мнение других."],
    teacher: ["Роль капитана, организатора события, ведущего презентации.", "Предложите школьное самоуправление, дебаты, бизнес-игры."],
    career: ["предпринимательство", "менеджмент и управление проектами", "маркетинг и продажи", "право и политика", "медиа и PR"],
    psych: ["Следить за тем, чтобы лидерство не превращалось в доминирование над другими.", "Тяжело переносит неудачи на публике: важна поддержка после провалов."] },
  C: { e: "🧩", name: "Организатор", tagline: "Любит порядок и точность",
    desc: "Надёжность и внимание к деталям, ценит понятные правила и структуру. На такого человека можно положиться.",
    parent: ["Поручайте задачи на планирование: расписание, список покупок, сборы в поездку.", "Помогайте пробовать новое маленькими шагами: неопределённость может тревожить."],
    teacher: ["Дайте роль ответственного за порядок, учёт, таймкипера в команде.", "Чёткие критерии и пример хорошей работы помогают раскрыться."],
    career: ["финансы и бухгалтерия", "логистика и управление процессами", "аналитика и IT-администрирование", "юриспруденция и документоведение", "фармацевтика и лабораторная работа"],
    psych: ["Может тревожиться при резких изменениях планов: предупреждайте заранее.", "Перфекционизм: стоит хвалить за процесс, а не только за безупречный результат."] },
};

// --- parent invite links: t.me/goodaiuz_bot?start=p_<student>_<sig>; the student can reset them ---
const INV_KEY = crypto.createHash("sha256").update("parent:" + (BOT_TOKEN || "dev")).digest();
const invSig = (sid, nonce) => crypto.createHmac("sha256", INV_KEY).update(`${sid}:${nonce || ""}`).digest("hex").slice(0, 10);
const inviteCode = u => `p_${u.id}_${invSig(u.id, u.pnonce)}`;
const INV_RE = /^p_(\d{1,15})_([0-9a-f]{10})$/;
function readInvite(code, student) {
  const m = String(code || "").match(INV_RE);
  if (!m || !student || String(student.id) !== m[1]) return false;
  const good = invSig(student.id, student.pnonce);
  return crypto.timingSafeEqual(Buffer.from(good), Buffer.from(m[2]));
}
const inviteStudentId = code => (String(code || "").match(INV_RE) || [])[1] || null;

// --- access: who sees which version of a profile ---
// student: own, soft; parent: own children; teacher: homeroom class; psych: psychologist and admins, everything.
function access(me, student) {
  if (!me || !student || student.role !== "student") return null;
  const sid = String(student.id);
  if (isAdmin(me.id) || (me.role === "teacher" && me.status === "active" && me.psych)) return "psych";
  if (me.role === "teacher" && me.status === "active" && me.homeroom && me.homeroom === student.grade) return "teacher";
  if ((me.kids || []).map(String).includes(sid)) return "parent";
  if (String(me.id) === sid) return "student";
  return null;
}
// Students the user may open from a list.
function visibleStudents(me, users) {
  return users.filter(u => u.role === "student" && access(me, u) && String(u.id) !== String(me.id));
}

// --- data: everything about many students in 3 round trips ---
async function loadSignals(ids) {
  ids = ids.map(String);
  if (!ids.length) return {};
  const r1 = await kvPipe(ids.flatMap(id => [["GET", `user:${id}`], ["SMEMBERS", `uatt:${id}`], ["SMEMBERS", `uj:${id}`],
    ["LRANGE", `log:${id}`, 0, 199], ["HGETALL", `streak:${id}`]]));
  const base = ids.map((id, i) => ({ id, user: r1[5 * i] ? JSON.parse(r1[5 * i]) : null, sids: r1[5 * i + 1] || [], mids: r1[5 * i + 2] || [],
    log: (r1[5 * i + 3] || []).map(x => JSON.parse(x)), streak: Object.values(hash(r1[5 * i + 4])).map(v => JSON.parse(v)) }));
  const sessIds = [...new Set(base.flatMap(b => b.sids))];
  const pairs = base.flatMap(b => b.sids.map(s => [b.id, s]));
  const jpairs = base.flatMap(b => b.mids.map(m => [b.id, m]));
  const r2 = await kvPipe([...sessIds.map(s => ["GET", `sess:${s}`]), ...pairs.flatMap(([u, s]) => [["HGET", `att:${s}`, u], ["HGET", `sobs:${s}`, u]]),
    ...jpairs.map(([u, m]) => ["HGET", `joins:${m}`, u])]);
  const sess = {};
  sessIds.forEach((s, i) => { if (r2[i]) sess[s] = JSON.parse(r2[i]); });
  const att = {}, obs = {}, joins = {};
  let o = sessIds.length;
  pairs.forEach(([u, s], i) => { att[u + ":" + s] = r2[o + 2 * i] ? JSON.parse(r2[o + 2 * i]) : null; obs[u + ":" + s] = r2[o + 2 * i + 1] ? JSON.parse(r2[o + 2 * i + 1]) : null; });
  o += pairs.length * 2;
  jpairs.forEach(([u, m], i) => { joins[u + ":" + m] = r2[o + i]; });
  const missIds = [...new Set([...jpairs.map(p => p[1]), ...Object.values(sess).map(s => s.mid)])];
  const r3 = missIds.length ? await kvPipe(missIds.map(m => ["GET", `mission:${m}`])) : [];
  const miss = {};
  missIds.forEach((m, i) => { if (r3[i]) miss[m] = JSON.parse(r3[i]); });
  const out = {};
  for (const b of base) {
    const visits = b.sids.map(s => sess[s] && att[b.id + ":" + s] && { s: sess[s], a: att[b.id + ":" + s], o: obs[b.id + ":" + s], cat: miss[sess[s].mid] ? miss[sess[s].mid].cat : null })
      .filter(Boolean).sort((x, y) => x.a.t - y.a.t);
    const missions = b.mids.map(m => miss[m] && { m: miss[m], state: joins[b.id + ":" + m] }).filter(x => x && x.state && x.m.type === "m");
    out[b.id] = { user: b.user, visits, missions, log: b.log, streak: b.streak };
  }
  return out;
}

// --- the model ---
function compute(sig, now = Date.now()) {
  const u = sig.user, visits = sig.visits, missions = sig.missions, log = sig.log;
  const done = missions.filter(x => x.state === "done"), joined = missions.filter(x => x.state === "joined");
  const bonus = {}; log.filter(e => e.type === "bonus").forEach(e => { bonus[e.reason] = (bonus[e.reason] || 0) + 1; });
  const doneAt = log.filter(e => e.type === "mission").map(e => e.t);
  const tags = {}; OBS_KEYS.forEach(k => { tags[k] = 0; });
  const obsList = visits.filter(v => v.o && v.o.tags).map(v => ({ t: v.o.t, by: v.o.byName || "", title: v.s.title, tags: v.o.tags }));
  obsList.forEach(x => x.tags.forEach(k => { if (k in tags) tags[k]++; }));

  // Directions: what the student actually does, compared with what they said they like.
  const dom = CATS.map(() => ({ att: 0, done: 0, joined: 0 }));
  visits.forEach(v => { if (v.cat != null && dom[v.cat]) dom[v.cat].att++; });
  done.forEach(x => dom[x.m.cat] && dom[x.m.cat].done++);
  joined.forEach(x => dom[x.m.cat] && dom[x.m.cat].joined++);
  const declared = new Set((u.interests || []).map(Number));
  const w = dom.map((d, i) => d.att + d.done * 1.5 + d.joined * .5 + (declared.has(i) ? .5 : 0));
  const wMax = Math.max(...w, 1);
  const active = dom.map((d, i) => d.att + d.done > 0 ? i : -1).filter(i => i >= 0);

  // Behaviour.
  const handFree = visits.filter(v => v.a.via !== "hand");
  const punctual = handFree.filter(v => v.a.t - v.s.startedAt <= 10 * 60e3).length;
  const late = handFree.filter(v => v.a.t - v.s.startedAt > 25 * 60e3).length;
  const maxStreak = Math.max(0, ...sig.streak.map(s => s.n || 0), ...visits.map(v => v.a.streak || 0));
  const times = [...visits.map(v => v.a.t), ...doneAt];
  const weekOf = t => Math.floor((t + 5 * 3600e3 + 3 * DAY) / (7 * DAY));
  const weeks = new Set(times.map(weekOf)).size;
  const doneRate = missions.length ? done.length / missions.length : 0;
  const catAtt = i => dom[i].att + dom[i].done;
  const B = k => bonus[k] || 0;

  const ev = {
    persistence: maxStreak * 1.5 + weeks + (missions.length >= 2 ? doneRate * 3 : 0),
    curiosity: Math.max(0, active.length - 1) * 2.5 + tags.curious * 2 + (catAtt(7) + catAtt(3)) * .3,
    social: done.length * 1.5 + B("помощь") * 2 + tags.help * 2 + tags.team * 2 + (catAtt(4) + catAtt(5)) * .2,
    initiative: B("активность") * 2 + tags.lead * 3 + tags.speak * 2 + missions.length * .3,
    creativity: B("творчество") * 2 + tags.creative * 3 + (catAtt(2) + catAtt(6) + catAtt(4)) * .4,
    organisation: Math.max(0, punctual * .7 + tags.careful * 3 + B("результат") * 1.5 - late * .7),
    selfreg: Math.max(0, tags.focus * 3 + tags.calm * 2 - tags.distract * 2 + maxStreak * .3),
  };
  const K = { persistence: 8, curiosity: 6, social: 7, initiative: 7, creativity: 6, organisation: 7, selfreg: 5 };
  const traits = Object.keys(TRAITS).map(k => ({ key: k, name: TRAITS[k].name, e: TRAITS[k].e, score: sat(ev[k], K[k]) }));

  const events = visits.length + done.length + obsList.length;
  const confidence = events >= 20 ? "high" : events >= 6 ? "mid" : "low";

  // Where attention goes (Prediger) and the career type (Holland).
  const focus = { people: 0, things: 0, ideas: 0, data: 0 }, riasec = { R: 0, I: 0, A: 0, S: 0, E: 0, C: 0 };
  w.forEach((x, i) => { for (const [k, v] of Object.entries(CATS[i].focus)) focus[k] += x * v; for (const [k, v] of Object.entries(CATS[i].riasec)) riasec[k] += x * v; });
  const ts = Object.fromEntries(traits.map(t => [t.key, t.score / 100]));
  focus.people += (ts.social + ts.initiative) * 1.5; focus.data += ts.organisation * 1.5; focus.ideas += (ts.creativity + ts.curiosity) * 1.2; focus.things += ts.persistence * .5;
  riasec.S += ts.social * 2; riasec.E += ts.initiative * 2; riasec.C += ts.organisation * 2; riasec.I += ts.curiosity * 1.5; riasec.A += ts.creativity * 1.5;
  const fSum = Object.values(focus).reduce((a, b) => a + b, 0) || 1;
  const focusPct = Object.fromEntries(Object.entries(focus).map(([k, v]) => [k, Math.round(v / fSum * 100)]));
  const order = Object.entries(riasec).sort((a, b) => b[1] - a[1]);
  const events0 = visits.length + done.length;
  const top = order[0][1] > 0 && events0 >= 3 ? order[0][0] : null;
  const second = top && order[1][1] >= order[0][1] * .6 ? order[1][0] : null;

  // Strengths and growth zones. With little data nothing is called weak.
  const sorted = [...traits].sort((a, b) => b.score - a.score);
  const strengths = sorted.filter(t => t.score >= 35).slice(0, 3).map(t => ({ ...t, text: TRAITS[t.key].strong }));
  const topDom = w.map((x, i) => [x, i]).filter(([x, i]) => catAtt(i) >= 2).sort((a, b) => b[0] - a[0]).slice(0, 2);
  topDom.forEach(([, i]) => strengths.push({ key: "mi" + i, e: CATS[i].e, name: `${CATS[i].name}`, text: `Сильная сторона: ${CATS[i].mi} интеллект (по Гарднеру). Здесь больше всего активности.` }));
  const growth = confidence === "low" ? [] : sorted.slice(-2).reverse().filter(t => t.score < 50)
    .map(t => ({ ...t, text: TRAITS[t.key].grow, tip: TRAITS[t.key].tip }));

  const insights = [];
  const lazy = [...declared].filter(i => CATS[i] && catAtt(i) === 0);
  const fresh = active.filter(i => !declared.has(i));
  if (lazy.length && events >= 3) insights.push(`При регистрации выбран интерес к «${lazy.map(i => CATS[i].name).join("», «")}», но занятий там пока не было. Возможно, нет подходящего кружка или нужна поддержка, чтобы прийти впервые.`);
  if (fresh.length) insights.push(`Новое направление по собственному выбору: «${fresh.map(i => CATS[i].name).join("», «")}». Этого не было в интересах при регистрации, интерес растёт.`);
  const totalAct = active.reduce((n, i) => n + catAtt(i), 0);
  if (totalAct >= 6 && active.length === 1) insights.push(`Вся активность в одном направлении («${CATS[active[0]].name}»): это глубина. Стоит попробовать смежное, чтобы расширить опыт.`);
  if (active.length >= 4) insights.push("Широкий круг интересов: пробует себя в разных направлениях.");
  if (maxStreak >= 4) insights.push(`Серия ${maxStreak} занятий подряд в одном кружке: умеет держать ритм.`);

  // Signals for the homeroom teacher and the psychologist.
  const flags = [];
  const inDays = (a, b) => times.filter(t => t >= now - a * DAY && t < now - b * DAY).length;
  const last14 = inDays(14, 0), prev28 = inDays(42, 14);
  if (prev28 >= 4 && last14 <= prev28 / 2 / 3) flags.push({ level: "warn", text: `Резкое снижение активности: ${last14} за последние 2 недели против ${prev28} за 4 недели до этого.` });
  const recentObs = obsList.filter(x => x.t >= now - 30 * DAY);
  const concern = recentObs.flatMap(x => x.tags.filter(k => CONCERN.has(k)));
  const cnt = k => concern.filter(x => x === k).length;
  if (cnt("tired") >= 2) flags.push({ level: "warn", text: `Учителя ${cnt("tired")} раза за месяц отмечали признаки усталости или грусти.` });
  if (cnt("quiet") >= 2) flags.push({ level: "info", text: `Учителя ${cnt("quiet")} раза за месяц отмечали, что держится в стороне от группы.` });
  if (cnt("distract") >= 3) flags.push({ level: "info", text: `Часто отвлекается на занятиях (${cnt("distract")} отметки за месяц).` });
  if (inDays(14, 0) >= 12) flags.push({ level: "info", text: "Очень плотный график: 12+ активностей за 2 недели. Проверьте, нет ли перегрузки." });
  if (!times.length && u.createdAt && now - u.createdAt > 30 * DAY) flags.push({ level: "info", text: "Больше месяца в приложении и ни одного занятия или миссии: стоит узнать, что мешает." });

  const a = top ? ARCH[top] : null;
  const recs = {
    parent: a ? [...a.parent, ...growth.map(g => g.tip)] : ["Предложите выбрать 1–2 кружка по интересам: профиль начнёт складываться после первых занятий."],
    teacher: a ? [...a.teacher, ...growth.map(g => g.tip)] : ["Пригласите на кружок по интересам, которые он отметил: данных пока мало."],
    psych: a ? [...a.psych] : [],
    career: a ? { fields: [...a.career.slice(0, 4), ...(second ? ARCH[second].career.slice(0, 2) : [])],
      note: "Ориентиры для выбора кружков, профильного класса и будущей профессии. Не приговор: профиль меняется вместе с ребёнком." } : null,
  };
  if (u.createdAt && now - u.createdAt < 14 * DAY && confidence === "low") recs.psych.push("Новый пользователь: профиль ещё складывается.");

  return {
    student: { id: String(u.id), name: u.name, grade: u.grade },
    confidence, events,
    archetype: a ? { key: top, e: a.e, name: a.name, tagline: a.tagline, desc: a.desc, secondary: second ? { key: second, e: ARCH[second].e, name: ARCH[second].name } : null } : null,
    riasec: Object.fromEntries(order.map(([k, v]) => [k, Math.round(v * 10) / 10])),
    focus: focusPct,
    domains: CATS.map((c, i) => ({ cat: i, e: c.e, name: c.name, score: Math.round(w[i] / wMax * 100), declared: declared.has(i), count: catAtt(i) }))
      .filter(d => d.declared || d.count).sort((x, y) => y.score - x.score),
    traits, strengths, growth, insights, recs, flags,
    obs: obsList.slice(-10).reverse().map(x => ({ ...x, tags: x.tags.map(k => { const o = OBS.find(z => z[0] === k); return o ? { k, e: o[1], n: o[2], concern: CONCERN.has(k) } : null; }).filter(Boolean) })),
    stats: { visits: visits.length, missionsDone: done.length, missionsJoined: missions.length, maxStreak, weeks, punctual: handFree.length ? Math.round(punctual / handFree.length * 100) : null,
      last7: inDays(7, 0), last14 },
    updatedAt: now,
  };
}

// Cuts a full profile down to what this viewer may see.
function forView(p, view) {
  const out = { ...p, view };
  if (view === "student" || view === "parent") {
    out.obs = out.obs.map(o => ({ ...o, tags: o.tags.filter(t => !t.concern) })).filter(o => o.tags.length);
    delete out.flags; out.recs = { ...p.recs }; delete out.recs.psych; delete out.recs.teacher;
  }
  if (view === "student") { delete out.recs.parent; out.growth = out.growth.map(g => ({ ...g, text: g.tip })); }
  if (view === "teacher") { out.recs = { ...p.recs }; delete out.recs.parent; }
  return out;
}

async function profiles(ids) {
  const sig = await loadSignals(ids);
  return Object.fromEntries(Object.entries(sig).filter(([, s]) => s.user && s.user.role === "student").map(([id, s]) => [id, compute(s)]));
}
const profileOf = async id => (await profiles([id]))[String(id)] || null;

// A teacher notes what they saw at their session. Only students who checked in can be noted.
async function observe(teacher, s, studentId, tagList) {
  const sid = String(studentId);
  const att = await kv("HGET", `att:${s.id}`, sid);
  if (!att) return { error: "not_attended" };
  const tags = [...new Set((Array.isArray(tagList) ? tagList : []).map(String).filter(k => OBS_KEYS.includes(k)))].slice(0, 5);
  if (!tags.length) await kv("HDEL", `sobs:${s.id}`, sid);
  else await kv("HSET", `sobs:${s.id}`, sid, JSON.stringify({ t: Date.now(), by: String(teacher.id), byName: teacher.name, tags }));
  return { ok: true, tags };
}
const sessionObs = async sid => Object.fromEntries(Object.entries(hash(await kv("HGETALL", `sobs:${sid}`))).map(([k, v]) => [k, JSON.parse(v).tags]));

// Stores the full profiles in the database: the latest one, and one history entry per week
// (archetype, confidence, traits, flags), so later they can be given to parents or exported.
const weekId = (t = Date.now()) => { const d = new Date(t + 5 * 3600e3); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10); };
async function saveSnapshots(P) {
  const list = Object.values(P);
  if (!list.length) return 0;
  const wk = weekId();
  const heads = await kvPipe(list.map(p => ["LRANGE", `profh:${p.student.id}`, 0, 0]));
  const cmds = [];
  list.forEach((p, i) => {
    const id = p.student.id;
    cmds.push(["SET", `prof:${id}`, JSON.stringify(p)]);
    const h = JSON.stringify({ week: wk, t: p.updatedAt, arch: p.archetype && p.archetype.key, second: p.archetype && p.archetype.secondary && p.archetype.secondary.key,
      confidence: p.confidence, events: p.events, traits: Object.fromEntries(p.traits.map(t => [t.key, t.score])), focus: p.focus, flags: p.flags.map(f => f.text) });
    const last = heads[i] && heads[i][0] && JSON.parse(heads[i][0]);
    if (last && last.week === wk) cmds.push(["LSET", `profh:${id}`, 0, h]);
    else cmds.push(["LPUSH", `profh:${id}`, h], ["LTRIM", `profh:${id}`, 0, 51]);
  });
  await kvPipe(cmds);
  return list.length;
}
async function allProfiles() {
  const students = (await allUsers()).filter(u => u.role === "student");
  const P = await profiles(students.map(u => u.id));
  await saveSnapshots(P);
  const hist = Object.keys(P).length ? await kvPipe(Object.keys(P).map(id => ["LRANGE", `profh:${id}`, 0, 11])) : [];
  Object.keys(P).forEach((id, i) => { P[id].history = (hist[i] || []).map(x => JSON.parse(x)); });
  return P;
}

// --- weekly digest: parents get their child's profile, homeroom teachers their class, psychologists the flags ---
const plural = (n, one, few, many) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many}`;
const short = p => {
  const a = p.archetype;
  const lines = [`🧭 ${p.student.name} (${p.student.grade})`];
  if (a) lines.push(`${a.e} ${a.name}${a.secondary ? " с чертами «" + a.secondary.name + "»" : ""}: ${a.tagline.toLowerCase()}`);
  lines.push(`За неделю: ${plural(p.stats.last7, "активность", "активности", "активностей")} · всего занятий ${p.stats.visits}, миссий ${p.stats.missionsDone}`);
  return lines;
};
function parentText(p) {
  const lines = short(p);
  if (p.strengths.length) lines.push(`\n💪 Сильные стороны: ${p.strengths.slice(0, 3).map(s => s.name).join(", ")}`);
  if (p.growth.length) lines.push(`🌱 Зона роста: ${p.growth[0].name.toLowerCase()}`);
  if (p.recs.parent && p.recs.parent[0]) lines.push(`\n💡 Совет недели: ${p.recs.parent[(weekNo() % p.recs.parent.length)]}`);
  if (p.confidence === "low") lines.push("\nДанных пока мало: профиль уточнится после следующих занятий.");
  return lines.join("\n");
}
const weekNo = () => Math.floor(Date.now() / (7 * DAY));

async function digest(appUrl) {
  const users = await allUsers();
  const students = users.filter(u => u.role === "student");
  const P = await profiles(students.map(u => u.id));
  await saveSnapshots(P);
  const btn = (text, sid) => ({ reply_markup: { inline_keyboard: [[{ text, web_app: { url: `${appUrl}${sid ? "?p=" + sid : ""}` } }]] } });
  let sent = 0;
  const send = async (chat, text, extra = {}) => { const r = await tg("sendMessage", { chat_id: chat, text, ...extra }).catch(() => null); if (r && r.ok) sent++; };
  // Parents: one message per child, only when something happened or there is little data yet.
  for (const par of users.filter(u => (u.kids || []).length)) {
    for (const kid of par.kids) {
      const p = P[String(kid)];
      if (!p || (!p.stats.last7 && p.confidence !== "low")) continue;
      await send(par.id, parentText(forView(p, "parent")), btn("🧭 Открыть профиль", kid));
    }
  }
  // Homeroom teachers: the class in one message.
  for (const t of users.filter(u => u.role === "teacher" && u.status === "active" && u.homeroom)) {
    const cls = students.filter(s => s.grade === t.homeroom).map(s => P[String(s.id)]).filter(Boolean);
    if (!cls.length) continue;
    const activeN = cls.filter(p => p.stats.last7).length;
    const flagged = cls.filter(p => p.flags.length);
    const arch = {}; cls.forEach(p => { if (p.archetype) arch[p.archetype.e + " " + p.archetype.name] = (arch[p.archetype.e + " " + p.archetype.name] || 0) + 1; });
    const text = [`🧭 Класс ${t.homeroom} за неделю`, `Были активны: ${activeN} из ${cls.length}`,
      Object.keys(arch).length ? `Архетипы класса: ${Object.entries(arch).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ")}` : "",
      flagged.length ? `\n⚠️ Обратите внимание:\n${flagged.slice(0, 10).map(p => `• ${p.student.name}: ${p.flags[0].text}`).join("\n")}` : "\nТревожных сигналов нет ✓"].filter(Boolean).join("\n");
    await send(t.id, text, btn("🧭 Профили класса"));
  }
  // Psychologists: every flagged student of the school.
  const flaggedAll = Object.values(P).filter(p => p.flags.length).sort((a, b) => b.flags.filter(f => f.level === "warn").length - a.flags.filter(f => f.level === "warn").length);
  const psychText = flaggedAll.length
    ? `🧠 Сигналы недели: ${flaggedAll.length}\n\n${flaggedAll.slice(0, 25).map(p => `${p.flags.some(f => f.level === "warn") ? "🔴" : "🟡"} ${p.student.name} (${p.student.grade}): ${p.flags.map(f => f.text).join(" ")}`).join("\n\n")}`
    : "🧠 Сигналов на этой неделе нет ✓";
  for (const ps of users.filter(u => u.role === "teacher" && u.status === "active" && u.psych)) await send(ps.id, psychText.slice(0, 4000), btn("🧭 Профили учеников"));
  return { sent, students: students.length, flagged: flaggedAll.length };
}

module.exports = { CATS, OBS, CONCERN, TRAITS, ARCH, compute, forView, profiles, profileOf, loadSignals, access, visibleStudents,
  observe, sessionObs, saveSnapshots, allProfiles, inviteCode, readInvite, inviteStudentId, digest, parentText };

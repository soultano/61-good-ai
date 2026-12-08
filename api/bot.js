// Telegram webhook: /start opens the Mini App; admins approve/reject teachers via inline buttons.
const { webhookSecret, readBody, tg, kv, kvPipe, isAdmin, decideTeacher, send, getUser, cleanSrc, teacherLink, stats, allUsers } = require("./_lib");
const A = require("./_attend");

const top = (o, n = 8) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `  ${k}: ${v}`).join("\n") || "  —";

// /stats for admins: how many people, from where, how fast.
async function statsText() {
  const [s, d] = await Promise.all([stats(), allUsers().then(A.dashboard)]);
  const issued = Object.entries(d.pointsWeek).filter(([k]) => k !== "revoke").reduce((n, [, v]) => n + v, 0);
  const tops = d.teachers.filter(t => t.checkins).slice(0, 3).map(t => `  ${t.name}: ${t.checkins} отметок, ${t.sessions} занятий`).join("\n") || "  —";
  const days = Object.entries(s.byDay).sort().slice(-7).map(([d, n]) => `  ${d.slice(5)}: ${n}`).join("\n") || "  —";
  return `📊 61 GOOD AI\n\n` +
    `Зарегистрировано: ${s.total} (цель 100)\n` +
    `Открыли бота: ${s.botStarts}\n` +
    `Ученики: ${s.students}\nУчителя: ${s.teachers.active} одобрено, ${s.teachers.pending} ждут\n` +
    `За 7 дней: +${s.last7days}\n\n` +
    `Кружков: ${d.totals.clubs}, миссий: ${d.totals.missions}\n` +
    `Занятий за 7 дней: ${d.totals.sessions7} (идёт сейчас: ${d.totals.openNow})\n` +
    `Отметок за 7 дней: ${d.totals.checkins7}, разных учеников: ${d.totals.unique7}\n` +
    `GOOD выдано на этой неделе: ${issued}\n\nЛучшие учителя по посещаемости:\n${tops}\n\n` +
    `По дням:\n${days}\n\nОткуда пришли:\n${top(s.bySource)}\n\nКлассы:\n${top(s.byGrade)}`;
}

// Reply to a scanned QR code.
async function checkInText(userId, text, appUrl) {
  const open = { reply_markup: { inline_keyboard: [[{ text: "🚀 Открыть 61 GOOD AI", web_app: { url: appUrl } }]] } };
  const me = await getUser(userId);
  if (!me) return { text: "Сначала зарегистрируйтесь в 61 GOOD AI, потом отсканируйте QR ещё раз.", ...open };
  if (me.role !== "student" || me.status !== "active") return { text: "Отмечаться на кружках могут только ученики." };
  const c = A.readCode(text);
  if (c.error === "expired") return { text: "⏱ QR-код устарел. Отсканируйте код с экрана учителя ещё раз." };
  if (c.error) return { text: "Не удалось прочитать QR-код. Попробуйте ещё раз." };
  const s = await A.getSess(c.sid);
  if (!A.isOpen(s)) return { text: "Это занятие уже закончилось." };
  const r = await A.checkIn(me, s, "qr");
  if (r.error === "already") return { text: `Вы уже отмечены на «${s.title}» ✓` };
  if (r.error) return { text: "Не получилось отметиться." };
  const cab = await A.studentCabinet(me);
  const lines = [`✅ Отмечено: «${s.title}»`];
  if (r.capped) lines.push("Сегодня баллы за посещение уже начислены 3 раза, эта отметка без баллов.");
  else lines.push(`⚡ +${r.pts} GOOD`);
  if (r.streakBonus) lines.push(`🔥 Серия ${r.streak} занятий подряд: +${r.streakBonus} GOOD`);
  else if (r.streak > 1) lines.push(`🔥 Серия: ${r.streak} подряд`);
  if (cab.level.visits === cab.level.from && cab.level.n > 1) lines.push(`\n🎉 Новый уровень ${cab.level.n}: ${cab.level.name}!`);
  lines.push(`\nВсего: ${cab.points} GOOD · уровень ${cab.level.n} (${cab.level.name}) · посещений: ${cab.visits}`);
  if (cab.level.next) lines.push(`До уровня ${cab.level.n + 1}: ещё ${cab.level.next - cab.visits}`);
  return { text: lines.join("\n"), ...open };
}

module.exports = async (req, res) => {
  if (req.headers["x-telegram-bot-api-secret-token"] !== webhookSecret()) return send(res, 401, { ok: false });
  const up = readBody(req);
  const appUrl = `https://${req.headers.host}/tg`;
  try {
    const text = (up.message && up.message.text || "").trim(), chat = up.message && up.message.chat.id;
    if (up.message && /^\/stats\b/.test(text)) {
      await tg("sendMessage", { chat_id: chat, text: isAdmin(up.message.from.id) ? await statsText() : "Только для администратора." });
    }
    if (up.message && /^\/link\b/.test(text)) {
      const me = await getUser(up.message.from.id);
      if (me && me.role === "teacher" && me.status === "active") {
        const n = (await allUsers()).filter(u => String(u.refTeacher) === String(me.id)).length;
        await tg("sendMessage", { chat_id: chat, text: `🔗 Ваша личная ссылка для учеников:\n${teacherLink(me.id)}\n\nПо вашим ссылкам и миссиям пришло: ${n}\nОтправьте ссылку в чат класса или покажите QR на уроке.` });
      } else {
        await tg("sendMessage", { chat_id: chat, text: "Личная ссылка доступна одобренным учителям." });
      }
    }
    if (up.message && /^\/admin\b/.test(text)) {
      await tg("sendMessage", isAdmin(up.message.from.id)
        ? { chat_id: chat, text: "🛡️ Админ-панель 61 GOOD AI: учителя, кружки, посещаемость и баллы.", reply_markup: { inline_keyboard: [[{ text: "📊 Открыть админку", web_app: { url: `https://${req.headers.host}/admin` } }]] } }
        : { chat_id: chat, text: "Только для администратора." });
    }
    // QR check-in: the phone camera opens t.me/goodaiuz_bot?start=q_<session>_<step>_<sig>.
    if (up.message && /^\/start q_/.test(text)) {
      await tg("sendMessage", { chat_id: chat, ...(await checkInText(up.message.from.id, text, appUrl)) });
    } else if (up.message && /^\/start/.test(text)) {
      // First touch wins: remember where this person first came from, until they register.
      const src = cleanSrc(text.slice(6).trim());
      await kvPipe([["SADD", "starts", chat], ...(src ? [["SET", `src:${chat}`, src, "NX"]] : [])]);
      // Invite links look like t.me/goodaiuz_bot?start=m_<id>: open the Mini App straight on that mission.
      const id = ((up.message.text || "").match(/^\/start m_([0-9a-f]{12})$/) || [])[1];
      const raw = id && await kv("GET", `mission:${id}`);
      const m = raw && JSON.parse(raw);
      const reply_markup = { inline_keyboard: [[{ text: m ? "👉 Открыть и записаться" : "🚀 Открыть 61 GOOD AI", web_app: { url: m ? `${appUrl}?m=${m.id}` : appUrl } }]] };
      if (m) {
        await tg("sendMessage", { chat_id: chat, reply_markup,
          text: `📌 ${m.title}\n📅 ${m.date || m.when || ""}${m.time ? " " + m.time : ""} · ${m.where}\n\nОткройте, чтобы записаться · Yozilish uchun oching` });
      } else {
        // Welcome card with the G-Iskra logo; falls back to plain text if the image can't be sent.
        const caption = "Привет! Это 61 GOOD AI — кружки, события и GOOD-миссии школы №61.\nДобро — твоё. Подсказка — от AI. ⚡\n\nSalom! 61 GOOD AI — 61-maktabning to‘garaklari, tadbirlari va GOOD-missiyalari.\nYaxshilik — sendan. Yo‘l — AI’dan.";
        const r = await tg("sendPhoto", { chat_id: chat, photo: `https://${req.headers.host}/brand/welcome.jpg`, caption, reply_markup });
        if (!r || !r.ok) await tg("sendMessage", { chat_id: chat, text: caption, reply_markup });
      }
    }
    const cq = up.callback_query;
    if (cq && /^(ap|rj):\d+$/.test(cq.data || "")) {
      if (!isAdmin(cq.from.id)) {
        await tg("answerCallbackQuery", { callback_query_id: cq.id, text: "Только для администратора", show_alert: true });
      } else {
        const [act, id] = cq.data.split(":");
        const u = await decideTeacher(id, act === "ap", cq.from.id);
        const status = !u ? "не найден" : u.status === "active" ? "✅ одобрен" : u.status === "rejected" ? "❌ отклонён" : u.status;
        await tg("answerCallbackQuery", { callback_query_id: cq.id, text: `Учитель ${status}` });
        await tg("editMessageText", { chat_id: cq.message.chat.id, message_id: cq.message.message_id,
          text: `${cq.message.text}\n\nРешение: ${status} (${cq.from.first_name})` });
      }
    }
  } catch (e) { console.error(e); }
  send(res, 200, { ok: true });
};

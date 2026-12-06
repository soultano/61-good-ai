// GET /api/setup — points the bot's webhook and menu button at this deployment. Safe to re-run.
// GET /api/setup?avatar=1 — also sets the bot's profile photo to the logo.
const { BOT_TOKEN, tg, webhookSecret, send, storage, ADMIN_IDS } = require("./_lib");

module.exports = async (req, res) => {
  if (!BOT_TOKEN) return send(res, 500, { error: "BOT_TOKEN is not set" });
  const base = `https://${req.headers.host}`;
  const webhook = await tg("setWebhook", { url: `${base}/api/bot`, secret_token: webhookSecret(), allowed_updates: ["message", "callback_query"] });
  const menu = await tg("setChatMenuButton", { menu_button: { type: "web_app", text: "61 GOOD AI", web_app: { url: `${base}/tg` } } });
  const commands = await tg("setMyCommands", { commands: [
    { command: "start", description: "Открыть 61 GOOD AI" },
    { command: "link", description: "Личная ссылка учителя для учеников" },
    { command: "stats", description: "Статистика (для администратора)" },
    { command: "admin", description: "Админ-панель (для администратора)" }] });
  const me = await tg("getMe", {});
  // /api/setup?avatar=1 also sets the bot's profile photo to the G-Iskra logo (brand/bot-avatar.jpg).
  let avatar;
  if (/[?&]avatar=1\b/.test(req.url || "")) {
    try {
      const img = await fetch(`${base}/brand/bot-avatar.jpg`);
      if (!img.ok) throw new Error(`logo ${img.status}`);
      const fd = new FormData();
      fd.append("photo", JSON.stringify({ type: "static", photo: "attach://logo" }));
      fd.append("logo", new Blob([await img.arrayBuffer()], { type: "image/jpeg" }), "logo.jpg");
      avatar = await (await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/setMyProfilePhoto`, { method: "POST", body: fd })).json();
    } catch (e) { avatar = { ok: false, error: String(e.message || e) }; }
  }
  send(res, 200, { bot: me.result && me.result.username, webhook, menu, commands, storage, admins: ADMIN_IDS.length, ...(avatar ? { avatar } : {}) });
};

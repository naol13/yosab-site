// Receives new posts from the Telegram channel (bot webhook) and saves them
// into content/articles.json in GitHub. New posts are drafts unless AUTO_PUBLISH=true.
const GH = "https://api.github.com";
const R = () => process.env.GITHUB_REPO, B = () => process.env.GITHUB_BRANCH || "main";
const SPIR = /እግዚአብሔር|አምላክ|መንፈስ ቅዱስ|ጸሎት|✝|ቤተክርስቲያን|ክርስቶስ|አባታችን|በስመ አብ/;
const ok = (b) => ({ statusCode: 200, body: b || "ok" });

function gh(path, opt = {}) {
  return fetch(GH + path, { ...opt, headers: { Authorization: "Bearer " + process.env.GITHUB_TOKEN, Accept: "application/vnd.github+json", "User-Agent": "yosab-bot", "Content-Type": "application/json" } });
}

function toArticle(text) {
  const lines = text.split("\n").filter((l) => l.trim());
  const first = lines[0];
  let title = first.replace(/\s*✍.*$/, "").replace(/\s*\([^)]*\)\s*$/, "").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}?!።፧]+$/gu, "").trim();
  let body = text;
  if (title.length <= 80 && lines.length > 1) {
    const rest = text.slice(text.indexOf(first) + first.length).trim();
    if (rest.length >= 150) body = rest;
  } else if (title.length > 80) title = title.split(/\s+/).slice(0, 8).join(" ") + "…";
  const tag = (text.match(/#(podcast|counseling|spiritual|stories)\b/i) || [])[1];
  const cat = tag ? tag.toLowerCase() : SPIR.test(text) ? "spiritual" : process.env.DEFAULT_CATEGORY || "counseling";
  return { title, body, cat };
}

async function savePhoto(m) {
  const T = process.env.TELEGRAM_BOT_TOKEN, f = m.photo[m.photo.length - 1];
  const info = await (await fetch(`https://api.telegram.org/bot${T}/getFile?file_id=${f.file_id}`)).json();
  if (!info.ok) return "";
  const buf = Buffer.from(await (await fetch(`https://api.telegram.org/file/bot${T}/${info.result.file_path}`)).arrayBuffer());
  const path = `images/tg-${m.message_id}.jpg`;
  const ex = await gh(`/repos/${R()}/contents/${path}?ref=${B()}`);
  const sha = ex.ok ? (await ex.json()).sha : undefined;
  const put = await gh(`/repos/${R()}/contents/${path}`, { method: "PUT", body: JSON.stringify({ message: "Image for Telegram post " + m.message_id, content: buf.toString("base64"), branch: B(), sha }) });
  return put.ok ? "/" + path : "";
}

exports.handler = async (event) => {
  try {
    if (event.httpMethod !== "POST") return ok();
    if (event.headers["x-telegram-bot-api-secret-token"] !== process.env.WEBHOOK_SECRET) return { statusCode: 401, body: "no" };
    const u = JSON.parse(event.body || "{}");
    const m = u.channel_post || u.edited_channel_post;
    if (!m) return ok("ignored");
    if (process.env.CHANNEL_ID && String(m.chat.id) !== String(process.env.CHANNEL_ID)) return ok("other channel");
    if (m.message_id < Number(process.env.MIN_MESSAGE_ID || 264)) return ok("old post");
    const text = (m.text || m.caption || "").replace(/\u00a0/g, " ").replace(/\u200b/g, "").replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (text.length < Number(process.env.MIN_LENGTH || 300)) return ok("too short");
    const a = toArticle(text);
    const img = m.photo && m.photo.length ? await savePhoto(m) : "";
    for (let k = 0; k < 3; k++) {
      const r = await gh(`/repos/${R()}/contents/content/articles.json?ref=${B()}`);
      if (!r.ok) throw new Error("read " + r.status);
      const f = await r.json();
      const data = JSON.parse(Buffer.from(f.content, "base64").toString("utf8"));
      data.articles = data.articles || [];
      const i = data.articles.findIndex((x) => String(x.tg_id) === String(m.message_id));
      if (i >= 0) { data.articles[i].title_am = a.title; data.articles[i].body_am = a.body; if (img) data.articles[i].image = img; }
      else data.articles.unshift({ cat: a.cat, title_am: a.title, summary_am: "", body_am: a.body, title_en: "", summary_en: "", body_en: "", hidden: process.env.AUTO_PUBLISH !== "true", image: img, tg_id: String(m.message_id) });
      const w = await gh(`/repos/${R()}/contents/content/articles.json`, { method: "PUT", body: JSON.stringify({ message: "Telegram post " + m.message_id, content: Buffer.from(JSON.stringify(data, null, 2), "utf8").toString("base64"), sha: f.sha, branch: B() }) });
      if (w.ok) return ok("saved");
      if (w.status !== 409 && w.status !== 422) throw new Error("write " + w.status);
    }
    throw new Error("conflict");
  } catch (e) {
    console.error(e);
    return { statusCode: 500, body: "error" };
  }
};

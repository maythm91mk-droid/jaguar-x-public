// Jaguar X «قسم الطلبات» — Cloudflare Worker behind jaguarxiq.com/requests
//   GET  /state                      -> {open, left, limit, opensAt, items:[{id,type,name,season,eps,votes,status}]}
//   POST /request {user,type,name,season,eps}  -> {ok,id} | {error}
//   POST /vote    {user,id}          -> {ok,votes} | {error}
//   GET  /admin?key=ADMIN_KEY        -> owner page (list + «انضاف» / «مو متوفر»)
//   POST /admin?key=ADMIN_KEY {id,status}
// Usernames are never returned publicly. New requests are pushed to the owner on Telegram.
const LIMIT = 15;
const FIRST_OPEN = Date.parse("2026-12-19T06:00:00Z");   // السبت 19/12 9:00 بغداد
const WEEK = 7 * 864e5;
const OWNER_CHAT = "8982911384";
const TYPES = ["فلم", "مسلسل", "حلقات ناقصة"];

const weekStart = (t = Date.now()) => t < FIRST_OPEN ? null : FIRST_OPEN + Math.floor((t - FIRST_OPEN) / WEEK) * WEEK;
const nextOpen = (t = Date.now()) => t < FIRST_OPEN ? FIRST_OPEN : weekStart(t) + WEEK;
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const normUser = u => clean(u, 40).toLowerCase();
const okUser = u => /^[a-z0-9_.@\-]{3,40}$/.test(u);
const fold = s => clean(s, 120).toLowerCase()
  .replace(/[أإآا]/g, "ا").replace(/[ىي]/g, "ي").replace(/ة/g, "ه").replace(/[گك]/g, "ك")
  .replace(/[^\p{L}\p{N}]+/gu, "");

async function load(env) { return JSON.parse((await env.REQ.get("db")) || '{"seq":0,"items":[]}'); }
async function save(env, db) { await env.REQ.put("db", JSON.stringify(db)); }

function pub(it) {
  return { id: it.id, type: it.type, name: it.name, season: it.season || "", eps: it.eps || "",
           votes: 1 + (it.voters?.length || 0), status: it.status, key: fold(it.name) };
}
function state(db) {
  const ws = weekStart(), mine = ws ? db.items.filter(i => i.ts >= ws) : [];
  const left = ws ? Math.max(0, LIMIT - mine.length) : 0;
  const items = db.items.filter(i => i.status !== "no").slice(-400).map(pub).reverse();
  return { open: !!ws && left > 0, left, limit: LIMIT, opensAt: nextOpen(), started: !!ws, items };
}

async function tg(env, text) {
  if (!env.TG_TOKEN) return;
  await fetch(`https://api.telegram.org/bot${env.TG_TOKEN}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: OWNER_CHAT, text, disable_web_page_preview: true }),
  }).catch(() => {});
}
const label = it => `${it.name}${it.season ? " • " + (it.type === "حلقات ناقصة" ? "الموسم " + it.season : it.season) : ""}${it.eps ? " • الحلقات " + it.eps : ""}`;

const J = (o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", ...h } });

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const origin = req.headers.get("origin") || "";
    const allow = /^https:\/\/(www\.)?jaguarxiq\.com$/.test(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin) ? origin : "https://jaguarxiq.com";
    const cors = { "access-control-allow-origin": allow, "access-control-allow-methods": "GET,POST", "access-control-allow-headers": "content-type", "vary": "origin" };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    const p = url.pathname;

    if (p === "/admin") {
      if (!env.ADMIN_KEY || url.searchParams.get("key") !== env.ADMIN_KEY) return new Response("no", { status: 403 });
      const db = await load(env);
      if (req.method === "POST") {
        const b = await req.json().catch(() => ({}));
        const it = db.items.find(i => i.id === Number(b.id));
        if (!it || !["new", "added", "no"].includes(b.status)) return J({ error: "bad" }, 400);
        it.status = b.status; await save(env, db); return J({ ok: true });
      }
      return new Response(adminPage(db), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    }

    if (p === "/state" && req.method === "GET") return J(state(await load(env)), 200, { ...cors, "cache-control": "no-store" });

    if (req.method !== "POST") return J({ error: "notfound" }, 404, cors);
    const b = await req.json().catch(() => ({}));
    const user = normUser(b.user);
    if (!okUser(user)) return J({ error: "user" }, 400, cors);
    const db = await load(env);

    if (p === "/vote") {
      const it = db.items.find(i => i.id === Number(b.id));
      if (!it || it.status !== "new") return J({ error: "gone" }, 400, cors);
      it.voters = it.voters || [];
      if (it.user === user || it.voters.includes(user)) return J({ error: "voted", votes: 1 + it.voters.length }, 409, cors);
      it.voters.push(user); await save(env, db);
      return J({ ok: true, votes: 1 + it.voters.length, item: pub(it) }, 200, cors);
    }

    if (p === "/request") {
      const ws = weekStart();
      if (!ws) return J({ error: "notyet", opensAt: nextOpen() }, 409, cors);
      const mine = db.items.filter(i => i.ts >= ws);
      if (mine.length >= LIMIT) return J({ error: "full", opensAt: nextOpen() }, 409, cors);
      if (mine.some(i => i.user === user)) return J({ error: "already", opensAt: nextOpen() }, 409, cors);
      const type = TYPES.includes(b.type) ? b.type : null;
      const name = clean(b.name, 120);
      if (!type || name.length < 2) return J({ error: "fields" }, 400, cors);
      const it = { id: ++db.seq, ts: Date.now(), user, type, name, season: clean(b.season, 30), eps: clean(b.eps, 30), status: "new", voters: [] };
      db.items.push(it); await save(env, db);
      const left = LIMIT - mine.length - 1;
      ctx.waitUntil(tg(env, `📥 طلب جديد #${it.id}\n${type}: ${label(it)}\nاليوزر: ${user}\nباقي ${left} من ${LIMIT} هالأسبوع`));
      return J({ ok: true, id: it.id, item: pub(it), left }, 200, cors);
    }
    return J({ error: "notfound" }, 404, cors);
  },
};

function adminPage(db) {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const rows = [...db.items].reverse().map(it => {
    const v = 1 + (it.voters?.length || 0);
    const st = { new: "نشتغل عليه", added: "انضاف", no: "مو متوفر" }[it.status];
    return `<tr data-id="${it.id}"><td>#${it.id}</td><td>${new Date(it.ts + 3 * 36e5).toISOString().slice(5, 16).replace("T", " ")}</td><td>${esc(it.type)}</td><td><b>${esc(label(it))}</b></td><td>${esc(it.user)}</td><td>${v}</td><td class="s">${st}</td>
<td><button onclick="set(${it.id},'added')">انضاف</button><button onclick="set(${it.id},'no')">مو متوفر</button><button onclick="set(${it.id},'new')">رجّع</button></td></tr>`;
  }).join("");
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>طلبات Jaguar X</title>
<style>body{font-family:system-ui,sans-serif;background:#0B0C10;color:#ECEFF1;margin:0;padding:16px}h1{font-size:20px}table{width:100%;border-collapse:collapse;font-size:14px}td,th{padding:8px;border-bottom:1px solid #22252c;text-align:right;vertical-align:top}th{color:#9aa0aa;font-weight:600}button{background:#15171c;color:#ECEFF1;border:1px solid #2a2e36;border-radius:8px;padding:5px 8px;margin:2px;font:inherit;font-size:12px}.s{color:#FFC500}.wrap{overflow-x:auto}</style></head>
<body><h1>طلبات Jaguar X (${db.items.length})</h1><div class="wrap"><table><tr><th>#</th><th>الوقت</th><th>النوع</th><th>الطلب</th><th>اليوزر</th><th>طلبوه</th><th>الحالة</th><th></th></tr>${rows}</table></div>
<script>async function set(id,status){const r=await fetch(location.href,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id,status})});if(r.ok)document.querySelector('tr[data-id="'+id+'"] .s').textContent={new:'نشتغل عليه',added:'انضاف',no:'مو متوفر'}[status];}</script></body></html>`;
}

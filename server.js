import { fileURLToPath } from "node:url";
import express from "express";
import crypto from "node:crypto";
import { createClient } from "@libsql/client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const PORT = process.env.PORT || 3000;
const KEY = process.env.ADMIN_KEY;
if (!KEY || KEY.length < 12) throw new Error("Set ADMIN_KEY (12+ characters)");
const BASE = process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;
const db = createClient({ url: process.env.DATABASE_URL || "file:data.db", authToken: process.env.DATABASE_AUTH_TOKEN });
await db.execute("CREATE TABLE IF NOT EXISTS reviews (id TEXT PRIMARY KEY, data TEXT)");
await db.execute("CREATE TABLE IF NOT EXISTS people (token TEXT PRIMARY KEY, review TEXT, name TEXT, answer TEXT)");

const id = () => crypto.randomBytes(9).toString("base64url");
const run = (sql, args = []) => db.execute({ sql, args });
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const money = (n, c) => new Intl.NumberFormat("en-IN", { style: "currency", currency: c, maximumFractionDigits: 0 }).format(n);
const adminUrl = rid => `${BASE}/admin/${KEY}/${rid}`;

async function load(rid) {
  const r = (await run("SELECT data FROM reviews WHERE id=?", [rid])).rows[0];
  if (!r) return null;
  const people = (await run("SELECT * FROM people WHERE review=? ORDER BY rowid", [rid])).rows;
  return { id: rid, ...JSON.parse(r.data), people };
}
const save = ({ id: rid, people, ...d }) => run("INSERT INTO reviews VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data", [rid, JSON.stringify(d)]);
async function setPeople(rid, names) {
  const want = [...new Map(names.map(n => n.trim()).filter(Boolean).map(n => [n.toLowerCase(), n])).values()];
  const have = (await run("SELECT * FROM people WHERE review=?", [rid])).rows;
  for (const p of have) if (!want.some(n => n.toLowerCase() === p.name.toLowerCase())) await run("DELETE FROM people WHERE token=?", [p.token]);
  for (const n of want) if (!have.some(p => p.name.toLowerCase() === n.toLowerCase())) await run("INSERT INTO people VALUES (?,?,?,NULL)", [id(), rid, n]);
}
export function summary(r) {
  const count = a => r.people.filter(p => p.answer === a).length;
  const no = count("no"), yes = count("yes"), sometimes = count("sometimes");
  const unassigned = Math.max(0, r.seats - r.people.length);
  const waiting = r.people.length - no - yes - sometimes;
  return { yes, sometimes, no, waiting, unassigned, possibleYearlySaving: Math.max(0, r.seats - yes - sometimes - waiting) * r.price };
}

const css = `:root{--bg:#eef1f8;--card:#fff;--ink:#17193b;--mute:#565a7a;--line:#c9cde0;--used:#3b3fb6;--free:#ffb000}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#111229;--card:#1b1d3d;--ink:#eef0ff;--mute:#adb1d6;--line:#3a3d68;--used:#8489ff}}
*{box-sizing:border-box}body{margin:auto;max-width:44rem;padding:1.25rem;background:var(--bg);color:var(--ink);font:16px/1.55 'Instrument Sans',system-ui,sans-serif}
h1,h2{font-family:'Bricolage Grotesque',system-ui,sans-serif;line-height:1.15}h1{font-size:2rem}a{color:var(--used)}
.card{background:var(--card);border-radius:14px;padding:1.25rem;margin:1rem 0}
label{display:block;margin:.8rem 0;font-weight:600}input,textarea{display:block;width:100%;font:inherit;font-weight:400;padding:.6rem;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
button{font:600 1rem 'Instrument Sans',system-ui,sans-serif;padding:.7rem 1.1rem;margin:.25rem .25rem .25rem 0;border:2px solid var(--used);border-radius:8px;background:var(--used);color:var(--card);cursor:pointer}
button.alt{background:transparent;color:var(--ink)}button[name=answer]{display:block;width:100%;margin:.5rem 0}:focus-visible{outline:3px solid var(--free);outline-offset:2px}
.seats{display:flex;flex-wrap:wrap;gap:6px;margin:1rem 0}.seats i{width:26px;height:24px;border:2px solid var(--used);border-radius:9px 9px 3px 3px;border-bottom-width:6px}
.yes{background:var(--used)}.sometimes{background:linear-gradient(var(--used) 50%,transparent 50%)}.seats .no,.seats .unassigned{background:var(--free);border-color:var(--free)}.seats .waiting{border-style:dashed}
ul{padding:0;list-style:none}li{padding:.6rem 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}small{color:var(--mute);font-weight:400}.warn{border-left:5px solid var(--free)}`;
const page = (title, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@700&family=Instrument+Sans:wght@400;600&display=swap"><style>${css}</style><body>${body}</body></html>`;
const labels = { yes: "Uses it", sometimes: "Uses it sometimes", no: "Doesn’t need it", waiting: "No reply yet", unassigned: "No one assigned" };
const notice = (res, code, text) => res.status(code).send(page("SeatCheck", `<div class="card"><h1>${esc(text)}</h1></div>`));
const validDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);

export const app = express();
app.use((req, res, next) => { res.set("Referrer-Policy", "no-referrer"); next(); });
app.use(express.urlencoded({ extended: false }), express.json({ limit: "1mb" }));
const guard = (req, res, next) => req.params.key === KEY ? next() : res.status(404).send("Not found");

app.get("/", (req, res) => res.send(page("SeatCheck", "<h1>Know which software seats you use before you pay again</h1><p>Connect SeatCheck to Claude, share an invoice and a list of users, and ask it to start a review.</p>")));

app.get("/admin/:key", guard, async (req, res) => {
  const rows = (await run("SELECT * FROM reviews ORDER BY rowid DESC")).rows;
  res.send(page("Reviews", `<h1>Your reviews</h1><ul class="card">${rows.map(r => `<li><a href="${adminUrl(r.id)}">${esc(JSON.parse(r.data).tool)}</a></li>`).join("") || "<li>No reviews yet. Ask Claude to create one.</li>"}</ul>`));
});

app.get("/admin/:key/:id", guard, async (req, res) => {
  const r = await load(req.params.id);
  if (!r) return res.status(404).send("Not found");
  const s = summary(r);
  const seats = Object.keys(labels).flatMap(k => Array(s[k]).fill(k));
  const field = (name, label, type = "text", extra = "") => `<label>${label}<input name="${name}" type="${type}" value="${esc(r[name])}" ${extra} required></label>`;
  res.send(page(r.tool, `<p><a href="/admin/${KEY}">All reviews</a></p>
${req.query.saved ? `<p class="card" role="status">Changes saved.</p>` : ""}
<div class="card"><small>${esc(r.tool)}, renews ${esc(r.renewal)}</small><h1>${money(s.possibleYearlySaving, r.currency)} a year could be saved</h1>
<div class="seats" role="img" aria-label="${Object.keys(labels).map(k => `${s[k]} ${labels[k]}`).join(", ")}">${seats.map(k => `<i class="${k}" title="${labels[k]}"></i>`).join("")}</div>
<small>${Object.keys(labels).filter(k => s[k]).map(k => `${s[k]}: ${labels[k].toLowerCase()}`).join(", ")}. Orange seats could be cut.</small><p><b>${s.yes + s.sometimes + s.no} of ${r.people.length} people have replied.</b></p></div>
${r.people.length > r.seats ? `<p class="card warn">You listed ${r.people.length} people for ${r.seats} seats. Check the seat count or the list.</p>` : ""}
${r.published ? `<h2>Send each person their link</h2><ul class="card">${r.people.map(p => `<li><b>${esc(p.name)}</b> <small>${labels[p.answer || "waiting"]}</small><br><a href="${BASE}/r/${p.token}">${BASE}/r/${p.token}</a><br><button type="button" class="alt" onclick="navigator.clipboard.writeText(this.dataset.text).then(()=>this.textContent='Copied',()=>this.textContent='Copy failed')" data-text="${esc(`Hi ${p.name}, do you still need ${r.tool}? It takes a few seconds to answer: ${BASE}/r/${p.token}`)}">Copy message</button></li>`).join("")}</ul>` : `<p class="card warn">This is a draft. Check the details, then publish to get each person’s link.</p>`}
<h2>Review details</h2><form method="post" class="card">${field("tool", "Software")}${field("seats", "Seats paid for", "number", 'min="0" max="5000" step="1"')}${field("price", `Price per seat per year (${esc(r.currency)})`, "number", 'min="0" step="any"')}${field("renewal", "Renewal date", "date")}
<label>Message to your team<textarea name="message" rows="3">${esc(r.message)}</textarea></label>
<label>People, one per line <small>Add surnames if two share a name</small><textarea name="names" rows="7">${esc(r.people.map(p => p.name).join("\n"))}</textarea></label>
<button class="alt">Save changes</button>${r.published ? "" : `<button name="publish" value="1">Publish</button>`}</form>`));
});

app.post("/admin/:key/:id", guard, async (req, res) => {
  const r = await load(req.params.id);
  if (!r) return notice(res, 404, "Review not found");
  const b = req.body ?? {};
  const tool = String(b.tool ?? "").trim(), seats = Number(b.seats), price = Number(b.price);
  if (!tool || !b.seats || !b.price || !Number.isInteger(seats) || seats < 0 || seats > 5000 || !(price >= 0 && price <= 1e9) || !validDate(b.renewal))
    return notice(res, 400, "Check the software name, seats, price and date, then go back and save again");
  Object.assign(r, { tool, seats, price, renewal: b.renewal, message: String(b.message ?? ""), published: r.published || !!b.publish });
  await save(r);
  await setPeople(r.id, String(b.names ?? "").split("\n"));
  res.redirect(303, adminUrl(r.id) + "?saved=1");
});

async function person(token) {
  const p = (await run("SELECT * FROM people WHERE token=?", [token])).rows[0];
  const r = p && await load(p.review);
  return r?.published ? { p, r } : null;
}
app.get("/r/:token", async (req, res) => {
  const x = await person(req.params.token);
  if (!x) return notice(res, 404, "This link is not active");
  const { p, r } = x;
  res.send(page(r.tool, `<div class="card"><h1>${esc(p.name)}, do you still need ${esc(r.tool)}?</h1><p>${esc(r.message)}</p>
<form method="post"><button class="alt" name="answer" value="yes">Yes, I use it</button><button class="alt" name="answer" value="sometimes">Sometimes</button><button class="alt" name="answer" value="no">No, I don’t need it</button></form>
${p.answer ? `<p role="status">Saved: <b>${labels[p.answer]}</b>. You can change your answer.</p>` : ""}</div>`));
});
app.post("/r/:token", async (req, res) => {
  if (!(await person(req.params.token)) || !["yes", "sometimes", "no"].includes(req.body?.answer)) return notice(res, 400, "That answer couldn’t be saved");
  await run("UPDATE people SET answer=? WHERE token=?", [req.body.answer, req.params.token]);
  res.redirect(303, `/r/${req.params.token}`);
});

function mcp() {
  const server = new McpServer({ name: "seatcheck", version: "1.0.0" });
  const reply = o => ({ content: [{ type: "text", text: JSON.stringify(o) }] });
  server.registerTool("create_review", {
    description: "Create a draft software seat review from an invoice and user list. The user edits and publishes it at the returned link. Ask for anything missing; do not invent prices, dates or names.",
    inputSchema: {
      tool: z.string().trim().min(1), seats: z.number().int().min(0).max(5000), price: z.number().min(0).max(1e9).describe("Price per seat per YEAR"),
      currency: z.enum(["INR", "USD", "SGD", "AUD"]).default("INR"), renewal: z.string().refine(validDate, "Use a real date as YYYY-MM-DD").describe("YYYY-MM-DD"),
      message: z.string().describe("Short friendly note asking the team to reply"), names: z.array(z.string())
    }
  }, async ({ names, ...d }) => {
    const rid = id();
    await save({ id: rid, ...d, published: false });
    await setPeople(rid, names);
    return reply({ review_id: rid, edit_and_publish_at: adminUrl(rid) });
  });
  server.registerTool("get_results", { description: "Get replies and possible savings for all reviews.", inputSchema: {} }, async () => {
    const rows = (await run("SELECT id FROM reviews")).rows;
    return reply(await Promise.all(rows.map(async x => { const r = await load(x.id); return { tool: r.tool, renewal: r.renewal, currency: r.currency, ...summary(r), link: adminUrl(r.id) }; })));
  });
  return server;
}
app.post("/mcp/:key", guard, async (req, res) => {
  const server = mcp();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => { transport.close(); server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.all("/mcp/:key", (req, res) => res.status(405).send("Use POST"));
if (process.argv[1] === fileURLToPath(import.meta.url)) app.listen(PORT, () => console.log("SeatCheck on " + BASE));

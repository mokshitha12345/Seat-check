import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const KEY = "test-key-123456";
Object.assign(process.env, { ADMIN_KEY: KEY, DATABASE_URL: "file::memory:", BASE_URL: "http://localhost:3999" });
const { app, summary } = await import("./server.js");
const person = answer => ({ answer });

test("savings count empty seats and 'no' answers", () => {
  const s = summary({ seats: 5, price: 100, people: [person("no"), person("yes")] });
  assert.equal(s.possibleYearlySaving, 400);
});
test("savings never exceed spare seats when people outnumber seats", () => {
  const s = summary({ seats: 2, price: 100, people: ["yes", "yes", "no", "no"].map(person) });
  assert.equal(s.possibleYearlySaving, 0);
});

test("full flow through MCP and web", async t => {
  const srv = app.listen(3999); t.after(() => srv.close());
  const base = process.env.BASE_URL;
  const c = new Client({ name: "t", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/${KEY}`)));
  t.after(() => c.close());
  const args = { tool: "Figma <x>", seats: 5, price: 12000, renewal: "2027-03-01", message: "Hi", names: ["Asha", "asha ", "Ravi"] };
  const bad = await c.callTool({ name: "create_review", arguments: { ...args, renewal: "2027-02-30" } });
  assert.ok(bad.isError);
  const made = await c.callTool({ name: "create_review", arguments: args });
  const url = JSON.parse(made.content[0].text).edit_and_publish_at;
  const post = (u, o) => fetch(u, { method: "POST", redirect: "manual", body: o && new URLSearchParams(o) });
  let html = await (await fetch(url)).text();
  assert.ok(html.includes("Figma &#60;x&#62;") && !html.includes("/r/"));
  const form = { ...args, names: "Asha\r\nRavi", publish: "1" };
  assert.equal((await post(url, { ...form, seats: "" })).status, 400);
  assert.equal((await post(url)).status, 400);
  assert.equal((await post(url, form)).status, 303);
  html = await (await fetch(url)).text();
  const links = [...new Set(html.match(/http:\/\/localhost:3999\/r\/[\w-]+/g))];
  assert.equal(links.length, 2);
  assert.equal((await post(links[0])).status, 400);
  assert.equal((await post(links[0], { answer: "no" })).status, 303);
  const res = await c.callTool({ name: "get_results", arguments: {} });
  assert.equal(JSON.parse(res.content[0].text)[0].possibleYearlySaving, 48000);
  assert.equal((await fetch(`${base}/admin/wrong`)).status, 404);
});

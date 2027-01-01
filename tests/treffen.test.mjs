// Treffpunkt: two devices meet over a QR code. Everything here is made up.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { starten, einstellungen, hauptcodeSetzen } from "../server.mjs";
import { adresse, treffenBauen } from "../treffen.mjs";

const APP = "https://localhost", id = () => crypto.randomBytes(16).toString("hex"), W = "/api/briefkasten/treffen/";
async function aufbau() {
  const daten = fs.mkdtempSync(path.join(os.tmpdir(), "datei-post-tr-")); await hauptcodeSetzen(daten, "ein-langer-hauptcode-fuer-die-probe");
  const server = starten(einstellungen({ DATEN: daten })); await new Promise((r) => server.listen(0, "127.0.0.1", r)); const basis = `http://127.0.0.1:${server.address().port}`;
  const api = async (pfad, method = "GET", body, gast, origin = APP) => { const r = await fetch(basis + pfad, { method, headers: { origin, ...(gast ? { "x-gast": gast } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, kopf: r.headers, daten: await r.json().catch(() => ({})) }; };
  const inhalt = () => { const aus = []; const gehe = (d) => { for (const x of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, x.name); if (x.isDirectory()) gehe(p); else aus.push(p, fs.readFileSync(p, "latin1")); } }; gehe(daten); return aus.join("\n"); };
  return { api, inhalt, zu: () => { server.close(); fs.rmSync(daten, { recursive: true, force: true }); } };
}

test("Treffpunkt: zeigen, scannen, beide sagen etwas, beenden; auf der Platte steht nichts", async () => {
  const a = await aufbau();
  try {
    const n = id(), z = await a.api(W + n, "POST", {}); assert.equal(z.status, 201); assert.equal(z.daten.sekunden, 180); const A = z.daten.ausweis;
    assert.deepEqual((await a.api(W + n, "GET", undefined, A)).daten, { da: false, sagt: [] });
    const s = await a.api(`${W + n}/dazu`, "POST", {}); assert.equal(s.status, 200); assert.equal(s.daten.sekunden, 600); const B = s.daten.ausweis; assert.notEqual(A, B);
    assert.equal((await a.api(`${W + n}/dazu`, "POST", {})).status, 409, "ein Bild, ein Gerät");
    assert.equal((await a.api(`${W + n}/sagen`, "POST", { nr: 0, paket: "QUJD" }, A)).status, 200);
    assert.equal((await a.api(`${W + n}/sagen`, "POST", { nr: 0, paket: "QUJD" }, A)).status, 200, "dasselbe noch einmal ist kein Fehler");
    assert.equal((await a.api(`${W + n}/sagen`, "POST", { nr: 0, paket: "WFla" }, A)).status, 409, "Gesagtes ändert niemand");
    assert.deepEqual((await a.api(W + n, "GET", undefined, B)).daten, { da: true, sagt: ["QUJD"] }); assert.deepEqual((await a.api(W + n, "GET", undefined, A)).daten, { da: true, sagt: [] });
    assert.ok(!a.inhalt().includes(n) && !a.inhalt().includes("QUJD"), "nichts davon auf der Platte");
    assert.equal((await a.api(W + n, "DELETE", undefined, B)).status, 200); assert.equal((await a.api(W + n, "GET", undefined, A)).status, 404);
  } finally { a.zu(); }
});

test("Treffpunkt: ohne Ausweis nichts, fremde Seite nichts, zu Großes nichts", async () => {
  const a = await aufbau();
  try {
    const n = id(), A = (await a.api(W + n, "POST", {})).daten.ausweis; assert.equal((await a.api(W + n, "POST", {})).status, 409);
    for (const g of [undefined, "", "0".repeat(32), A.slice(1)]) { assert.equal((await a.api(W + n, "GET", undefined, g)).status, 404); assert.equal((await a.api(W + n, "DELETE", undefined, g)).status, 404); assert.equal((await a.api(`${W + n}/sagen`, "POST", { nr: 0, paket: "QUJD" }, g)).status, 404); }
    for (const p of [undefined, null, "", "nicht erlaubt!", 5]) assert.equal((await a.api(`${W + n}/sagen`, "POST", { nr: 0, paket: p }, A)).status, 400);
    for (const k of [null, 5, "x", []]) assert.equal((await a.api(`${W + n}/sagen`, "POST", k, A)).status, 400, `Körper ${JSON.stringify(k)}`);
    assert.equal((await a.api(`${W + n}/sagen`, "POST", { nr: 0, paket: "A".repeat(12 * 1024 + 4) }, A)).status, 400, "knapp über 12 KB");
    assert.ok([400, 413].includes((await a.api(`${W + n}/sagen`, "POST", { nr: 0, paket: "A".repeat(20000) }, A)).status));
    for (let i = 0; i < 8; i++) assert.equal((await a.api(`${W + n}/sagen`, "POST", { nr: i, paket: "QUJD" }, A)).status, 200); assert.equal((await a.api(`${W + n}/sagen`, "POST", { nr: 8, paket: "QUJD" }, A)).status, 409);
    assert.equal((await a.api(W + "kurz", "POST", {})).status, 404); assert.equal((await a.api(W + n, "GET", undefined, A, "https://fremd.example")).kopf.get("access-control-allow-origin"), null);
  } finally { a.zu(); }
});

test("Treffpunkt: raten wird gebremst, je Adresse nur wenige", async () => {
  const a = await aufbau();
  try {
    let gebremst = 0; for (let i = 0; i < 40; i++) if ((await a.api(`${W + id()}/dazu`, "POST", {})).status === 429) gebremst++; assert.ok(gebremst > 0);
    const l = []; for (let i = 0; i < 7; i++) l.push((await a.api(W + id(), "POST", {})).status); assert.deepEqual([l.filter((x) => x === 201).length, l.at(-1)], [5, 429]);
  } finally { a.zu(); }
});

/** Ohne Netz und mit eigener Uhr */
function still(mehr = {}) { const s = { uhr: 1e12 }, aus = []; s.t = treffenBauen({ jetzt: () => s.uhr, sperre: { gesperrt: () => false, fehler() {} }, jsonKoerper: async (q) => { await q.warte; return "body" in q ? q.body : {}; }, antwort: (_r, c, o) => aus.push([c, o]), ...mehr }); s.ruf = async (method, pfad, o = {}) => { await s.t({ method, headers: { "x-gast": o.g }, ...o }, {}, o.ip || "1.2.3.4", `/treffen/${pfad}`); return aus.at(-1); }; return s; }

test("Treffpunkt: ein Bild, das niemand scannt, gilt drei Minuten, ein Treffen zehn", async () => {
  const s = still(), n = id(), g = (await s.ruf("POST", n))[1].ausweis; s.uhr += 179000; assert.equal((await s.ruf("GET", n, { g }))[0], 200);
  const h = (await s.ruf("POST", `${n}/dazu`))[1].ausweis; s.uhr += 599000; assert.equal((await s.ruf("GET", n, { g: h }))[0], 200); s.uhr += 2000; assert.equal((await s.ruf("GET", n, { g }))[0], 404); assert.equal((await s.ruf("POST", `${n}/dazu`, { ip: "2" }))[0], 404);
  const m = id(); await s.ruf("POST", m); s.uhr += 181000; assert.equal((await s.ruf("POST", `${m}/dazu`))[0], 404, "nicht gescannt: nach drei Minuten weg");
});

test("Treffpunkt: vergessen wird von selbst, auch wenn niemand mehr fragt", async (k) => {
  k.mock.timers.enable({ apis: ["setTimeout", "Date"] }); const s = still({ jetzt: Date.now }); await s.ruf("POST", id()); assert.equal(s.t.zahl(), 1); k.mock.timers.tick(179000); assert.equal(s.t.zahl(), 1); k.mock.timers.tick(2000); assert.equal(s.t.zahl(), 0);
});

test("Treffpunkt: nie mehr als 300, und fünf je Anschluss (IPv6 je /64)", async () => {
  const s = still(); let da = 0; for (let i = 0; i < 320; i++) if ((await s.ruf("POST", id(), { ip: `10.0.${i >> 8}.${i & 255}` }))[0] === 201) da++; assert.equal(da, 300); assert.equal(s.t.zahl(), 300);
  const v = still(); da = 0; for (let i = 0; i < 9; i++) if ((await v.ruf("POST", id(), { ip: `2001:db8:1:2:${i}::${i + 1}` }))[0] === 201) da++; assert.equal(da, 5); assert.equal((await v.ruf("POST", id(), { ip: "2001:db8:1:3::1" }))[0], 201);
  assert.deepEqual(["2001:db8:1:2:3:4:5:6", "2001:0db8:0001:0002::1", "::1", "::ffff:1.2.3.4", "1.2.3.4", "fe80::1%eth0"].map(adresse), ["2001:db8:1:2::/64", "2001:db8:1:2::/64", "0:0:0:0::/64", "1.2.3.4", "1.2.3.4", "fe80:0:0:0::/64"]);
});

test("Treffpunkt: beendet, während noch etwas gesagt wird: das gilt nicht als angekommen", async () => {
  const s = still(), n = id(), g = (await s.ruf("POST", n))[1].ausweis; let los; const warte = new Promise((f) => { los = f; }), p = s.ruf("POST", `${n}/sagen`, { g, warte, body: { nr: 0, paket: "QUJD" } }); await s.ruf("DELETE", n, { g }); los(); assert.equal((await p)[0], 404);
});

test("Treffpunkt: viele beendete Treffen hinterlassen nur einen Timer, und auch ein begonnenes vergisst sich selbst", async (k) => {
  const echt = globalThis.setTimeout; let offen = 0; const echtWeg = globalThis.clearTimeout, meine = new Set(); globalThis.setTimeout = (f, ms, ...r) => { offen++; const u = echt(() => { offen--; meine.delete(u); f(...r); }, ms); meine.add(u); return u; }; globalThis.clearTimeout = (u) => { if (meine.delete(u)) offen--; echtWeg(u); };
  try { const s = still({ jetzt: Date.now }); for (let i = 0; i < 200; i++) { const n = id(), g = (await s.ruf("POST", n))[1].ausweis; await s.ruf("POST", `${n}/dazu`); await s.ruf("DELETE", n, { g }); } assert.equal(s.t.zahl(), 0); assert.ok(offen <= 1, `${offen} Timer`); } finally { globalThis.setTimeout = echt; globalThis.clearTimeout = echtWeg; }
  k.mock.timers.enable({ apis: ["setTimeout", "Date"] }); const s = still({ jetzt: Date.now }), n = id(); await s.ruf("POST", n); k.mock.timers.tick(60000); await s.ruf("POST", `${n}/dazu`); k.mock.timers.tick(590000); assert.equal(s.t.zahl(), 1, "ein begonnenes bleibt zehn Minuten"); k.mock.timers.tick(11000); assert.equal(s.t.zahl(), 0);
  const m = id(); await s.ruf("POST", m); await s.ruf("POST", `${m}/dazu`); k.mock.timers.tick(181000); /* jetzt wartet die Uhr auf das lange */ await s.ruf("POST", id()); k.mock.timers.tick(181000); assert.equal(s.t.zahl(), 1, "das kürzere wartet nicht auf das längere");
});

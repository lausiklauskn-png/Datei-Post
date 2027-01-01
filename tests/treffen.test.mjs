// Treffpunkt: two devices meet over a QR code. Everything here is made up.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { starten, einstellungen, hauptcodeSetzen } from "../server.mjs";
import { treffenBauen } from "../treffen.mjs";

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
    const n = id(), z = await a.api(W + n, "POST", {}); assert.equal(z.status, 201); assert.equal(z.daten.sekunden, 600); const A = z.daten.ausweis;
    assert.deepEqual((await a.api(W + n, "GET", undefined, A)).daten, { da: false, sagt: [] });
    const s = await a.api(`${W + n}/dazu`, "POST", {}); assert.equal(s.status, 200); const B = s.daten.ausweis; assert.notEqual(A, B);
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
    for (const p of [undefined, "", "nicht erlaubt!", 5]) assert.equal((await a.api(`${W + n}/sagen`, "POST", { nr: 0, paket: p }, A)).status, 400);
    assert.ok([400, 413].includes((await a.api(`${W + n}/sagen`, "POST", { nr: 0, paket: "A".repeat(20000) }, A)).status));
    for (let i = 0; i < 8; i++) assert.equal((await a.api(`${W + n}/sagen`, "POST", { nr: i, paket: "QUJD" }, A)).status, 200); assert.equal((await a.api(`${W + n}/sagen`, "POST", { nr: 8, paket: "QUJD" }, A)).status, 409);
    assert.equal((await a.api(W + "kurz", "POST", {})).status, 404); assert.equal((await a.api(W + n, "GET", undefined, A, "https://fremd.example")).kopf.get("access-control-allow-origin"), null);
  } finally { a.zu(); }
});

test("Treffpunkt: raten wird gebremst, je Adresse nur wenige", async () => {
  const a = await aufbau();
  try {
    let gebremst = 0; for (let i = 0; i < 40; i++) if ((await a.api(`${W + id()}/dazu`, "POST", {})).status === 429) gebremst++; assert.ok(gebremst > 0);
    const l = []; for (let i = 0; i < 21; i++) l.push((await a.api(W + id(), "POST", {})).status); assert.deepEqual([l.filter((x) => x === 201).length, l.at(-1)], [20, 429]);
  } finally { a.zu(); }
});

test("Treffpunkt: nach zehn Minuten ist er vorbei", async () => {
  let uhr = 1e12; const antworten = [], t = treffenBauen({ jetzt: () => uhr, sperre: { gesperrt: () => false, fehler() {} }, jsonKoerper: async (q) => q.body || {}, antwort: (_r, s, o) => antworten.push([s, o]) }), n = id();
  await t({ method: "POST", headers: {} }, {}, "1", `/treffen/${n}`); const g = antworten.at(-1)[1].ausweis; uhr += 599000; await t({ method: "GET", headers: { "x-gast": g } }, {}, "1", `/treffen/${n}`); assert.equal(antworten.at(-1)[0], 200);
  uhr += 2000; await t({ method: "GET", headers: { "x-gast": g } }, {}, "1", `/treffen/${n}`); assert.equal(antworten.at(-1)[0], 404); await t({ method: "POST", headers: {} }, {}, "2", `/treffen/${n}/dazu`); assert.equal(antworten.at(-1)[0], 404);
});

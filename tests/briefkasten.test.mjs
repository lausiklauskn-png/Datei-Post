// Briefkasten: two devices of one person keep their household book in step (Klaus 2026-12-29).
// Everything here is made up. The devices' side is played with plain fetch.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import * as K from "../public/krypto.js";
import { starten, einstellungen, hauptcodeSetzen } from "../server.mjs";

const HAUPT = "ein-langer-hauptcode-fuer-die-probe", APP = "https://localhost";
const hex = (n) => crypto.randomBytes(n).toString("hex");
const kennungen = new Map(); // 600k rounds once per code is enough
const kennungVon = async (code) => { if (!kennungen.has(code)) kennungen.set(code, (await K.ableiten(K.normalisiereCode(code), "akte")).kennung); return kennungen.get(code); };

async function aufbau(env = {}) {
  const daten = fs.mkdtempSync(path.join(os.tmpdir(), "datei-post-bk-"));
  await hauptcodeSetzen(daten, HAUPT);
  const cfg = einstellungen({ DATEN: daten, ...env }), server = starten(cfg);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const basis = `http://127.0.0.1:${server.address().port}`;
  const api = async (pfad, { method = "GET", body, headers = {}, token, fach, stand, gast } = {}) => {
    const h = { origin: APP, ...headers };
    if (token) h.authorization = "Bearer " + token;
    if (fach) h["x-fach-token"] = fach.token;
    if (gast) h["x-gast"] = gast;
    if (stand !== undefined) h["x-stand"] = String(stand);
    const roh = body instanceof Uint8Array;
    const r = await fetch(basis + pfad, { method, headers: h, body: body === undefined ? undefined : roh ? body : JSON.stringify(body) });
    const bytes = Buffer.from(await r.arrayBuffer()); let json = {}; try { json = JSON.parse(bytes.toString("utf8")); } catch { /* binary */ }
    return { status: r.status, kopf: r.headers, daten: json, bytes };
  };
  const { kennung } = await K.ableiten(HAUPT, "haupt");
  const token = (await api("/api/anmelden", { method: "POST", body: { kennung } })).daten.token;
  const code = K.neuerCode();
  assert.equal((await api("/api/akte-codes", { method: "POST", token, body: { kennung: await kennungVon(code), codeHaupt: "QUJD" } })).status, 201);
  const neuesFach = async (mehr = {}) => { const f = { id: hex(16), token: hex(32) }; const r = await api("/api/briefkasten/faecher", { method: "POST", body: { kennung: await kennungVon(code), fach: f.id, token: f.token, ...mehr } }); return { ...f, status: r.status, fehler: r.daten.fehler }; };
  return { daten, api, cfg, server, token, code, neuesFach, zu: () => { server.close(); fs.rmSync(daten, { recursive: true, force: true }); } };
}
const TEIL = "ab".repeat(16), blob = (t) => new TextEncoder().encode(t.padEnd(40, "."));

test("Briefkasten: ablegen, holen, der Zähler schützt vor Überschreiben", async () => {
  const a = await aufbau();
  try {
    const f = await a.neuesFach(); assert.equal(f.status, 201);
    const p = `/api/briefkasten/${f.id}`;
    assert.deepEqual((await a.api(p, { fach: f })).daten, { teile: {} });
    const eins = (await a.api(`${p}/teil/${TEIL}`, { method: "PUT", fach: f, stand: 0, body: blob("eins") })).daten.stand; assert.ok(eins > 1e12, "beginnt bei der Uhr, nicht bei 1");
    const alt = await a.api(`${p}/teil/${TEIL}`, { method: "PUT", fach: f, stand: 0, body: blob("zwei") });
    assert.equal(alt.status, 409); assert.equal(alt.daten.stand, eins);
    assert.equal((await a.api(`${p}/teil/${TEIL}`, { method: "PUT", fach: f, stand: eins, body: blob("zwei") })).daten.stand, eins + 1);
    const g = await a.api(`${p}/teil/${TEIL}`, { fach: f });
    assert.equal(g.bytes.toString().replace(/\.+$/, ""), "zwei"); assert.equal(g.kopf.get("x-stand"), String(eins + 1));
    assert.equal(g.kopf.get("access-control-expose-headers"), "x-stand");
    assert.deepEqual((await a.api(p, { fach: f })).daten, { teile: { [TEIL]: eins + 1 } });
    // ten at once with the same stand: exactly one wins
    const l = await Promise.all(Array.from({ length: 10 }, (_, i) => a.api(`${p}/teil/${TEIL}`, { method: "PUT", fach: f, stand: eins + 1, body: blob("gleichzeitig" + i) })));
    assert.deepEqual(l.map((x) => x.status).sort(), [200, ...Array(9).fill(409)]);
  } finally { a.zu(); }
});

test("Briefkasten: ohne Zugang kein Fach, ohne Fach-Token kein Blick hinein", async () => {
  const a = await aufbau({ FEHLER_MAX: "3" });
  try {
    const f = await a.neuesFach(), p = `/api/briefkasten/${f.id}`;
    await a.api(`${p}/teil/${TEIL}`, { method: "PUT", fach: f, stand: 0, body: blob("geheim") });
    for (const [pfad, method] of [[p, "GET"], [p, "DELETE"], [`${p}/teil/${TEIL}`, "GET"], [`${p}/teil/${TEIL}`, "PUT"], [`${p}/raum`, "POST"], [`${p}/raum`, "GET"]])
      assert.equal((await a.api(pfad, { method, fach: { token: hex(32) }, stand: 1, body: method === "PUT" || method === "POST" ? blob("x") : undefined })).status, 403, `${method} ${pfad}`);
    assert.equal((await a.api(p, { fach: f })).status, 200);
    assert.equal((await a.api(`/api/briefkasten/${hex(16)}`, { fach: f })).status, 404);
    const falsch = () => a.api("/api/briefkasten/faecher", { method: "POST", body: { kennung: hex(32), fach: hex(16), token: hex(32) } });
    assert.deepEqual([(await falsch()).status, (await falsch()).status, (await falsch()).status, (await falsch()).status], [403, 403, 403, 429]);
    // nothing on the disk names the Fach or its token
    const namen = fs.readdirSync(a.daten, { recursive: true }).join("\n");
    assert.ok(!namen.includes(f.id)); assert.ok(!fs.readFileSync(path.join(a.daten, "briefkasten", fs.readdirSync(path.join(a.daten, "briefkasten"))[0], "meta.json"), "utf8").includes(f.token));
  } finally { a.zu(); }
});

test("Briefkasten: ein Zugang für Kim-sync öffnet kein Fach", async () => {
  const a = await aufbau();
  try {
    const kennung = hex(32); await a.api("/api/kimsync-codes", { method: "POST", token: a.token, body: { kennung, codeHaupt: "QUJD" } });
    assert.equal((await a.api("/api/briefkasten/faecher", { method: "POST", body: { kennung, fach: hex(16), token: hex(32) } })).status, 403);
    assert.equal((await a.api("/api/akte-codes", { method: "POST", body: { kennung: hex(32), codeHaupt: "QUJD" } })).status, 401);
  } finally { a.zu(); }
});

test("Briefkasten: verbinden mit vier Ziffern, ein Gast, eine Offenlegung", async () => {
  const a = await aufbau();
  try {
    const f = await a.neuesFach(), r = `/api/briefkasten/${f.id}/raum`, zusage = hex(32);
    const { nummer } = (await a.api(r, { method: "POST", fach: f, body: { zusage } })).daten; assert.match(nummer, /^\d{4}$/);
    const g = `/api/briefkasten/raum/${nummer}`;
    assert.equal((await a.api(r, { method: "PUT", fach: f, body: { pk: "QQ==", zufall: hex(32) } })).status, 409, "nothing opened before the guest has sent his key");
    // two steps: first the commitment, then his key - a key sent along with the first call is ignored
    const gast = (await a.api(g, { method: "POST", body: { pk: "R0FTVA==" } })).daten; assert.equal(gast.zusage, zusage);
    assert.equal((await a.api(r, { fach: f })).daten.pk, null, "the key does not travel with the first call");
    assert.equal((await a.api(r, { method: "PUT", fach: f, body: { pk: "QQ==", zufall: hex(32) } })).status, 409, "still nothing opened");
    assert.equal((await a.api(g, { method: "PUT", gast: gast.gast, body: { pk: "R0FTVA==" } })).status, 200);
    assert.equal((await a.api(g, { method: "PUT", gast: gast.gast, body: { pk: "QU5ERVJT" } })).status, 409, "his key can not be swapped either");
    assert.equal((await a.api(g, { method: "POST", body: {} })).status, 404, "a second guest gets nothing");
    assert.equal((await a.api(g, { gast: hex(16) })).status, 404); assert.equal((await a.api(g, { gast: gast.gast })).daten.pk, null);
    assert.equal((await a.api(r, { fach: f })).daten.pk, "R0FTVA==");
    assert.equal((await a.api(r, { method: "PUT", fach: f, body: { paket: "UEFLRVQ=" } })).status, 400);
    const z = hex(32); assert.equal((await a.api(r, { method: "PUT", fach: f, body: { pk: "V0lSVA==", zufall: z } })).status, 200);
    assert.equal((await a.api(r, { method: "PUT", fach: f, body: { pk: "QU5ERVJT", zufall: z } })).status, 409, "the key can not be swapped afterwards");
    await a.api(r, { method: "PUT", fach: f, body: { paket: "UEFLRVQ=" } });
    assert.deepEqual((await a.api(g, { gast: gast.gast })).daten, { pk: "V0lSVA==", zufall: z, paket: "UEFLRVQ=" });
    assert.equal((await a.api(g, { method: "DELETE", gast: gast.gast })).status, 200);
    assert.equal((await a.api(r, { fach: f })).status, 404);
  } finally { a.zu(); }
});

test("Briefkasten: Ziffern raten wird gesperrt, nicht aber die Anmeldung", async () => {
  const a = await aufbau({ FEHLER_MAX: "3" });
  try {
    const l = []; for (let i = 0; i < 4; i++) l.push((await a.api(`/api/briefkasten/raum/000${i}`, { method: "POST", body: { pk: "QQ==" } })).status);
    assert.deepEqual(l, [404, 404, 404, 429]);
    const { kennung } = await K.ableiten(HAUPT, "haupt"); assert.equal((await a.api("/api/anmelden", { method: "POST", body: { kennung } })).status, 200);
  } finally { a.zu(); }
});

test("Briefkasten: nur die App-Adressen bekommen CORS, auch bei Fehlern", async () => {
  const a = await aufbau();
  try {
    for (const o of ["https://localhost", "http://tauri.localhost", "app://paket", "https://lausiklauskn-png.github.io"]) assert.equal((await a.api("/api/briefkasten/faecher", { method: "OPTIONS", headers: { origin: o } })).kopf.get("access-control-allow-origin"), o);
    const f = await a.api("/api/briefkasten/faecher", { method: "OPTIONS", headers: { origin: "https://example.test" } }); assert.equal(f.status, 403); assert.equal(f.kopf.get("access-control-allow-origin"), null);
    assert.equal((await a.api("/api/briefkasten/faecher", { method: "POST", body: { kennung: hex(32) } })).kopf.get("access-control-allow-origin"), APP);
    assert.equal((await a.api("/api/liste")).kopf.get("access-control-allow-origin"), null);
  } finally { a.zu(); }
});

test("Briefkasten: Grenzen, beenden, zurückziehen, aufräumen", async () => {
  const a = await aufbau({ BRIEFKASTEN_TEIL_KB: "1", BRIEFKASTEN_FAECHER: "3" });
  try {
    const f = await a.neuesFach(), p = `/api/briefkasten/${f.id}`;
    assert.equal((await a.api(`${p}/teil/${TEIL}`, { method: "PUT", fach: f, stand: 0, body: new Uint8Array(1025) })).status, 413);
    const zwei = await a.neuesFach(), drei = await a.neuesFach(); assert.equal((await a.neuesFach()).fehler, "zu_viele");
    assert.equal((await a.api(`/api/briefkasten/${zwei.id}`, { method: "DELETE", fach: zwei })).status, 200); assert.equal((await a.api(`/api/briefkasten/${zwei.id}`, { fach: zwei })).daten.fehler, "beendet"); assert.equal((await a.api(`/api/briefkasten/${zwei.id}/teil/${TEIL}`, { method: "PUT", fach: zwei, stand: 0, body: blob("x") })).status, 410);
    await a.api(`${p}/teil/${TEIL}`, { method: "PUT", fach: f, stand: 0, body: blob("da") });
    let l = (await a.api("/api/liste", { token: a.token })).daten.akteCodes; assert.equal(l.length, 1); assert.deepEqual([l[0].faecher, l[0].bytes], [2, 40]);
    assert.equal(await a.server.aufraeumen(Date.now() + 399 * 86400000), 0);
    assert.equal(await a.server.aufraeumen(Date.now() + 401 * 86400000), 3, "the note of the ended one goes too"); assert.equal((await a.api(p, { fach: f })).status, 404);
    const vier = await a.neuesFach(); assert.equal(vier.status, 201);
    assert.equal((await a.api("/api/codes/" + l[0].id, { method: "DELETE", token: a.token })).status, 200);
    assert.equal((await a.api(`/api/briefkasten/${vier.id}`, { fach: vier })).status, 410); assert.equal((await a.neuesFach()).status, 403);
    void drei;
  } finally { a.zu(); }
});

test("Briefkasten: ein Lesefehler sieht nie wie „beendet“ aus, Ende lässt keinen Inhalt zurück", async () => {
  const a = await aufbau();
  try {
    const f = await a.neuesFach(), p = `/api/briefkasten/${f.id}`; await a.api(`${p}/teil/${TEIL}`, { method: "PUT", fach: f, stand: 0, body: blob("da") });
    const dir = path.join(a.daten, "briefkasten", fs.readdirSync(path.join(a.daten, "briefkasten"))[0]), meta = path.join(dir, "meta.json"), gut = fs.readFileSync(meta, "utf8");
    fs.writeFileSync(meta, ""); assert.equal((await a.api(p, { fach: f })).status, 500);
    fs.writeFileSync(meta, gut); assert.equal((await a.api(p, { fach: f })).status, 200);
    assert.equal((await a.api(p, { method: "DELETE", fach: f })).status, 200); assert.deepEqual(fs.readdirSync(dir), ["meta.json"]);
  } finally { a.zu(); }
});

test("Server: eine unsinnige Adresse nimmt ihn nicht mehr mit", async () => {
  const a = await aufbau();
  try {
    const { port } = a.server.address();
    const erste = await new Promise((ja, nein) => { const s = net.connect(port, "127.0.0.1", () => s.write("GET // HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n")); let t = ""; s.on("data", (d) => { t += d; }); s.on("close", () => ja(t.split("\r\n")[0])); s.on("error", nein); s.setTimeout(5000, () => { s.destroy(); }); });
    assert.match(erste, /^HTTP\/1\.1 [45]\d\d/); assert.equal((await a.api("/api/liste")).status, 401);
  } finally { a.zu(); }
});

test("Briefkasten: ein einzelner Teil geht nur mit dem gelesenen Zähler weg (Bilder der Küchen-Apps)", async () => {
  const a = await aufbau();
  try {
    const f = await a.neuesFach(), g = await a.neuesFach(), p = `/api/briefkasten/${f.id}`;
    const n = (await a.api(`${p}/teil/${TEIL}`, { method: "PUT", fach: f, stand: 0, body: blob("bild") })).daten.stand;
    assert.equal((await a.api(`${p}/teil/${TEIL}`, { method: "DELETE", fach: f, stand: 5 })).status, 409);
    assert.equal((await a.api(`${p}/teil/${TEIL}`, { method: "DELETE", fach: g, stand: n })).status, 403);
    assert.equal((await a.api(`${p}/teil/${TEIL}`, { method: "DELETE", fach: f, stand: n })).status, 200);
    assert.deepEqual((await a.api(p, { fach: f })).daten, { teile: {} });
    assert.equal((await a.api(`${p}/teil/${TEIL}`, { method: "DELETE", fach: f, stand: n })).status, 200);
    assert.equal((await a.api(`${p}/teil/${TEIL}`, { method: "PUT", fach: f, stand: 0, body: blob("wieder") })).daten.stand > n, true, "nie wieder derselbe Zähler");
  } finally { a.zu(); }
});

test("Briefkasten: ist die Platte voll, wird auch kein Teil mehr geschrieben", async () => {
  const a = await aufbau();
  try {
    const f = await a.neuesFach(), p = `/api/briefkasten/${f.id}/teil/${TEIL}`; const st = (await a.api(p, { method: "PUT", fach: f, stand: 0, body: blob("vorher") })).daten.stand;
    a.cfg.platzGrenze = 0;   // the same check as for every other upload: full from 95 % on
    const neu = await a.api(p, { method: "PUT", fach: f, stand: st, body: blob("nachher") }); assert.equal(neu.status, 507); assert.equal(neu.daten.fehler, "voll");
    assert.equal((await a.neuesFach()).status, 507); assert.equal((await a.api(p, { fach: f })).bytes.toString().replace(/\.+$/, ""), "vorher", "what is there stays readable");
  } finally { a.zu(); }
});

test("Briefkasten: jeder Teil ist nach sieben Tagen weg, das Fach bleibt", async () => {
  const a = await aufbau(); const TAG = 86400000, echt = Date.now;
  try {
    const f = await a.neuesFach(), p = `/api/briefkasten/${f.id}`, ZWEI = "cd".repeat(16), DREI = "ef".repeat(16), lege = (n, stand, t) => a.api(`${p}/teil/${n}`, { method: "PUT", fach: f, stand, body: blob(t) });
    const dir = () => { const g = path.join(a.daten, "briefkasten"); return path.join(g, fs.readdirSync(g)[0], "teile"); }, da = async () => Object.keys((await a.api(p, { fach: f })).daten.teile).sort();
    const s1 = (await lege(TEIL, 0, "alt")).daten.stand; await lege(ZWEI, 0, "wird erneuert"); await lege(DREI, 0, "ohne Zeit im Namen");
    const alt = fs.readdirSync(dir()).find((x) => x.startsWith(DREI)); fs.renameSync(path.join(dir(), alt), path.join(dir(), alt.replace(/\.\d+\.bin$/, ".bin")));   // as written before this change
    fs.writeFileSync(path.join(dir(), "halb.bin.tmp"), "x");
    Date.now = () => echt() + 5 * TAG; assert.deepEqual(await da(), [TEIL, ZWEI, DREI].sort()); const s2 = (await a.api(`${p}/teil/${ZWEI}`, { fach: f })).kopf.get("x-stand"); assert.equal((await lege(ZWEI, s2, "neu")).status, 200);
    Date.now = () => echt() + 7 * TAG;   // seven days, not tidied yet: nothing old is handed out any more
    assert.deepEqual(await da(), [ZWEI]); assert.equal((await a.api(`${p}/teil/${TEIL}`, { fach: f })).status, 404); const w = await lege(TEIL, s1, "mit altem Zähler"); assert.equal(w.status, 409); assert.equal(w.daten.stand, 0);
    assert.equal(await a.server.aufraeumen(Date.now()), 0, "the Fach stays"); assert.deepEqual(fs.readdirSync(dir()).map((x) => x.slice(0, 32)), [ZWEI], "tidied: gone from the disk too");
    const s3 = (await lege(TEIL, 0, "wieder da")).daten.stand; assert.ok(s3 > s1); assert.deepEqual(await da(), [TEIL, ZWEI].sort());
  } finally { Date.now = echt; a.zu(); }
});

test("Briefkasten: eine App nennt beim Anlegen ihre eigene Zahl an Tagen, höchstens fünfzehn", async () => {
  const a = await aufbau(); const TAG = 86400000, echt = Date.now;
  try {
    for (const t of [0, 16, 400, 1.5, "15", null]) { const x = await a.neuesFach({ teilTage: t }); assert.equal(x.status, 400, String(t)); assert.equal(x.fehler, "tage"); }
    const lang = await a.neuesFach({ teilTage: 15 }), kurz = await a.neuesFach(); assert.equal(lang.status, 201);
    const lege = (f) => a.api(`/api/briefkasten/${f.id}/teil/${TEIL}`, { method: "PUT", fach: f, stand: 0, body: blob("x") }), da = async (f) => Object.keys((await a.api(`/api/briefkasten/${f.id}`, { fach: f })).daten.teile).length;
    await lege(lang); await lege(kurz);
    Date.now = () => echt() + 8 * TAG; await a.server.aufraeumen(Date.now()); assert.equal(await da(kurz), 0); assert.equal(await da(lang), 1);
    Date.now = () => echt() + 14 * TAG; await a.server.aufraeumen(Date.now()); assert.equal(await da(lang), 1, "still there after two weeks");
    Date.now = () => echt() + 15 * TAG; assert.equal(await da(lang), 0, "gone, even before tidying"); await a.server.aufraeumen(Date.now());
    const g = path.join(a.daten, "briefkasten"); assert.deepEqual(fs.readdirSync(g).flatMap((d) => fs.readdirSync(path.join(g, d, "teile"))), []);
  } finally { Date.now = echt; a.zu(); }
});

test("Briefkasten: ein Fach, das bleibt, behält alles; beenden kann es nur, wer es angelegt hat", async () => {
  const a = await aufbau(); const TAG = 86400000, echt = Date.now;
  try {
    const besitz = hex(32);
    assert.equal((await a.neuesFach({ bleibt: true })).fehler, "besitz"); assert.equal((await a.neuesFach({ bleibt: true, besitz, teilTage: 7 })).status, 400);
    const f = await a.neuesFach({ bleibt: true, besitz }), kurz = await a.neuesFach(), p = `/api/briefkasten/${f.id}`; assert.equal(f.status, 201);
    const st = (await a.api(`${p}/teil/${TEIL}`, { method: "PUT", fach: f, stand: 0, body: blob("buch") })).daten.stand; await a.api(`/api/briefkasten/${kurz.id}/teil/${TEIL}`, { method: "PUT", fach: kurz, stand: 0, body: blob("bote") });
    const dir = fs.readdirSync(path.join(a.daten, "briefkasten")).map((d) => path.join(a.daten, "briefkasten", d)).find((d) => JSON.parse(fs.readFileSync(path.join(d, "meta.json"), "utf8")).bleibt);
    assert.ok(!fs.readFileSync(path.join(dir, "meta.json"), "utf8").includes(besitz));
    fs.writeFileSync(path.join(dir, "teile", "halb.bin.tmp"), "x"); fs.writeFileSync(path.join(dir, "teile", `${TEIL}.${st - 1}.${echt() - 1000}.bin`), blob("davor"));   // what a power cut can leave behind
    Date.now = () => echt() + 900 * TAG; await a.server.aufraeumen(Date.now());
    assert.equal((await a.api(`${p}/teil/${TEIL}`, { fach: f })).bytes.toString().replace(/\.+$/, ""), "buch", "still there after years"); assert.equal(fs.readdirSync(path.join(dir, "teile")).length, 1, "leftovers are gone");
    assert.equal((await a.api(`/api/briefkasten/${kurz.id}`, { fach: kurz })).status, 404);
    Date.now = echt;
    const nein = await a.api(p, { method: "DELETE", fach: f }); assert.equal(nein.status, 403); assert.equal(nein.daten.fehler, "besitz");
    assert.equal((await a.api(p, { method: "DELETE", fach: f, headers: { "x-fach-besitz": hex(32) } })).status, 403); assert.equal((await a.api(p, { fach: f })).status, 200);
    const l = (await a.api("/api/liste", { token: a.token })).daten.akteCodes; assert.equal(l[0].bleiben, 1);
    assert.equal((await a.api(p, { method: "DELETE", fach: f, headers: { "x-fach-besitz": besitz } })).status, 200); assert.equal((await a.api(p, { fach: f })).status, 410);
  } finally { Date.now = echt; a.zu(); }
});

test("Briefkasten: eine Person hat zusammen nur so viel Platz, und ihr Name ist nur verschlüsselt da", async () => {
  const a = await aufbau({ BRIEFKASTEN_RESERVE_MB: "0", BRIEFKASTEN_ZUGANG_MB: String(300 / 1024 / 1024) });
  try {
    const f = await a.neuesFach(), g = await a.neuesFach(), lege = (x, n) => a.api(`/api/briefkasten/${x.id}/teil/${n}`, { method: "PUT", fach: x, stand: 0, body: new Uint8Array(120) });
    assert.equal((await lege(f, TEIL)).status, 200); assert.equal((await lege(g, TEIL)).status, 200); const drei = await lege(g, "cd".repeat(16)); assert.equal(drei.status, 507); assert.equal(drei.daten.fehler, "voll");
    const neu = (nameHaupt) => a.api("/api/akte-codes", { method: "POST", token: a.token, body: { kennung: hex(32), codeHaupt: "QUJD", nameHaupt } });
    assert.equal((await neu("<b>")).status, 400); assert.equal((await neu("TmFtZQ==")).status, 201); assert.deepEqual((await a.api("/api/liste", { token: a.token })).daten.akteCodes.map((c) => c.nameHaupt).sort(), ["TmFtZQ==", null]);
  } finally { a.zu(); }
});

test("Briefkasten: ein Zugang für die Rezepte öffnet kein Fach für die Akten", async () => {
  const a = await aufbau();
  try {
    const zugang = async (fuer) => { const kennung = hex(32); const r = await a.api("/api/akte-codes", { method: "POST", token: a.token, body: { kennung, codeHaupt: "QUJD", fuer } }); return { status: r.status, kennung }; };
    for (const x of [[], ["alles"], "kueche", ["kueche", "akten", "kueche"]]) assert.equal((await zugang(x)).status, 400, JSON.stringify(x));
    const nur = await zugang(["kueche"]), beide = await zugang(["kueche", "akten"]), fach = async (z, bereich) => { const r = await a.api("/api/briefkasten/faecher", { method: "POST", body: { kennung: z.kennung, fach: hex(16), token: hex(32), bereich } }); return r.status === 201 ? "ja" : r.daten.fehler; };
    assert.deepEqual([await fach(nur, "kueche"), await fach(nur, "akten"), await fach(nur, undefined), await fach(beide, "akten"), await fach(beide, "kueche")], ["ja", "bereich", "bereich", "ja", "ja"]);
    assert.equal((await a.neuesFach()).status, 201, "an access from before opens everything");
  } finally { a.zu(); }
});

test("Briefkasten: eine Tür (eigener Code) antwortet nur auf ihrem Weg, und Raten wird gesperrt", async () => {
  const a = await aufbau({ FEHLER_MAX: "3" }); const TAG = 86400000, echt = Date.now;
  try {
    const f = await a.neuesFach(), t = { id: hex(16), token: hex(32) }, tuer = (x = t, wer = f) => a.api(`/api/briefkasten/${f.id}/tuer`, { method: "POST", fach: wer, body: { fach: x.id, token: x.token } });
    assert.equal((await tuer(t, { token: hex(32) })).status, 403, "only who has the Fach"); assert.equal((await tuer()).status, 201); assert.equal((await tuer()).daten.fehler, "doppelt", "the same name and code twice: told, never shared");
    const p = `/api/briefkasten/tuer/${t.id}`; assert.equal((await a.api(`${p}/teil/${TEIL}`, { method: "PUT", fach: t, stand: 0, body: blob("schluessel") })).status, 200); assert.equal((await a.api(`${p}/teil/${TEIL}`, { fach: t })).bytes.toString().replace(/\.+$/, ""), "schluessel");
    assert.equal((await a.api(`/api/briefkasten/${t.id}`, { fach: t })).status, 404, "not on the ordinary way"); assert.equal((await a.api(`/api/briefkasten/tuer/${f.id}`, { fach: f })).status, 404, "an ordinary Fach is no door");
    assert.equal((await a.api("/api/liste", { token: a.token })).daten.akteCodes[0].faecher, 1);
    Date.now = () => echt() + 8 * TAG; assert.deepEqual((await a.api(p, { fach: t })).daten, { teile: {} }, "its key goes after seven days like everything else"); Date.now = echt;
    const falsch = () => a.api(`/api/briefkasten/tuer/${hex(16)}`, { fach: { token: hex(32) } }); assert.deepEqual([(await falsch()).status, (await falsch()).status, (await falsch()).status], [404, 404, 429]); assert.equal((await a.api(p, { fach: t })).status, 429, "also the right one now");
    assert.equal((await a.api(`/api/briefkasten/${f.id}`, { fach: f })).status, 200, "whoever is connected goes on");
    const dir = path.join(a.daten, "briefkasten"); assert.equal((await a.api(`/api/briefkasten/${f.id}`, { method: "DELETE", fach: f })).status, 200); assert.deepEqual(fs.readdirSync(dir).map((d) => fs.readdirSync(path.join(dir, d)).join()), ["meta.json", "meta.json"], "the door ends with its Fach, whoever ends it");
  } finally { Date.now = echt; a.zu(); }
});

const FREI = "/api/briefkasten/frei/akten", raten = (a, ziffern, ip, pfad = FREI) => a.api(pfad, { method: "POST", body: { ziffern }, headers: { "x-forwarded-for": ip } });
const mitPass = async (a, pass, bereich = "akten") => { const f = { id: hex(16), token: hex(32) }, r = await a.api("/api/briefkasten/faecher", { method: "POST", body: { pass, bereich, fach: f.id, token: f.token } }); return { ...f, status: r.status, fehler: r.daten.fehler }; };

test("Freischaltcode: vier Ziffern ersetzen die Einladung, geben aber nur einen eigenen leeren Platz", async () => {
  const a = await aufbau();
  try {
    const klaus = await a.neuesFach({ bereich: "akten" }), p = `/api/briefkasten/${klaus.id}/frei/akten`;
    await a.api(`/api/briefkasten/${klaus.id}/teil/${TEIL}`, { method: "PUT", fach: klaus, stand: 0, body: blob("geheim") });
    assert.equal((await raten(a, "2583", "1.1.1.1")).daten.fehler, "kein_freischaltcode");
    assert.deepEqual((await a.api(p, { fach: klaus })).daten, { gesetzt: false, darf: true });
    for (const [z, f] of [["12", "vier_ziffern"], ["12a4", "vier_ziffern"], ["1234", "leicht"], ["7777", "leicht"], ["1984", "leicht"], ["4747", "leicht"], ["2580", "leicht"]]) assert.equal((await a.api(p, { method: "PUT", fach: klaus, body: { ziffern: z } })).daten.fehler, f, z);
    assert.equal((await a.api(p, { method: "PUT", fach: klaus, body: { ziffern: "2583" } })).status, 200);
    assert.ok(!fs.readFileSync(path.join(a.daten, "freischalten.json"), "utf8").includes("2583"), "die Ziffern liegen nicht lesbar da");
    const r = await raten(a, "2583", "1.1.1.1"); assert.equal(r.status, 200); assert.deepEqual(Object.keys(r.daten), ["pass"], "nur ein Pass, nichts über andere");
    assert.equal((await mitPass(a, r.daten.pass, "kueche")).fehler, "pass", "gilt nicht für andere Apps");
    const freund = await mitPass(a, r.daten.pass); assert.equal(freund.status, 201);
    assert.deepEqual((await a.api(`/api/briefkasten/${freund.id}`, { fach: freund })).daten, { platz: 300 * 1024 * 1024, teile: {} }, "leer, und die App kennt ihre Grenze");
    assert.equal((await a.api(`/api/briefkasten/${klaus.id}`, { fach: freund })).status, 403);
    const leute = async () => (await a.api("/api/liste", { token: a.token })).daten.akteCodes.filter((c) => c.ziffern).sort((x, y) => x.erstellt.localeCompare(y.erstellt));
    const zweites = await mitPass(a, r.daten.pass); assert.equal(zweites.status, 201); assert.deepEqual((await leute()).map((c) => c.faecher), [2], "ein zweites Fach mit demselben Pass: derselbe Mensch, kein zweiter Zugang");
    assert.equal((await mitPass(a, hex(32))).fehler, "pass");
    // zwei gleichzeitig mit demselben Pass
    const q = (await raten(a, "2583", "1.1.1.1")).daten.pass, zwei = await Promise.all([mitPass(a, q), mitPass(a, q)]); assert.deepEqual(zwei.map((x) => x.status), [201, 201]); assert.deepEqual((await leute()).map((c) => c.faecher), [2, 2], "auch gleichzeitig nur ein Zugang");
    await a.api("/api/codes/" + (await leute())[1].id, { method: "DELETE", token: a.token }); const uebrig = await leute(); assert.equal(uebrig.length, 1); assert.deepEqual([(await mitPass(a, r.daten.pass)).status, (await mitPass(a, q)).status], [201, 409], "ein zurückgezogener Zugang kommt mit seinem Pass nicht zurück"); assert.equal((await leute()).length, 1);
    // sein eigener Zugang: Klaus' Zugang zu beenden läßt ihn stehen, und umgekehrt
    const l = (await a.api("/api/liste", { token: a.token })).daten; assert.equal(l.akteCodes.filter((c) => c.ziffern).length, 1); assert.equal(l.freischalten.akten.ruht, false); if (process.platform !== "win32") assert.equal(fs.statSync(path.join(a.daten, "freischalten.json")).mode & 0o777, 0o600);
    await a.api("/api/codes/" + l.akteCodes.find((c) => !c.ziffern).id, { method: "DELETE", token: a.token });
    assert.equal((await a.api(`/api/briefkasten/${freund.id}`, { fach: freund })).status, 200);
    assert.equal((await raten(a, "2583", "1.1.1.1")).daten.fehler, "kein_freischaltcode", "mit dem Besitzer gehen auch seine Ziffern");
  } finally { a.zu(); }
});

test("Freischaltcode: nur wer ihn gesetzt hat, darf ihn ändern, wer über die Ziffern kam nie", async () => {
  const a = await aufbau();
  try {
    const klaus = await a.neuesFach({ bereich: "akten" }), pf = (f, b = "akten") => `/api/briefkasten/${f.id}/frei/${b}`, setze = (f, ziffern, b) => a.api(pf(f, b), { method: "PUT", fach: f, body: { ziffern } });
    await setze(klaus, "2583");
    const freund = await mitPass(a, (await raten(a, "2583", "1.1.1.1")).daten.pass);
    assert.equal((await setze(freund, "9713")).daten.fehler, "besitzer"); assert.equal((await a.api(pf(freund), { method: "DELETE", fach: freund })).daten.fehler, "besitzer");
    assert.deepEqual((await a.api(pf(freund), { fach: freund })).daten, { gesetzt: true, darf: false });
    // ein anderer mit eigener Einladung auch nicht
    const code = K.neuerCode(); await a.api("/api/akte-codes", { method: "POST", token: a.token, body: { kennung: await kennungVon(code), codeHaupt: "QUJD", fuer: ["kueche"] } });
    const andere = { id: hex(16), token: hex(32) }; assert.equal((await a.api("/api/briefkasten/faecher", { method: "POST", body: { kennung: await kennungVon(code), bereich: "kueche", fach: andere.id, token: andere.token } })).status, 201);
    assert.equal((await setze(andere, "9713")).daten.fehler, "besitzer"); assert.equal((await setze(andere, "9713", "kueche")).daten.fehler, "besitzer", "auch für seine Apps nicht von selbst: der älteste Zugang öffnet alles");
    const bestimme = (b, zugang, token = a.token) => a.api("/api/freischalten/" + b, { method: "PUT", token, body: { zugang } });
    const von = (await a.api("/api/liste", { token: a.token })).daten.akteCodes, id = (was) => von.find(was).id;
    assert.equal((await bestimme("kueche", id((c) => c.fuer?.includes("kueche")), "falsch")).status, 401); assert.equal((await bestimme("akten", id((c) => c.ziffern))).status, 400, "wer über die Ziffern kam, nie"); assert.equal((await bestimme("akten", id((c) => c.fuer?.includes("kueche")))).status, 400);
    assert.equal((await bestimme("kueche", id((c) => c.fuer?.includes("kueche")))).status, 200); assert.equal((await setze(andere, "9713", "kueche")).daten.fehler, "besitzer", "Küche: ein Fach ohne Geheimnis des Besitzers reicht nicht, Gäste haben es auch"); const besitz = hex(32), eigen = { id: hex(16), token: hex(32) }; await a.api("/api/briefkasten/faecher", { method: "POST", body: { kennung: await kennungVon(code), bereich: "kueche", fach: eigen.id, token: eigen.token, besitz } });
    const mitB = (method, body, h = besitz) => a.api(pf(eigen, "kueche"), { method, fach: eigen, body, headers: { "x-fach-besitz": h } }); assert.equal((await mitB("PUT", { ziffern: "9713" }, hex(32))).daten.fehler, "besitzer", "der Gast"); assert.deepEqual((await mitB("GET", undefined, "")).daten, { gesetzt: false, darf: false }); assert.equal((await mitB("PUT", { ziffern: "9713" })).status, 200, "mit dem Hauptcode bestimmt, mit dem Geheimnis"); assert.equal((await mitB("DELETE", undefined, "")).daten.fehler, "besitzer"); assert.equal((await mitB("GET")).daten.darf, true); assert.equal((await setze(klaus, "9713", "kueche")).daten.fehler, "besitzer");
    // auch nicht mit einer eigenen Einladung für dieselbe Art von App
    const c2 = K.neuerCode(); await a.api("/api/akte-codes", { method: "POST", token: a.token, body: { kennung: await kennungVon(c2), codeHaupt: "QUJD", fuer: ["akten"] } });
    const dritte = { id: hex(16), token: hex(32) }; await a.api("/api/briefkasten/faecher", { method: "POST", body: { kennung: await kennungVon(c2), bereich: "akten", fach: dritte.id, token: dritte.token } });
    assert.equal((await setze(dritte, "9713")).daten.fehler, "besitzer"); assert.equal((await a.api(pf(dritte), { method: "DELETE", fach: dritte })).daten.fehler, "besitzer");
    assert.equal((await setze(klaus, "4711")).status, 200); assert.equal((await raten(a, "2583", "1.1.1.1")).status, 403); assert.equal((await raten(a, "4711", "1.1.1.1")).status, 200);
    // ohne Ziffern: auch dann darf der Freund sie nicht neu setzen
    assert.equal((await a.api("/api/freischalten/akten", { method: "DELETE" })).status, 401); assert.equal((await a.api("/api/freischalten/akten", { method: "DELETE", token: a.token })).status, 200);
    assert.equal((await setze(freund, "9713")).daten.fehler, "besitzer"); assert.equal((await setze(dritte, "9713")).daten.fehler, "besitzer", "gelöschte Ziffern machen keinen anderen zum Besitzer"); assert.equal((await setze(klaus, "2583")).status, 200);
    await a.api("/api/codes/" + id((c) => !c.fuer), { method: "DELETE", token: a.token }); assert.equal((await setze(dritte, "9713")).daten.fehler, "besitzer", "auch wenn der Besitzer geht, rückt niemand von selbst nach");
    await bestimme("akten", (await a.api("/api/liste", { token: a.token })).daten.akteCodes.find((c) => c.fuer?.includes("akten") && !c.ziffern).id); assert.equal((await setze(dritte, "9713")).status, 200);
  } finally { a.zu(); }
});

test("Freischaltcode: Raten zählt über alle Adressen, danach ruhen die Ziffern, bis der Besitzer sie neu setzt", async () => {
  const a = await aufbau({ BRIEFKASTEN_PERSONEN: "2", BRIEFKASTEN_PERSONEN_TAG: "9" });
  try {
    const klaus = await a.neuesFach({ bereich: "akten" }), p = `/api/briefkasten/${klaus.id}/frei/akten`; await a.api(p, { method: "PUT", fach: klaus, body: { ziffern: "2583" } });
    for (let i = 0; i < 50; i++) assert.equal((await raten(a, String(3000 + i), `2.2.2.${i}`)).status, 403);
    assert.equal((await raten(a, "2583", "9.9.9.9")).daten.fehler, "ruht", "auch die richtigen"); assert.equal((await a.api(p, { fach: klaus })).daten.ruht, true);
    await a.api(p, { method: "PUT", fach: klaus, body: { ziffern: "2583" } });
    const paesse = []; for (let i = 0; i < 3; i++) paesse.push((await raten(a, "2583", "9.9.9.9")).daten.pass);
    assert.deepEqual([(await mitPass(a, paesse[0])).status, (await mitPass(a, paesse[1])).status, (await mitPass(a, paesse[2])).fehler], [201, 201, "personen"]);
    // alte Fehlversuche verjähren
    const d = path.join(a.daten, "freischalten.json"), x = JSON.parse(fs.readFileSync(d, "utf8")); x.akten.falsch = Array(60).fill(Date.now() - 31 * 86400000); fs.writeFileSync(d, JSON.stringify(x)); assert.equal((await raten(a, "2583", "9.9.9.9")).status, 200);
    // eine Adresse allein wird schon früher gesperrt
    let st = 0; for (let i = 0; i < 12 && st !== 429; i++) st = (await raten(a, String(4000 + i), "3.3.3.3")).status; assert.equal(st, 429);
  } finally { a.zu(); }
});

test("Freischaltcode: wer so hereinkommt, bekommt wenig Platz, nichts Bleibendes, zwei am Tag, und Unbenutztes geht weg", async () => {
  const a = await aufbau({ BRIEFKASTEN_ZIFFERN_MB: "0.001", BRIEFKASTEN_ZIFFERN_ALLE_MB: "0.0018", BRIEFKASTEN_RESERVE_MB: "0.0002" });
  try {
    const klaus = await a.neuesFach({ bereich: "akten" }), viel = new Uint8Array(900), lege = (f, n, stand = 0, body = viel) => a.api(`/api/briefkasten/${f.id}/teil/${n.repeat(16)}`, { method: "PUT", fach: f, stand, body });
    await a.api(`/api/briefkasten/${klaus.id}/frei/akten`, { method: "PUT", fach: klaus, body: { ziffern: "2583" } }); const pass = async () => (await raten(a, "2583", "1.1.1.1")).daten.pass;
    const f = { id: hex(16), token: hex(32) }; assert.equal((await a.api("/api/briefkasten/faecher", { method: "POST", body: { pass: await pass(), bereich: "akten", fach: f.id, token: f.token, bleibt: true, besitz: hex(32) } })).daten.fehler, "bleibt");
    const eins = await mitPass(a, await pass()), zwei = await mitPass(a, await pass()); assert.deepEqual([eins.status, zwei.status, (await mitPass(a, await pass())).fehler], [201, 201, "personen"], "zwei am Tag");
    assert.equal((await lege(eins, "aa")).status, 200); assert.equal((await lege(eins, "bb")).status, 507, "je Person"); assert.equal((await lege(zwei, "aa")).status, 200); assert.equal((await lege(zwei, "bb", 0, new Uint8Array(300))).status, 507, "alle zusammen");
    // kleine Teile gehen noch in die Reserve, auch wenn sonst nichts mehr paßt; Ersetzen und Löschen geben sofort Platz frei
    const klein = await lege(eins, "dd", 0, new Uint8Array(150)); assert.equal(klein.status, 200, "die Reserve"); assert.equal((await lege(eins, "aa", (await a.api(`/api/briefkasten/${eins.id}`, { fach: eins })).daten.teile["aa".repeat(16)])).status, 200, "ersetzen zählt nicht doppelt");
    for (const [f, n] of [[eins, "dd"], [zwei, "aa"]]) { const st = (await a.api(`/api/briefkasten/${f.id}`, { fach: f })).daten.teile[n.repeat(16)]; assert.equal((await a.api(`/api/briefkasten/${f.id}/teil/${n.repeat(16)}`, { method: "DELETE", fach: f, stand: st })).status, 200); }
    assert.deepEqual((await Promise.all(["11", "22", "33"].map((n) => lege(zwei, n)))).map((x) => x.status).sort(), [200, 507, 507], "gelöscht ist gleich wieder frei, und gleichzeitig paßt nur eines");
    for (const n of ["aa", "bb", "cc"]) assert.equal((await lege(klaus, n)).status, 200, "Eingeladene haben weiter ihren Platz");
    // eine Tür davor zählt mit und öffnet keinen größeren Platz
    const t = { id: hex(16), token: hex(32) }; assert.equal((await a.api(`/api/briefkasten/${eins.id}/tuer`, { method: "POST", fach: eins, body: { fach: t.id, token: t.token } })).status, 201); assert.equal((await a.api(`/api/briefkasten/tuer/${t.id}/teil/${"cc".repeat(16)}`, { method: "PUT", fach: t, stand: 0, body: viel })).status, 507);
    // eins wird weiter benutzt, zwei nie wieder
    const meta = path.join(a.daten, "briefkasten", crypto.createHash("sha256").update(eins.id).digest("hex"), "meta.json"), m = JSON.parse(fs.readFileSync(meta, "utf8")); fs.writeFileSync(meta, JSON.stringify({ ...m, benutzt: new Date(Date.now() + 3 * 86400000).toISOString() }));
    await a.server.aufraeumen(Date.now() + 13 * 86400000); assert.equal((await a.api(`/api/briefkasten/${zwei.id}`, { fach: zwei })).status, 200);
    await a.server.aufraeumen(Date.now() + 15 * 86400000); assert.equal((await a.api(`/api/briefkasten/${zwei.id}`, { fach: zwei })).status, 410); assert.equal((await a.api(`/api/briefkasten/${eins.id}`, { fach: eins })).status, 200); assert.equal((await a.api(`/api/briefkasten/${klaus.id}`, { fach: klaus })).status, 200);
    assert.equal((await a.api("/api/liste", { token: a.token })).daten.akteCodes.filter((c) => c.ziffern).length, 1);
  } finally { a.zu(); }
});

test("Freischaltcode: läßt sich ein Fehlversuch nicht aufschreiben, ruhen die Ziffern", async () => {
  const a = await aufbau(), offen = fs.promises.open, still = console.error;
  try {
    const klaus = await a.neuesFach({ bereich: "akten" }), p = `/api/briefkasten/${klaus.id}/frei/akten`; await a.api(p, { method: "PUT", fach: klaus, body: { ziffern: "2583" } });
    console.error = () => {}; fs.promises.open = (d, ...r) => String(d).includes("freischalten.json") ? Promise.reject(Object.assign(new Error("voll"), { code: "ENOSPC" })) : offen(d, ...r);
    assert.equal((await raten(a, "3001", "1.1.1.1")).status, 500); assert.equal((await raten(a, "2583", "1.1.1.2")).daten.fehler, "ruht", "auch die richtigen");
    fs.promises.open = offen; assert.equal((await raten(a, "2583", "1.1.1.3")).daten.fehler, "ruht"); await a.api(p, { method: "PUT", fach: klaus, body: { ziffern: "2583" } }); assert.equal((await raten(a, "2583", "1.1.1.4")).status, 200);
  } finally { fs.promises.open = offen; console.error = still; a.zu(); }
});

test("Freischaltcode: ein Fach spricht nur für seine Art von App, auch wenn der Zugang für alles gilt", async () => {
  const a = await aufbau();
  try {
    const besitz = hex(32), frage = async (f, b, method, h = "") => { const r = await a.api(`/api/briefkasten/${f.id}/frei/${b}`, { method, fach: f, body: method === "PUT" ? { ziffern: "2583" } : undefined, headers: h ? { "x-fach-besitz": h } : {} }); return method === "GET" ? r.daten.darf : r.status; };
    const F = { akten: await a.neuesFach({ bereich: "akten" }), liste: await a.neuesFach({ bereich: "kueche" }), buch: await a.neuesFach({ bereich: "kueche", besitz }), alt: await a.neuesFach(), altBesitz: await a.neuesFach({ bleibt: true, besitz }) };
    const aus = {}; for (const [n, f] of Object.entries(F)) for (const b of ["akten", "kueche"]) for (const h of ["", besitz, hex(32)]) for (const m of ["GET", "PUT", "DELETE"]) (aus[`${n} ${b} ${h === besitz ? "mit" : h ? "falsch" : "ohne"}`] ||= []).push(await frage(f, b, m, h));
    const geht = Object.entries(aus).filter(([, x]) => x.some((y) => y === true || y === 200)).map(([k, x]) => (assert.deepEqual(x, [true, 200, 200], k), k)); assert.deepEqual(geht, ["akten akten ohne", "akten akten mit", "akten akten falsch", "buch kueche mit", "altBesitz akten mit", "altBesitz kueche mit"]);
    // alt, aber die Einladung galt nur für eine Art: dann steht sie fest
    const code = K.neuerCode(); await a.api("/api/akte-codes", { method: "POST", token: a.token, body: { kennung: await kennungVon(code), codeHaupt: "QUJD", fuer: ["akten"] } }); const f = { id: hex(16), token: hex(32) }; await a.api("/api/briefkasten/faecher", { method: "POST", body: { kennung: await kennungVon(code), bereich: "akten", fach: f.id, token: f.token } });
    const meta = path.join(a.daten, "briefkasten", crypto.createHash("sha256").update(f.id).digest("hex"), "meta.json"), m = JSON.parse(fs.readFileSync(meta, "utf8")); delete m.bereich; fs.writeFileSync(meta, JSON.stringify(m));
    await a.api("/api/freischalten/akten", { method: "PUT", token: a.token, body: { zugang: m.zugang } }); assert.equal(await frage(f, "akten", "PUT"), 200); assert.equal(await frage(f, "kueche", "GET"), false);
    // sonst mit dem Hauptcode, gleich dort
    const hand = (ziffern, token = a.token) => a.api("/api/freischalten/kueche", { method: "PUT", token, body: { ziffern } }); assert.equal((await hand("6194", "x")).status, 401); assert.equal((await hand("1234")).daten.fehler, "leicht"); assert.equal((await hand("6194")).status, 200); assert.equal((await raten(a, "6194", "1.1.1.1", "/api/briefkasten/frei/kueche")).status, 200);
  } finally { a.zu(); }
});

test("Briefkasten: mehrere Fächer, die zugleich zum ersten Mal fragen, teilen sich eine Summe", async () => {
  const a = await aufbau({ BRIEFKASTEN_ZUGANG_MB: String(2500 / 1024 / 1024), BRIEFKASTEN_RESERVE_MB: "0" });
  try { const f = []; for (let i = 0; i < 8; i++) f.push(await a.neuesFach()); const r = await Promise.all(f.map((x) => a.api(`/api/briefkasten/${x.id}/teil/${TEIL}`, { method: "PUT", fach: x, stand: 0, body: new Uint8Array(1000) }))); assert.deepEqual(r.map((x) => x.status).sort(), [200, 200, 507, 507, 507, 507, 507, 507]); } finally { a.zu(); }
});

// Briefkasten (Klaus 2026-12-29: "Abgleich Handy und Tablet"): two devices of one
// person keep the same household book in step. The server is a dumb shelf: a "Fach"
// holds small encrypted parts, each with a counter ("stand"). Writing needs the
// stand one has read, so nobody overwrites what he has not seen. Contents, names
// and the key never arrive here in the clear.
//
// Pairing: device A opens a room (four digits, five minutes, one guest). A commits
// to its public key first (zusage). The guest fetches that commitment in ONE call and
// sends his own key in the NEXT: whoever sits in between has to fix his numbers before
// he knows the guest's key, so both screens agree only by luck (1 in 10,000). Never
// put the two steps into one call - a server could then try until the numbers match.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { freischaltenBauen } from "./freischalten.mjs";
import { treffenBauen } from "./treffen.mjs";

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const zufall = (n) => crypto.randomBytes(n).toString("hex");
const gleich = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const hex = (s, n) => typeof s === "string" && s.length === n && /^[0-9a-f]+$/.test(s);
const b64 = (s, max) => typeof s === "string" && s.length > 0 && s.length <= max && /^[A-Za-z0-9+/=]+$/.test(s);
const TEILNAME = /^([0-9a-f]{32})\.(\d+)(?:\.(\d+))?\.bin$/;
const RAUM_MS = 5 * 60 * 1000, RAEUME_MAX = 200;

export function briefkastenEinstellungen(env) {
  return {
    herkunft: (env.BRIEFKASTEN_HERKUNFT || "https://localhost http://tauri.localhost https://tauri.localhost app://paket https://lausiklauskn-png.github.io").split(/\s+/).filter(Boolean),
    tage: Number(env.BRIEFKASTEN_TAGE || 400),          // counted from the last use
    teilTage: Number(env.BRIEFKASTEN_TEIL_TAGE || 7),   // every part, counted from its upload; the Fach itself (its pass) stays
    teilTageMax: Number(env.BRIEFKASTEN_TEIL_TAGE_MAX || 15),   // an app may ask for its own number when it opens a Fach (recipes: 15), never for more than this
    teilMax: Number(env.BRIEFKASTEN_TEIL_KB || 4096) * 1024,
    fachMax: Number(env.BRIEFKASTEN_FACH_MB || 600) * 1024 * 1024,
    personenMax: Number(env.BRIEFKASTEN_PERSONEN || 10),   // let in through the four digits, per kind of app
    amTagMax: Number(env.BRIEFKASTEN_PERSONEN_TAG || 2),
    ziffernMax: Number(env.BRIEFKASTEN_ZIFFERN_MB || 300) * 1024 * 1024,             // what one of them may keep here
    ziffernAlleMax: Number(env.BRIEFKASTEN_ZIFFERN_ALLE_MB || 1500) * 1024 * 1024,   // and all of them together
    kleinMax: 256 * 1024,                                                            // small parts (what is where, the household book) still fit when the pictures and letters have filled the place:
    reserve: Number(env.BRIEFKASTEN_RESERVE_MB || 20) * 1024 * 1024,                 // otherwise nobody could report what he has fetched, and nothing would ever be cleared
    ziffernProbeTage: Number(env.BRIEFKASTEN_ZIFFERN_TAGE || 14),                    // opened once and never used again: gone after so many days
    faecherJeZugang: Number(env.BRIEFKASTEN_FAECHER || 30),
    zugangMax: Number(env.BRIEFKASTEN_ZUGANG_MB || 3000) * 1024 * 1024,   // all of one person's Fächer together
    teileMax: 5000,
  };
}

export function briefkastenBauen({ daten, bk, antwort, jsonKoerper, codeLesen, sperre, voll, bereiche, zugaenge, zugangNeu, zugangLoeschen }) {
  const wurzel = path.join(daten, "briefkasten");
  fs.mkdirSync(wurzel, { recursive: true });
  const ordner = (fach) => path.join(wurzel, sha256(fach));   // the id itself is not on the disk
  const raeume = new Map();                                    // number -> room, memory only
  const ketten = new Map();
  // one after the other per Fach: reading the stand and writing must not interleave
  const nacheinander = (k, tun) => {
    const p = (ketten.get(k) || Promise.resolve()).then(tun, tun), still = p.catch(() => {});
    ketten.set(k, still); still.then(() => { if (ketten.get(k) === still) ketten.delete(k); });
    return p;
  };
  // only "not there" means "no such Fach"; a disk error must never look like an ended one
  const metaLesen = async (dir) => { let t; try { t = await fsp.readFile(path.join(dir, "meta.json"), "utf8"); } catch (e) { if (e.code === "ENOENT") return null; throw e; } return JSON.parse(t); };
  // written, flushed, then renamed: a power cut leaves the old file, never an empty new one
  const sicherSchreiben = async (ziel, inhalt, mode) => {
    const tmp = `${ziel}.${zufall(4)}.tmp`;
    try { const h = await fsp.open(tmp, "w", mode); try { await h.writeFile(inhalt); await h.sync(); } finally { await h.close(); } await fsp.rename(tmp, ziel); }
    catch (e) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw e; }
  };
  const frei = freischaltenBauen({ daten, bereiche, personenMax: bk.personenMax, amTagMax: bk.amTagMax, zugaenge, zugangNeu, sicherSchreiben, nacheinander });
  const metaSchreiben = (dir, m) => sicherSchreiben(path.join(dir, "meta.json"), JSON.stringify(m));
  // Ended on purpose: the contents go, a note stays, so the other device can tell "ended" (410) from "lost" (404)
  const beenden = async (dir, m) => { await metaSchreiben(dir, { token: m.token, ...(m.tuer ? { tuer: m.tuer } : {}), ende: new Date().toISOString(), benutzt: new Date().toISOString() }); await fsp.rm(path.join(dir, "teile"), { recursive: true, force: true }); summen.clear(); };
  // the stand is part of the file name: content and counter change in one rename. The third number is the
  // time of the upload (older files without it: the time on the disk). What is too old does not exist any
  // more, even before the hourly tidying takes it away - an hour early, so that the promised days are never exceeded.
  // A Fach that stays ("bleibt": the shared recipe books) keeps its parts until somebody deletes them.
  const teilFrist = (m) => m?.bleibt ? Infinity : Math.min(m?.teilTage || bk.teilTage, bk.teilTageMax) * 86400 * 1000 - 3600 * 1000;   // m: the Fach's note
  const teilZeit = async (dir, f, m) => (m[3] ? Number(m[3]) : (await fsp.stat(path.join(dir, "teile", f)).catch(() => ({ mtimeMs: 0 }))).mtimeMs);
  async function teile(dir, fachMeta) {
    const aus = new Map(), frist = teilFrist(fachMeta);
    for (const f of await fsp.readdir(path.join(dir, "teile")).catch(() => [])) {
      const m = f.match(TEILNAME); if (!m || (await teilZeit(dir, f, m)) + frist <= Date.now()) continue;
      const alt = aus.get(m[1]); if (!alt || Number(m[2]) > alt.stand) aus.set(m[1], { stand: Number(m[2]), datei: path.join(dir, "teile", f) });
    }
    return aus;
  }
  const groesse = async (t) => { let n = 0; for (const x of t.values()) n += (await fsp.stat(x.datei).catch(() => ({ size: 0 }))).size; return n; };
  // A door ("tuer") belongs to a code somebody made up himself: who knows name and code finds behind it the key to
  // his own Fach. Such codes can be guessed, so a door answers only on its own way, where wrong tries are counted;
  // on the ordinary way it does not exist.
  async function mitFach(req, fach, tuer = false) {
    const dir = ordner(fach), m = await metaLesen(dir);
    if (!m || !!m.tuer !== tuer) return { status: 404 };
    if (!gleich(sha256(String(req.headers["x-fach-token"] || "")), m.token)) return { status: 403 };
    if (m.ende) return { status: 410 };
    // read again in its turn: a Fach that was ended meanwhile must not come back to life
    if (Date.now() - Date.parse(m.benutzt) > 86400 * 1000) await nacheinander(fach, async () => { const n = await metaLesen(dir); if (n && !n.ende) await metaSchreiben(dir, { ...n, benutzt: new Date().toISOString() }); });
    return { dir, m };
  }
  // How much one person's Fächer hold together: counted afresh every ten minutes, in between what was added is added.
  const summen = new Map();
  const zugangBytes = async (zugang) => {
    // the counting itself is remembered: several Fächer asking at once must share one sum, not each start its own
    let s = summen.get(zugang);
    if (!s || s.bis <= Date.now()) {
      const neu = { bis: Date.now() + 600 * 1000 };
      neu.fertig = (async () => { let n = 0; for (const x of zugang === "ziffern" ? (await alle()).filter((y) => y.m.ziffern) : await vonZugang(zugang)) n += await groesse(await teile(x.dir, x.m)); neu.n = n; return neu; })();
      neu.fertig.catch(() => { if (summen.get(zugang) === neu) summen.delete(zugang); }); summen.set(zugang, neu); s = neu;
    }
    return s.fertig;
  };
  const summenVon = async (m) => m.ziffern ? [await zugangBytes(m.zugang), await zugangBytes("ziffern")] : [await zugangBytes(m.zugang)];
  const einzeln = async (t) => (await fsp.stat(t.datei).catch(() => ({ size: 0 }))).size;
  const treffen = treffenBauen({ antwort, jsonKoerper, sperre });
  const raumWeg = () => { for (const [n, r] of raeume) if (r.bis <= Date.now()) raeume.delete(n); };
  const raumVon = (fach) => { raumWeg(); return [...raeume.values()].find((r) => r.fach === fach) || null; };

  async function bearbeiten(req, res, ip, url) {
    const o = req.headers.origin; res.setHeader("vary", "origin");
    if (o && bk.herkunft.includes(o)) { res.setHeader("access-control-allow-origin", o); res.setHeader("access-control-expose-headers", "x-stand"); }
    if (req.method === "OPTIONS") {
      if (!o || !bk.herkunft.includes(o)) { res.writeHead(403); return res.end(); }
      res.writeHead(204, { "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS", "access-control-allow-headers": "content-type, x-fach-token, x-fach-besitz, x-gast, x-stand", "access-control-max-age": "600" });
      return res.end();
    }
    const rest = url.slice("/api/briefkasten".length); let m;

    // ── two devices meet over a QR code ──
    if (rest.startsWith("/treffen/")) { if (!(await treffen(req, res, ip, rest))) antwort(res, 404, { fehler: "weg" }); return; }

    // ── the four digits that stand in for an invitation ──
    if ((m = rest.match(/^\/frei\/([a-z]+)$/)) && bereiche.includes(m[1]) && req.method === "POST") {
      const schl = "frei:" + ip; if (sperre.gesperrt(schl)) return antwort(res, 429, { fehler: "gesperrt" });
      const b = await jsonKoerper(req); if (!/^\d{4}$/.test(String(b.ziffern ?? ""))) return antwort(res, 400, { fehler: "vier_ziffern" });
      const { status, ...aus } = await frei.pruefen(m[1], String(b.ziffern)); if (status === 403) sperre.fehler(schl);
      return antwort(res, status, aus);
    }

    if (rest === "/faecher" && req.method === "POST") {
      if (sperre.gesperrt(ip)) return antwort(res, 429, { fehler: "gesperrt" });
      const b = await jsonKoerper(req), mitPass = b.pass !== undefined, c = mitPass ? null : await codeLesen(b.kennung);
      if (mitPass) { if (!frei.passGilt(b.pass, b.bereich)) return antwort(res, 403, { fehler: "pass" }); }
      else if (!c || c.art !== "akte" || c.status !== "offen") { sperre.fehler(ip); return antwort(res, 403, { fehler: "code" }); }
      // Klaus 2026-12-29: whoever is let in for the recipes is not let in for the files (akten). Older accesses have no such list and open everything.
      if (Array.isArray(c?.fuer) && !c.fuer.includes(b.bereich)) return antwort(res, 403, { fehler: "bereich" });
      if (!hex(b.fach, 32) || !hex(b.token, 64)) return antwort(res, 400, { fehler: "fach" });
      const tage = b.teilTage;   // left out: the usual number
      if (tage !== undefined && !(Number.isInteger(tage) && tage >= 1 && tage <= bk.teilTageMax)) return antwort(res, 400, { fehler: "tage" });
      // One that stays is used by several people. Everybody who may read may also write, but only
      // who opened it (besitz) may end it for all.
      if (b.besitz !== undefined && !hex(b.besitz, 64)) return antwort(res, 400, { fehler: "besitz" });   // also without `bleibt`: proves the owner where guests share the Fach
      const bleibt = b.bleibt === true; if (bleibt && mitPass) return antwort(res, 403, { fehler: "bleibt" }); if (bleibt && (!hex(b.besitz, 64) || tage !== undefined)) return antwort(res, 400, { fehler: "besitz" });
      if (voll()) return antwort(res, 507, { fehler: "voll" });
      return nacheinander("zugang", async () => {
        const dir = ordner(b.fach);
        if (fs.existsSync(dir)) return antwort(res, 409, { fehler: "doppelt" });
        if (mitPass && !frei.passGilt(b.pass, b.bereich)) return antwort(res, 403, { fehler: "pass" });   // digits changed meanwhile
        const kh = mitPass ? await frei.einloesen(b.pass, b.bereich) : c.kh; if (!kh) return antwort(res, 409, { fehler: "personen" });
        const zugang = kh.slice(0, 16);
        if ((await vonZugang(zugang)).length >= bk.faecherJeZugang) return antwort(res, 409, { fehler: "zu_viele" });
        await fsp.mkdir(path.join(dir, "teile"), { recursive: true });
        const jetzt = new Date().toISOString(); await metaSchreiben(dir, { token: sha256(b.token), zugang, ...(bereiche.includes(b.bereich) ? { bereich: b.bereich } : {}), ...(mitPass ? { ziffern: true } : {}), ...(tage ? { teilTage: tage } : {}), ...(bleibt ? { bleibt } : {}), ...(b.besitz ? { besitz: sha256(b.besitz) } : {}), erstellt: jetzt, benutzt: jetzt });
        antwort(res, 201, bleibt ? { ok: true, bleibt } : { ok: true, tage: bk.tage, teilTage: tage || bk.teilTage });
      });
    }

    // ── the guest: knows only the four digits ──
    if ((m = rest.match(/^\/raum\/(\d{4})$/))) {
      const schl = "raum:" + ip; raumWeg(); const r = raeume.get(m[1]);
      if (req.method === "POST") {
        if (sperre.gesperrt(schl)) return antwort(res, 429, { fehler: "gesperrt" });
        await jsonKoerper(req);
        if (!r || r.gast) { sperre.fehler(schl); return antwort(res, 404, { fehler: "raum" }); }
        r.gast = zufall(16);
        return antwort(res, 200, { gast: r.gast, zusage: r.zusage });
      }
      if (!r || !r.gast || !gleich(r.gast, String(req.headers["x-gast"] || ""))) return antwort(res, 404, { fehler: "raum" });
      if (req.method === "PUT") {   // his key, once, after he holds the commitment
        const b = await jsonKoerper(req); if (!b64(b.pk, 200)) return antwort(res, 400, { fehler: "pk" });
        if (r.pkGast) return antwort(res, 409, { fehler: "offen" });
        r.pkGast = b.pk; return antwort(res, 200, { ok: true });
      }
      if (req.method === "GET") return antwort(res, 200, { pk: r.pk || null, zufall: r.zufall || null, paket: r.paket || null });
      if (req.method === "DELETE") { raeume.delete(m[1]); return antwort(res, 200, { ok: true }); }
      return antwort(res, 405, {});
    }

    if (!(m = rest.match(/^(\/tuer)?\/([0-9a-f]{32})(\/.*)?$/))) return antwort(res, 404, { fehler: "weg" });
    const tuer = !!m[1], fach = m[2], unter = m[3] || "", versuch = "tuer:" + ip;
    if (tuer && sperre.gesperrt(versuch)) return antwort(res, 429, { fehler: "gesperrt" });
    const f = await mitFach(req, fach, tuer); if (tuer && f.status) sperre.fehler(versuch);
    if (f.status) return antwort(res, f.status, { fehler: { 403: "token", 404: "fach", 410: "beendet" }[f.status] });

    if (!unter && req.method === "GET") return antwort(res, 200, { ...(f.m.ziffern ? { platz: bk.ziffernMax } : {}), teile: Object.fromEntries([...(await teile(f.dir, f.m))].map(([n, t]) => [n, t.stand])) });
    if (!unter && req.method === "DELETE" && f.m.bleibt && !gleich(sha256(String(req.headers["x-fach-besitz"] || "")), f.m.besitz)) return antwort(res, 403, { fehler: "besitz" });
    if (!unter && req.method === "DELETE") return nacheinander(fach, async () => {
      for (const [n, r] of raeume) if (r.fach === fach) raeume.delete(n);
      await beenden(f.dir, f.m); if (!tuer) for (const x of await alle()) if (x.m.tuer === sha256(fach)) await beenden(x.dir, x.m);
      antwort(res, 200, { ok: true });
    });

    // Who has a Fach may put a door in front of it, under the same access.
    if (unter === "/tuer" && !tuer && req.method === "POST") {
      const b = await jsonKoerper(req);
      if (!hex(b.fach, 32) || !hex(b.token, 64)) return antwort(res, 400, { fehler: "fach" });
      return nacheinander("zugang", async () => {
        const dir = ordner(b.fach); if (fs.existsSync(dir)) return antwort(res, 409, { fehler: "doppelt" });
        if ((await vonZugang(f.m.zugang)).length >= bk.faecherJeZugang) return antwort(res, 409, { fehler: "zu_viele" });
        await fsp.mkdir(path.join(dir, "teile"), { recursive: true });
        const jetzt = new Date().toISOString(); await metaSchreiben(dir, { token: sha256(b.token), zugang: f.m.zugang, tuer: sha256(fach),   /* whose door it is: it ends together with its Fach */ ...(f.m.teilTage ? { teilTage: f.m.teilTage } : {}), ...(f.m.ziffern ? { ziffern: true } : {}), erstellt: jetzt, benutzt: jetzt });
        antwort(res, 201, { ok: true });
      });
    }

    // The digits belong to the access that set them first; a door is no way to them.
    if (!tuer && (m = unter.match(/^\/frei\/([a-z]+)$/)) && bereiche.includes(m[1])) {
      // Guests of a shared book or list hold the same Fach as its owner. In the kitchen apps there are such
      // guests, so there only the owner's secret counts; elsewhere it counts where the Fach has one.
      // And a Fach speaks only for its own kind of app: a guest of the shopping list must not reach the digits for
      // the files. Older ones carry no note; then the invitation tells it, if it was for one kind only.
      const art = f.m.bereich || await frei.artVon(f.m.zugang), fremd = art ? art !== m[1] : !f.m.besitz;
      if (fremd || (f.m.besitz || m[1] === "kueche") && !(f.m.besitz && gleich(sha256(String(req.headers["x-fach-besitz"] || "")), f.m.besitz))) return req.method === "GET" ? antwort(res, 200, { gesetzt: (await frei.lage(m[1], f.m.zugang)).gesetzt, darf: false }) : antwort(res, 403, { fehler: "besitzer" });
      if (req.method === "GET") return antwort(res, 200, await frei.lage(m[1], f.m.zugang));
      if (req.method !== "PUT" && req.method !== "DELETE") return antwort(res, 405, {});
      const { status, ...aus } = req.method === "PUT" ? await frei.setzen(m[1], f.m.zugang, (await jsonKoerper(req)).ziffern) : await frei.loeschen(m[1], f.m.zugang);
      return antwort(res, status, status === 200 ? { ok: true } : aus);
    }

    if (unter === "/raum") {
      const r = raumVon(fach);
      if (req.method === "POST") {
        const b = await jsonKoerper(req);
        if (!hex(b.zusage, 64)) return antwort(res, 400, { fehler: "zusage" });
        for (const [n, x] of raeume) if (x.fach === fach) raeume.delete(n);
        if (raeume.size >= RAEUME_MAX) return antwort(res, 503, { fehler: "belegt" });
        let nr; do nr = String(crypto.randomInt(0, 10000)).padStart(4, "0"); while (raeume.has(nr));
        raeume.set(nr, { fach, zusage: b.zusage, bis: Date.now() + RAUM_MS });
        return antwort(res, 201, { nummer: nr, sekunden: RAUM_MS / 1000 });
      }
      if (!r) return antwort(res, 404, { fehler: "raum" });
      if (req.method === "GET") return antwort(res, 200, { pk: r.pkGast || null });
      if (req.method === "PUT") {
        const b = await jsonKoerper(req);
        if (!r.pkGast) return antwort(res, 409, { fehler: "gast" });
        if (b.pk !== undefined) {   // open the commitment, once
          if (r.pk) return antwort(res, 409, { fehler: "offen" });
          if (!b64(b.pk, 200) || !hex(b.zufall, 64)) return antwort(res, 400, { fehler: "pk" });
          r.pk = b.pk; r.zufall = b.zufall;
        } else { if (!r.pk || !b64(b.paket, 2000)) return antwort(res, 400, { fehler: "paket" }); r.paket = b.paket; }
        return antwort(res, 200, { ok: true });
      }
      if (req.method === "DELETE") { for (const [n, x] of raeume) if (x === r) raeume.delete(n); return antwort(res, 200, { ok: true }); }
      return antwort(res, 405, {});
    }

    if (!(m = unter.match(/^\/teil\/([0-9a-f]{32})$/))) return antwort(res, 404, { fehler: "weg" });
    const name = m[1];
    if (req.method === "GET") {
      const t = (await teile(f.dir, f.m)).get(name), daten2 = t && await fsp.readFile(t.datei).catch(() => null);
      if (!daten2) return antwort(res, 404, { fehler: "teil" });
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": daten2.length, "cache-control": "no-store", "x-stand": String(t.stand) });
      return res.end(daten2);
    }
    // The kitchen apps keep each picture as a part of its own; one that no recipe needs any more
    // may go. Only with the stand one has read, like writing.
    if (req.method === "DELETE") return nacheinander(fach, async () => {
      const da = (await teile(f.dir, f.m)).get(name); if (!da) return antwort(res, 200, { ok: true });
      if (String(da.stand) !== String(req.headers["x-stand"])) return antwort(res, 409, { fehler: "stand", stand: da.stand });
      const n = await einzeln(da), summen2 = await summenVon(f.m); await fsp.rm(da.datei, { force: true }); for (const s of summen2) s.n -= n; antwort(res, 200, { ok: true });
    });
    if (req.method !== "PUT") return antwort(res, 405, {});
    const stuecke = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > bk.teilMax) return antwort(res, 413, { fehler: "zu_gross", max: bk.teilMax }, { connection: "close" }); stuecke.push(c); }
    if (n < 28) return antwort(res, 400, { fehler: "teilgroesse" });
    const erwartet = Number(req.headers["x-stand"]); if (!Number.isInteger(erwartet) || erwartet < 0) return antwort(res, 400, { fehler: "stand" });
    return nacheinander(fach, async () => {
      const m = await metaLesen(f.dir); if (!m || m.ende) return antwort(res, m ? 410 : 404, { fehler: m ? "beendet" : "fach" });   // ended meanwhile
      const alle = await teile(f.dir, m), da = alle.get(name), stand = da ? da.stand : 0;
      if (stand !== erwartet) return antwort(res, 409, { fehler: "stand", stand });
      if (!da && alle.size >= bk.teileMax) return antwort(res, 507, { fehler: "voll" });
      const s = await summenVon(m), alt = da ? await einzeln(da) : 0, hier = await groesse(alle), mehr = n - alt, extra = n <= bk.kleinMax ? bk.reserve : 0;
      if (voll() || hier + mehr > bk.fachMax || s[0].n + mehr > (m.ziffern ? bk.ziffernMax : bk.zugangMax) + extra || (s[1] && s[1].n + mehr > bk.ziffernAlleMax + extra)) return antwort(res, 507, { fehler: "voll" });
      for (const x of s) x.n += mehr;   // taken before writing, in the same breath as the check: two uploads at once must not both fit into the last place
      // A new part starts at the clock, not at 1: if an old one was removed meanwhile, a device that
      // still remembers its counter must not mistake the new one for the one it has already read.
      const neu = da ? stand + 1 : Date.now();
      try { await sicherSchreiben(path.join(f.dir, "teile", `${name}.${neu}.${Date.now()}.bin`), Buffer.concat(stuecke)); } catch (e) { for (const x of s) x.n -= mehr; throw e; }
      if (da) await fsp.rm(da.datei, { force: true });
      antwort(res, 200, { stand: neu });
    });
  }

  async function alle() {
    const aus = [];
    for (const d of await fsp.readdir(wurzel).catch(() => [])) { const dir = path.join(wurzel, d), m = await metaLesen(dir).catch(() => null); if (m) aus.push({ dir, m }); }
    return aus;
  }
  const vonZugang = async (zugang) => (await alle()).filter((x) => x.m.zugang === zugang);
  return {
    bearbeiten,
    uebersicht: async (zugang) => { const l = await vonZugang(zugang); let bytes = 0; for (const x of l) bytes += await groesse(await teile(x.dir, x.m)); return { faecher: l.filter((x) => !x.m.tuer).length, bleiben: l.filter((x) => x.m.bleibt && !x.m.ende).length, bytes }; },
    frei: { uebersicht: frei.uebersicht, loeschen: (b) => frei.loeschen(b), bestimmen: frei.bestimmen, zugangWeg: frei.zugangWeg, vonHand: frei.vonHand },
    widerrufen: async (zugang) => { for (const x of await vonZugang(zugang)) await beenden(x.dir, x.m); },
    aufraeumen: async (jetzt) => {
      let weg = 0;
      // Let in through the digits and never seen again after the first day: the place is given back.
      for (const c of await zugaenge()) if (c.ziffern && Date.parse(c.erstellt) + bk.ziffernProbeTage * 86400 * 1000 <= jetzt) {
        const l = (await vonZugang(c.kh.slice(0, 16))).filter((x) => !x.m.ende);
        if (l.every((x) => Date.parse(x.m.benutzt) - Date.parse(c.erstellt) < 86400 * 1000)) { for (const x of l) await beenden(x.dir, x.m); await zugangLoeschen(c.kh); weg++; }
      }
      for (const x of await alle()) {
        const da = await teile(x.dir, x.m);
        if (!(x.m.bleibt && !x.m.ende) && Date.parse(x.m.benutzt) + bk.tage * 86400 * 1000 <= jetzt) { await fsp.rm(x.dir, { recursive: true, force: true }); weg++; continue; }
        for (const f of await fsp.readdir(path.join(x.dir, "teile")).catch(() => [])) {   // also what a power cut left half written
          const p = path.join(x.dir, "teile", f), name = f.match(TEILNAME), rest = !name || (da.has(name[1]) && da.get(name[1]).datei !== p);   // rest: half written, or replaced by a newer one
          if ((await teilZeit(x.dir, f, name || [])) + (rest ? Math.min(teilFrist(x.m), 86400 * 1000) : teilFrist(x.m)) <= jetzt) await fsp.rm(p, { force: true });
        }
      }
      return weg;
    },
  };
}

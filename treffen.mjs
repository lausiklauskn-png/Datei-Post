// Treffpunkt (Klaus 2027-01-01: connect devices by scanning a QR code): two devices of one person meet for a few
// minutes to hand over a connection. One shows a picture with a random key, the other scans it; the name of the
// meeting and the key for everything said there both come out of that picture. The server sees neither the key nor
// one readable word, keeps nothing on the disk and forgets the meeting after ten minutes, or when one of them ends it.
//
// Nobody needs an access to open one: a new computer has none yet. What keeps it harmless: small, few, short-lived,
// and nothing that is stored can be reached from here.
import crypto from "node:crypto";

const DAUER = 10 * 60 * 1000, MAX = 300, JE_IP = 20, PAKET = 12 * 1024, PAKETE = 8;
const gleich = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

export function treffenBauen({ antwort, jsonKoerper, sperre, jetzt = Date.now }) {
  const alle = new Map();   // name -> { bis, ip, a, b, sagt: { a: [], b: [] } }, memory only
  const raeumen = () => { for (const [k, t] of alle) if (t.bis <= jetzt()) alle.delete(k); };

  return async function treffen(req, res, ip, rest) {
    const m = rest.match(/^\/treffen\/([0-9a-f]{32})(?:\/(dazu|sagen))?$/); if (!m) return false;
    raeumen(); const [, name, was] = m, t = alle.get(name), raten = "treffen:" + ip;
    const sag = (code, obj) => { antwort(res, code, obj); return true; };
    if (!was && req.method === "POST") {   // the one who shows the picture
      await jsonKoerper(req, 1024); if (alle.has(name)) return sag(409, { fehler: "doppelt" });
      if (alle.size >= MAX || [...alle.values()].filter((x) => x.ip === ip).length >= JE_IP) return sag(429, { fehler: "viele" });
      const a = crypto.randomBytes(16).toString("hex"); alle.set(name, { bis: jetzt() + DAUER, ip, a, b: "", sagt: { a: [], b: [] } });
      return sag(201, { ausweis: a, sekunden: DAUER / 1000 });
    }
    if (was === "dazu" && req.method === "POST") {   // the one who scanned it: exactly one, ever
      if (sperre.gesperrt(raten)) return sag(429, { fehler: "gesperrt" });
      await jsonKoerper(req, 1024); const x = alle.get(name); if (!x) { sperre.fehler(raten); return sag(404, { fehler: "vorbei" }); }
      if (x.b) return sag(409, { fehler: "benutzt" });
      x.b = crypto.randomBytes(16).toString("hex"); return sag(200, { ausweis: x.b, sekunden: Math.max(1, Math.round((x.bis - jetzt()) / 1000)) });
    }
    const aus = String(req.headers["x-gast"] || ""), seite = t && (gleich(aus, t.a) ? "a" : t.b && gleich(aus, t.b) ? "b" : "");
    if (!seite) return sag(404, { fehler: "vorbei" });   // wrong pass and "over" look the same
    if (!was && req.method === "GET") return sag(200, { da: !!t.b, sagt: t.sagt[seite === "a" ? "b" : "a"] });
    if (!was && req.method === "DELETE") { alle.delete(name); return sag(200, { ok: true }); }
    if (was === "sagen" && req.method === "POST") {
      const b = await jsonKoerper(req, PAKET + 1024); if (typeof b.paket !== "string" || !b.paket || b.paket.length > PAKET || !/^[A-Za-z0-9+/=]+$/.test(b.paket)) return sag(400, { fehler: "paket" });
      if (b.nr !== t.sagt[seite].length) return sag(b.nr < t.sagt[seite].length && t.sagt[seite][b.nr] === b.paket ? 200 : 409, { fehler: "reihe" });   // the same once more: the answer got lost on the way
      if (t.sagt[seite].length >= PAKETE) return sag(409, { fehler: "viele" });
      t.sagt[seite].push(b.paket); return sag(200, { ok: true });
    }
    return sag(405, {});
  };
}

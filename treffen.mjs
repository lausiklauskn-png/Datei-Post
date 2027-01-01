// Treffpunkt (Klaus 2027-01-01: connect devices by scanning a QR code): two devices of one person meet for a few
// minutes to hand over a connection. One shows a picture with a random key, the other scans it; the name of the
// meeting and the key for everything said there both come out of that picture. The server sees neither the key nor
// one readable word, keeps nothing on the disk and forgets the meeting after ten minutes, or when one of them ends it. A picture nobody
// scans is forgotten after three.
//
// Nobody needs an access to open one: a new computer has none yet. What keeps it harmless: small, few, short-lived,
// and nothing that is stored can be reached from here.
import crypto from "node:crypto";

const OFFEN = 3 * 60 * 1000, DAUER = 10 * 60 * 1000, MAX = 300, JE_IP = 5, PAKET = 12 * 1024, PAKETE = 8;
const gleich = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** One household is one address: with IPv6 every device has its own, and one line holds a whole /64. */
export function adresse(ip) {
  const s = String(ip || ""), v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s); if (v4 || !s.includes(":")) return v4 ? v4[1] : s;
  const [vorn, hinten] = s.split("%")[0].toLowerCase().split("::"), a = vorn ? vorn.split(":") : [], b = hinten ? hinten.split(":") : [], voll = hinten === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return voll.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

export function treffenBauen({ antwort, jsonKoerper, sperre, jetzt = Date.now }) {
  const alle = new Map();   // name -> { bis, ip, a, b, sagt: { a: [], b: [] } }, memory only
  const raeumen = () => { for (const [k, t] of alle) if (t.bis <= jetzt()) alle.delete(k); };
  // Forgotten on time, also when nobody asks any more. ONE timer for all, set to the next one that ends: a timer per
  // meeting stayed behind when the meeting was over and filled the memory. It never keeps the process alive.
  let uhr = null, faellig = 0;
  const spaeter = () => {
    const naechstes = Math.min(...[...alle.values()].map((t) => t.bis)); if (!alle.size || (uhr && faellig <= naechstes)) return;
    clearTimeout(uhr); faellig = naechstes; uhr = setTimeout(() => { uhr = null; raeumen(); spaeter(); }, Math.max(50, naechstes - jetzt() + 50)); uhr.unref?.();
  };

  async function treffen(req, res, vonWo, rest) {
    const ip = adresse(vonWo);
    const m = rest.match(/^\/treffen\/([0-9a-f]{32})(?:\/(dazu|sagen))?$/); if (!m) return false;
    raeumen(); const [, name, was] = m, t = alle.get(name), raten = "treffen:" + ip;
    const sag = (code, obj) => { antwort(res, code, obj); return true; };
    if (!was && req.method === "POST") {   // the one who shows the picture
      await jsonKoerper(req, 1024); if (alle.has(name)) return sag(409, { fehler: "doppelt" });
      if (alle.size >= MAX || [...alle.values()].filter((x) => x.ip === ip).length >= JE_IP) return sag(429, { fehler: "viele" });
      const a = crypto.randomBytes(16).toString("hex"); alle.set(name, { bis: jetzt() + OFFEN, ip, a, b: "", sagt: { a: [], b: [] } }); spaeter();
      return sag(201, { ausweis: a, sekunden: OFFEN / 1000 });
    }
    if (was === "dazu" && req.method === "POST") {   // the one who scanned it: exactly one, ever
      if (sperre.gesperrt(raten)) return sag(429, { fehler: "gesperrt" });
      await jsonKoerper(req, 1024); const x = alle.get(name); if (!x) { sperre.fehler(raten); return sag(404, { fehler: "vorbei" }); }
      if (x.b) return sag(409, { fehler: "benutzt" });
      x.b = crypto.randomBytes(16).toString("hex"); x.bis = jetzt() + DAUER; spaeter(); return sag(200, { ausweis: x.b, sekunden: DAUER / 1000 });
    }
    const aus = String(req.headers["x-gast"] || ""), seite = t && (gleich(aus, t.a) ? "a" : t.b && gleich(aus, t.b) ? "b" : "");
    if (!seite) return sag(404, { fehler: "vorbei" });   // wrong pass and "over" look the same
    if (!was && req.method === "GET") return sag(200, { da: !!t.b, sagt: t.sagt[seite === "a" ? "b" : "a"] });
    if (!was && req.method === "DELETE") { alle.delete(name); return sag(200, { ok: true }); }
    if (was === "sagen" && req.method === "POST") {
      const b = await jsonKoerper(req, PAKET + 1024); if (alle.get(name) !== t) return sag(404, { fehler: "vorbei" });   // ended while this was on its way
      if (typeof b?.paket !== "string" || !b.paket || b.paket.length > PAKET || !/^[A-Za-z0-9+/=]+$/.test(b.paket)) return sag(400, { fehler: "paket" });
      if (b.nr !== t.sagt[seite].length) return sag(b.nr < t.sagt[seite].length && t.sagt[seite][b.nr] === b.paket ? 200 : 409, { fehler: "reihe" });   // the same once more: the answer got lost on the way
      if (t.sagt[seite].length >= PAKETE) return sag(409, { fehler: "viele" });
      t.sagt[seite].push(b.paket); return sag(200, { ok: true });
    }
    return sag(405, {});
  }
  treffen.zahl = () => alle.size;   // for the probe
  return treffen;
}

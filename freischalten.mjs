// Freischaltcode (Klaus 2026-12-30: "dann kommt ein Code, ein 4-stelliger … und dann komme ich auf die
// vorausgefüllte Seite. Und dann gebe ich meinem Freund genauso"): four digits stand in for an invitation.
// They never open anything that is stored - whoever knows them may put up a Fach of his OWN, under an access
// of his own. Four digits are only 10,000 possibilities, so wrong tries count for the whole server, not per
// address: after FALSCH_MAX within FRIST the digits rest until the owner sets them again or the time is over.
//
// Owner is the access that sets them first; only it may change them. An access that itself came in through the
// digits never may: a friend who was let in must not change them for everybody.
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const FALSCH_MAX = 50, FRIST = 30 * 86400 * 1000, PASS_MS = 60 * 60 * 1000, PAESSE_MAX = 200;
const LEICHT = /^(\d)\1{3}$|^(0123|1234|2345|3456|4567|5678|6789|9876|8765|7654|6543|5432|4321|3210)$/;
const scrypt = (s, salz) => new Promise((ja, nein) => crypto.scrypt(s, salz, 32, (e, k) => (e ? nein(e) : ja(k))));

export function freischaltenBauen({ daten, bereiche, personenMax = 10, zugaenge, zugangNeu, sicherSchreiben, nacheinander }) {
  const datei = path.join(daten, "freischalten.json");
  const paesse = new Map();   // pass -> { bereich, bis }, memory only
  // only "not there" means "none set"; a disk error must not look like it, or the next one could become the owner
  const lesen = async () => { let t; try { t = await fsp.readFile(datei, "utf8"); } catch (e) { if (e.code === "ENOENT") return {}; throw e; } return JSON.parse(t); };
  const schreiben = (d) => sicherSchreiben(datei, JSON.stringify(d));
  const allein = (tun) => nacheinander("freischalten", tun);
  const falsche = (x) => (x.falsch || []).filter((t) => t > Date.now() - FRIST);
  const ruht = (x) => falsche(x).length >= FALSCH_MAX;
  const darf = (c, bereich) => !!c && c.art === "akte" && c.status === "offen" && !c.ziffern && (!Array.isArray(c.fuer) || c.fuer.includes(bereich));
  const ueberZiffern = async (bereich) => (await zugaenge()).filter((c) => c.ziffern && c.status === "offen" && c.fuer?.includes(bereich));

  return {
    /** The digits, from somebody who has nothing yet. Right: a pass for one Fach, valid for an hour. */
    pruefen: (bereich, ziffern) => allein(async () => {
      const d = await lesen(), x = d[bereich];
      if (!x) return { status: 404, fehler: "kein_freischaltcode" };
      if (ruht(x)) return { status: 423, fehler: "ruht" };
      if (!crypto.timingSafeEqual(await scrypt(ziffern, x.salz), Buffer.from(x.hash, "hex"))) {
        x.falsch = [...falsche(x), Date.now()]; await schreiben(d); return { status: 403, fehler: "ziffern" };
      }
      for (const [p, y] of paesse) if (y.bis <= Date.now()) paesse.delete(p);
      if (paesse.size >= PAESSE_MAX) paesse.delete(paesse.keys().next().value);
      const pass = crypto.randomBytes(32).toString("hex"); paesse.set(pass, { bereich, bis: Date.now() + PASS_MS });
      return { status: 200, pass };
    }),
    /** Is this pass good for this kind of app? It is used up by `einloesen`. */
    passGilt: (pass, bereich) => { const p = typeof pass === "string" && paesse.get(pass); return !!p && p.bis > Date.now() && p.bereich === bereich; },
    /** A pass becomes an access of its own. Null: too many people came in this way already. */
    einloesen: async (pass, bereich) => { if ((await ueberZiffern(bereich)).length >= personenMax) return null; const z = await zugangNeu(bereich); paesse.delete(pass); return z; },

    /** What a connected device may know about the digits. */
    lage: async (bereich, zugang) => { const x = (await lesen())[bereich], c = (await zugaenge()).find((y) => y.kh.slice(0, 16) === zugang); const mein = darf(c, bereich) && (!x || x.zugang === zugang); return { gesetzt: !!x, darf: mein, ...(mein && x ? { ruht: ruht(x), personen: (await ueberZiffern(bereich)).length } : {}) }; },
    setzen: (bereich, zugang, ziffern) => allein(async () => {
      if (!/^\d{4}$/.test(String(ziffern ?? "")) ) return { status: 400, fehler: "vier_ziffern" };
      if (LEICHT.test(ziffern)) return { status: 400, fehler: "leicht" };
      const d = await lesen(), x = d[bereich], c = (await zugaenge()).find((y) => y.kh.slice(0, 16) === zugang);
      if (!darf(c, bereich) || (x && x.zugang !== zugang)) return { status: 403, fehler: "besitzer" };
      const salz = crypto.randomBytes(16).toString("hex");
      d[bereich] = { salz, hash: (await scrypt(ziffern, salz)).toString("hex"), zugang, gesetzt: new Date().toISOString() };
      await schreiben(d); for (const [p, y] of paesse) if (y.bereich === bereich) paesse.delete(p);
      return { status: 200 };
    }),
    loeschen: (bereich, zugang) => allein(async () => {
      const d = await lesen(), x = d[bereich]; if (!x) return { status: 200 };
      if (zugang !== undefined && x.zugang !== zugang) return { status: 403, fehler: "besitzer" };   // undefined: with the main code
      delete d[bereich]; await schreiben(d); for (const [p, y] of paesse) if (y.bereich === bereich) paesse.delete(p); return { status: 200 };
    }),
    /** The owner's access was withdrawn: his digits go with it. */
    zugangWeg: (zugang) => allein(async () => { const d = await lesen(); let da = false; for (const b of Object.keys(d)) if (d[b].zugang === zugang) { delete d[b]; da = true; for (const [p, y] of paesse) if (y.bereich === b) paesse.delete(p); } if (da) await schreiben(d); }),
    uebersicht: async () => { const d = await lesen(); return Object.fromEntries(bereiche.filter((b) => d[b]).map((b) => [b, { gesetzt: d[b].gesetzt, ruht: ruht(d[b]) }])); },
  };
}

// Freischaltcode (Klaus 2026-12-30: "dann kommt ein Code, ein 4-stelliger … und dann komme ich auf die
// vorausgefüllte Seite. Und dann gebe ich meinem Freund genauso"): four digits stand in for an invitation.
// They never open anything that is stored - whoever knows them may put up a Fach of his OWN, under an access
// of his own. Four digits are only 10,000 possibilities, so wrong tries count for the whole server, not per
// address: after FALSCH_MAX within FRIST the digits rest until the owner sets them again or the time is over.
//
// Owner is the oldest invited access of this kind, or the one chosen with the main code; only it may set them.
// An access that itself came in through the digits never may. If the owner is withdrawn nobody follows by
// himself: the next one has to be chosen with the main code (findings of an independent review, 2026-12-30).
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const FALSCH_MAX = 50, FRIST = 30 * 86400 * 1000, PASS_MS = 60 * 60 * 1000, PAESSE_MAX = 200;
// what people try first: the same digit, runs, pairs, years, the middle column of the keypad
const LEICHT = /^(\d)\1{3}$|^(\d\d)\2$|^(19|20)\d\d$|^(0123|1234|2345|3456|4567|5678|6789|7890|9876|8765|7654|6543|5432|4321|3210|0987|2580|0852|1470|0741|3690|0963|1379|1397|7139|9731)$/;
const scrypt = (s, salz) => new Promise((ja, nein) => crypto.scrypt(s, salz, 32, (e, k) => (e ? nein(e) : ja(k))));

export function freischaltenBauen({ daten, bereiche, personenMax = 10, amTagMax = 2, zugaenge, zugangNeu, sicherSchreiben, nacheinander }) {
  const datei = path.join(daten, "freischalten.json");
  const paesse = new Map();   // pass -> { bereich, bis, kh? }, memory only; kh: the access it became
  // only "not there" means "none set"; a disk error must not look like it, or the next one could become the owner
  const lesen = async () => { let t; try { t = await fsp.readFile(datei, "utf8"); } catch (e) { if (e.code === "ENOENT") return {}; throw e; } return JSON.parse(t); };
  const schreiben = (d) => sicherSchreiben(datei, JSON.stringify(d), 0o600);
  const ungezaehlt = new Set();   // a wrong try could not be written down (full disk): then the digits rest, or guessing would be free
  const allein = (tun) => nacheinander("freischalten", tun);
  const falsche = (x) => (x.falsch || []).filter((t) => t > Date.now() - FRIST);
  const ruht = (x, bereich) => ungezaehlt.has(bereich) || falsche(x).length >= FALSCH_MAX;
  const darf = (c, bereich) => !!c && c.art === "akte" && c.status === "offen" && !c.ziffern && (!Array.isArray(c.fuer) || c.fuer.includes(bereich));
  // d.besitzer[bereich]: the access that may set the digits; "" = nobody until one is chosen; left out = the oldest
  const besitzer = async (d, bereich) => { const l = (await zugaenge()).filter((c) => darf(c, bereich)), w = d.besitzer?.[bereich]; return w !== undefined ? w && l.some((c) => c.kh.slice(0, 16) === w) ? w : "" : l.sort((a, b) => a.erstellt.localeCompare(b.erstellt) || a.kh.localeCompare(b.kh))[0]?.kh.slice(0, 16) || ""; };
  const passWeg = (bereich) => { for (const [p, y] of paesse) if (y.bereich === bereich) paesse.delete(p); };
  const ueberZiffern = async (bereich) => (await zugaenge()).filter((c) => c.ziffern && c.status === "offen" && c.fuer?.includes(bereich));

  const selbst = {
    /** The digits, from somebody who has nothing yet. Right: a pass for one access, valid for an hour. */
    pruefen: (bereich, ziffern) => allein(async () => {
      const d = await lesen(), x = d[bereich];
      if (!x) return { status: 404, fehler: "kein_freischaltcode" };
      if (ruht(x, bereich)) return { status: 423, fehler: "ruht" };
      if (!crypto.timingSafeEqual(await scrypt(ziffern, x.salz), Buffer.from(x.hash, "hex"))) {
        x.falsch = [...falsche(x), Date.now()]; try { await schreiben(d); } catch (e) { ungezaehlt.add(bereich); throw e; } return { status: 403, fehler: "ziffern" };
      }
      for (const [p, y] of paesse) if (y.bis <= Date.now()) paesse.delete(p);
      if (paesse.size >= PAESSE_MAX) paesse.delete(paesse.keys().next().value);
      const pass = crypto.randomBytes(32).toString("hex"); paesse.set(pass, { bereich, bis: Date.now() + PASS_MS });
      return { status: 200, pass };
    }),
    /** Is this pass good for this kind of app? */
    passGilt: (pass, bereich) => { const p = typeof pass === "string" && paesse.get(pass); return !!p && p.bis > Date.now() && p.bereich === bereich; },
    /** A pass becomes an access of its own. Null: too many people came in this way already, or too many today. */
    // The recipe book needs two Fächer (list and book): within the hour the same pass leads to the SAME access, never to a second one.
    einloesen: async (pass, bereich) => { const p = paesse.get(pass), da = await ueberZiffern(bereich); if (p.kh) return da.some((c) => c.kh === p.kh) ? p.kh : null; if (da.length >= personenMax || da.filter((c) => Date.parse(c.erstellt) > Date.now() - 86400 * 1000).length >= amTagMax) return null; p.kh = await zugangNeu(bereich); return p.kh; },

    /** What an invitation was for, if it was for one kind of app only. */
    artVon: async (zugang) => { const f = (await zugaenge()).find((c) => c.kh.slice(0, 16) === zugang)?.fuer; return Array.isArray(f) && f.length === 1 ? f[0] : ""; },
    /** What a connected device may know about the digits. */
    lage: async (bereich, zugang) => { const d = await lesen(), x = d[bereich], mein = (await besitzer(d, bereich)) === zugang; return { gesetzt: !!x, darf: mein, ...(mein && x ? { ruht: ruht(x, bereich), personen: (await ueberZiffern(bereich)).length } : {}) }; },
    setzen: (bereich, zugang, ziffern) => allein(async () => {
      if (!/^\d{4}$/.test(String(ziffern ?? "")) ) return { status: 400, fehler: "vier_ziffern" };
      if (LEICHT.test(ziffern)) return { status: 400, fehler: "leicht" };
      const d = await lesen(); if ((await besitzer(d, bereich)) !== zugang) return { status: 403, fehler: "besitzer" };
      const salz = crypto.randomBytes(16).toString("hex");
      d[bereich] = { salz, hash: (await scrypt(ziffern, salz)).toString("hex"), zugang, gesetzt: new Date().toISOString() };
      await schreiben(d); ungezaehlt.delete(bereich); passWeg(bereich); return { status: 200 };
    }),
    loeschen: (bereich, zugang) => allein(async () => {
      const d = await lesen(); if (zugang !== undefined && (await besitzer(d, bereich)) !== zugang) return { status: 403, fehler: "besitzer" };   // undefined: with the main code
      if (d[bereich]) { delete d[bereich]; await schreiben(d); passWeg(bereich); } return { status: 200 };
    }),
    /** The owner's access was withdrawn: his digits go with it. */
    zugangWeg: (zugang) => allein(async () => { const d = await lesen(); let da = false; for (const b of bereiche) if ((await besitzer(d, b)) === zugang) { delete d[b]; d.besitzer = { ...d.besitzer, [b]: "" }; da = true; passWeg(b); } if (da) await schreiben(d); }),
    /** With the main code: set the digits right there, for the owner. */
    vonHand: async (bereich, ziffern) => { const wer = await besitzer(await lesen(), bereich); return wer ? selbst.setzen(bereich, wer, ziffern) : { status: 400, fehler: "besitzer" }; },
    /** With the main code: this access may set the digits from now on. What somebody else had set is gone. */
    bestimmen: (bereich, zugang) => allein(async () => { const d = await lesen(), c = (await zugaenge()).find((y) => y.kh.slice(0, 16) === zugang); if (!darf(c, bereich)) return { status: 400, fehler: "besitzer" }; if ((await besitzer(d, bereich)) !== zugang) { delete d[bereich]; passWeg(bereich); } d.besitzer = { ...d.besitzer, [bereich]: zugang }; await schreiben(d); return { status: 200 }; }),
    uebersicht: async () => { const d = await lesen(), aus = {}; for (const b of bereiche) aus[b] = { besitzer: await besitzer(d, b), ...(d[b] ? { gesetzt: d[b].gesetzt, ruht: ruht(d[b], b) } : {}) }; return aus; },
  };
  return selbst;
}

// Gegenprobe: builds a fault into a THROWAWAY copy and demands that the
// named test turns red. A guard nobody has seen fail is just a green tick.
//   node tests/gegenprobe.mjs          all cases
//   NUR_FALL=Briefkasten node tests/gegenprobe.mjs   only the cases whose name contains it
//   NUR_ANKER=1 node tests/gegenprobe.mjs   only check every anchor hits exactly once
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const WURZEL = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const FAELLE = [
  ["Freischaltcode: ein Fach spricht auch für andere Apps", "briefkasten.mjs", "fremd = art ? art !== m[1] : !f.m.besitz;", "fremd = false;", "seine Art von App"],
  ["Freischaltcode: ein altes Fach ohne Vermerk darf", "briefkasten.mjs", "art !== m[1] : !f.m.besitz;", "art !== m[1] : false;", "seine Art von App"],
  ["Briefkasten: jedes Fach zählt für sich", "briefkasten.mjs", "summen.set(zugang, neu); s = neu;", "neu.fertig.then(() => summen.set(zugang, neu)); s = neu;", "teilen sich eine Summe"],
  ["Freischaltcode: Gäste eines Buchs setzen die Ziffern", "briefkasten.mjs", 'if (fremd || (f.m.besitz || m[1] === "kueche") &&', "if (fremd || false &&", "Freischaltcode: nur wer"],
  ["Freischaltcode: ein Küchenfach ohne Geheimnis reicht", "briefkasten.mjs", ' || m[1] === "kueche")', ")", "Freischaltcode: nur wer"],
  ["Freischaltcode: keine Reserve für kleine Teile", "briefkasten.mjs", "n <= bk.kleinMax ? bk.reserve : 0", "0", "wenig Platz"],
  ["Freischaltcode: Gelöschtes belegt weiter Platz", "briefkasten.mjs", "for (const s of summen2) s.n -= n;", "", "wenig Platz"],
  ["Freischaltcode: Ersetztes zählt doppelt", "briefkasten.mjs", "mehr = n - alt,", "mehr = n,", "wenig Platz"],
  ["Freischaltcode: zwei zugleich passen beide in den letzten Platz", "briefkasten.mjs", "for (const x of s) x.n += mehr;   //", "setTimeout(() => { for (const x of s) x.n += mehr; }, 300);   //", "wenig Platz"],
  ["Freischaltcode: ein zurückgezogener Zugang kommt mit dem Pass zurück", "freischalten.mjs", "da.some((c) => c.kh === p.kh) ? p.kh : null", "p.kh", "Freischaltcode: vier"],
  ["Freischaltcode: nach dem Besitzer rückt der nächste nach", "freischalten.mjs", 'd.besitzer = { ...d.besitzer, [b]: "" };', "", "Freischaltcode: nur wer"],
  ["Freischaltcode: ein nicht notierter Fehlversuch bleibt folgenlos", "freischalten.mjs", "catch (e) { ungezaehlt.add(bereich); throw e; }", "catch (e) { throw e; }", "aufschreiben"],
  ["Freischaltcode: so viel Platz wie ein Eingeladener", "briefkasten.mjs", "(m.ziffern ? bk.ziffernMax : bk.zugangMax) + extra", "bk.zugangMax", "wenig Platz"],
  ["Freischaltcode: keine gemeinsame Obergrenze", "briefkasten.mjs", " || (s[1] && s[1].n + mehr > bk.ziffernAlleMax + extra)", "", "wenig Platz"],
  ["Freischaltcode: etwas Bleibendes geht", "briefkasten.mjs", 'if (bleibt && mitPass) return antwort(res, 403, { fehler: "bleibt" });', "", "wenig Platz"],
  ["Freischaltcode: beliebig viele am Tag", "freischalten.mjs", ".length >= amTagMax)", ".length >= 1e9)", "wenig Platz"],
  ["Freischaltcode: Unbenutztes bleibt liegen", "briefkasten.mjs", "if (c.ziffern && Date.parse(c.erstellt)", "if (false && Date.parse(c.erstellt)", "wenig Platz"],
  ["Freischaltcode: auch Benutztes wird weggeräumt", "briefkasten.mjs", "if (l.every((x) => Date.parse(x.m.benutzt) - Date.parse(c.erstellt) < 86400 * 1000))", "if (true)", "wenig Platz"],
  ["Freischaltcode: hinter der Tür gilt der große Platz", "briefkasten.mjs", "...(f.m.ziffern ? { ziffern: true } : {}), erstellt", "erstellt", "wenig Platz"],
  ["Freischaltcode: Raten zählt nicht über alle Adressen", "freischalten.mjs", "const FALSCH_MAX = 50,", "const FALSCH_MAX = 1e9,", "Freischaltcode: Raten"],
  ["Freischaltcode: falsche Versuche verjähren nie", "freischalten.mjs", ".filter((t) => t > Date.now() - FRIST)", "", "Freischaltcode: Raten"],
  ["Freischaltcode: falsche Ziffern gehen auch", "freischalten.mjs", 'if (!crypto.timingSafeEqual(await scrypt(ziffern, x.salz), Buffer.from(x.hash, "hex"))) {', "if (false) {", "Freischaltcode: Raten"],
  ["Freischaltcode: wer über die Ziffern kam, darf sie setzen", "freischalten.mjs", " && !c.ziffern && (!Array", " && (!Array", "Freischaltcode: nur wer"],
  ["Freischaltcode: ein anderer Zugang darf sie ändern", "freischalten.mjs", 'if ((await besitzer(d, bereich)) !== zugang) return { status: 403, fehler: "besitzer" };\n      const salz', "const salz", "Freischaltcode: nur wer"],
  ["Freischaltcode: ein Pass gibt mehrere Zugänge", "freischalten.mjs", "p.kh = await zugangNeu(bereich); return p.kh;", "return zugangNeu(bereich);", "Freischaltcode: vier"],
  ["Freischaltcode: der Freund landet im Zugang des Besitzers", "server.mjs", "const kh = sha256(zufall(32)); await jsonSchreiben", 'const kh = (await alleCodes()).find((c) => c.art === "akte").kh; await jsonSchreiben', "Freischaltcode: vier"],
  ["Freischaltcode: beliebig viele Leute", "freischalten.mjs", "da.length >= personenMax ||", "false ||", "Freischaltcode: Raten"],
  ["Freischaltcode: die Ziffern bleiben, wenn ihr Besitzer geht", "server.mjs", 'if (c.art === "akte") await bk.frei.zugangWeg(m[1]);', "", "Freischaltcode: vier"],
  ["Freischaltcode: löschen ohne Hauptcode", "server.mjs", 'if (!hauptOk(req)) return antwort(res, 401, { fehler: "anmelden" });', "", "Freischaltcode: nur wer"],
  ["der Code wird nach fertigem Download nicht verbraucht", "server.mjs",
    'c.status = "abgeholt";', 'c.status = "offen";', "verbraucht"],
  ["Durchprobieren wird nicht gesperrt", "server.mjs",
    "const gesperrt = (ip) => {", "const gesperrt = (ip) => { return false;", "Durchprobieren"],
  ["der Code zum Abgeben wird nicht verbraucht", "server.mjs",
    'status: "benutzt", benutzt', 'status: "offen", benutzt', "Code zum Abgeben"],
  ["jede Sitzung gilt als angemeldet", "server.mjs",
    "if (!bis || bis < Date.now())", "if (false)", "ohne Hauptcode"],
  ["der Server liefert jede Datei aus", "server.mjs",
    "if (!STATISCH.has(name))", "if (false)", "ausgeliefert"],
  ["voller Speicher nimmt weiter an", "server.mjs",
    "if (p.voll || (p.frei - groesse) / p.gesamt < 1 - cfg.platzGrenze)", "if (false)", "voller Speicher"],
  ["die Größengrenze fehlt", "server.mjs",
    "if (groesse > cfg.maxBytes)", "if (false)", "zu große Dateien"],
  ["Löschen lässt die Codes stehen", "server.mjs",
    'if (c.dateiId === m[1] && c.art === "abholen") await fsp.rm', 'if (false) await fsp.rm', "löschen nimmt"],
  ["Teile sind nicht an ihre Stelle gebunden", "public/krypto.js",
    "return `teil:${dateiId}:${n}:${teile}`;", 'return "teil";', "gebunden"],
  ["zu große Teile werden angenommen", "server.mjs",
    "if (laenge > max) { zuGross = true; break; }", ";", "fremde Schreib-Token"],
  ["fertig ohne alle Teile", "server.mjs",
    'return antwort(res, 409, { fehler: "unvollstaendig", fehlt: n });', ";", "fremde Schreib-Token"],
  ["ein fremder Schreib-Token darf schreiben", "server.mjs",
    'if (!d || d.fertig || !gleich(sha256(t), d.schreibHash)) return antwort(res, 403, { fehler: "schreiben" });',
    'if (!d || d.fertig) return antwort(res, 403, { fehler: "schreiben" });', "fremde Schreib-Token"],
  ["ein falscher Hauptcode wird angenommen", "server.mjs",
    "return gleich(crypto.scryptSync(kennung, d.salz, 32).toString(\"hex\"), d.hash);", "return true;", "ohne Hauptcode"],
  ["der Code aus dem Link wird nicht eingetragen", "public/app.js",
    "ausAdresse();\nwindow.addEventListener", "window.addEventListener", "im Browser"],
  ["der WhatsApp-Text trägt keinen Code", "public/app.js",
    '$("#teilen-wa").href = "https://wa.me/?text=" + encodeURIComponent(text);', '$("#teilen-wa").href = "https://wa.me/";', "im Browser"],
  ["die Seite setzt Namen als HTML", "public/app.js",
    "for (const k of kinder) e.append(k);", "for (const k of kinder) e.insertAdjacentHTML(\"beforeend\", String(k));", "im Browser"],
  // e-mail route (Klaus 2026-09-26): asked once, remembered, only http(s)
  ["eine eigene E-Mail-Adresse darf jedes Schema tragen (javascript:)", "public/app.js",
    'return (u.protocol === "https:" || u.protocol === "http:") && u.hostname.includes(".") ? u.href : null;', "return u.href;", "E-Mail-Weg"],
  ["der erste Klick auf E-Mail fragt nicht, sondern öffnet mailto", "public/app.js",
    "if (w) mailSenden(w); else mailWahlOeffnen();", 'mailSenden(w || { weg: "geraet" });', "E-Mail-Weg"],
  ["der gewählte E-Mail-Weg wird nicht gemerkt", "public/app.js",
    "try { localStorage.setItem(MAILWEG_SCHLUESSEL, JSON.stringify(w)); } catch { /* still send once */ }", ";", "E-Mail-Weg"],
  ["die Mail an Gmail trägt den Text mit dem Code nicht", "public/app.js",
    'const url = MAILWEGE[w.weg].adresse("Datei-Post", teilenText);', 'const url = MAILWEGE[w.weg].adresse("Datei-Post", "");', "E-Mail-Weg"],
  ["ein unsauberer gespeicherter E-Mail-Weg wird geglaubt", "public/app.js",
    '(w.weg !== "eigen" || eigeneAdresse(w.adresse) === w.adresse)', "true", "E-Mail-Weg"],
  // Kim-sync (2026-10-03): reusable access code, CORS for one origin, expiry
  ["Kim-sync: CORS erlaubt jede Herkunft", "server.mjs",
    'return o && o === cfg.kimsyncHerkunft ? { "access-control-allow-origin": o', 'return o ? { "access-control-allow-origin": "*"', "CORS"],
  ["Kim-sync: jeder Code darf ablegen, auch einer zum Abgeben", "server.mjs",
    'if (!c || c.art !== "kimsync" || c.status !== "offen") { fehler(ip);', 'if (!c) { fehler(ip);', "falscher Zugang"],
  ["Kim-sync: ein falscher Zugang wird nicht gesperrt", "server.mjs",
    'if (gesperrt(ip)) return antwort(res, 429, { fehler: "gesperrt" }, kopf);', ";", "falscher Zugang"],
  ["Kim-sync: abgelaufene Videos werden noch ausgeliefert", "server.mjs",
    'if (ksAbgelaufen(d)) return antwort(res, 410, { fehler: "abgelaufen" }, kopf);\n    if (!rest)', "if (!rest)", "abgelaufen"],
  ["Kim-sync: halbfertige Videos werden ausgeliefert", "server.mjs",
    'if (!d.fertig) return antwort(res, 410, { fehler: "unvollstaendig" }, kopf);', ";", "halbfertig"],
  // two guards cover each other here: an ordinary file also has no ablauf,
  // so taking away only the art check measures nothing (it was BLIND that way)
  ["Kim-sync: eine gewöhnliche Datei ist über Kim-sync lesbar", "server.mjs",
    ['if (!d || d.art !== "kimsync") return antwort(res, 410, { fehler: "geloescht" }, kopf);',
     "const ksAbgelaufen = (d) => !d.ablauf || Date.parse(d.ablauf) <= Date.now();"],
    ['if (!d) return antwort(res, 410, { fehler: "geloescht" }, kopf);',
     "const ksAbgelaufen = (d) => !!d.ablauf && Date.parse(d.ablauf) <= Date.now();"], "gewöhnliche Datei"],
  ["Kim-sync: das Aufräumen löscht nichts", "server.mjs",
    "if (Date.parse(d.ablauf) <= jetzt || alt) {", "if (false) {", "Aufräumen"],
  ["Kim-sync: Widerruf lässt die Videos stehen", "server.mjs",
    'if (d && d.art === "kimsync" && d.kimsyncCode === m[1]) await fsp.rm', "if (false) await fsp.rm", "Widerruf"],
  ["Kim-sync: die Größengrenze fehlt", "server.mjs",
    "if (groesse > max) return antwort(res, 413", "if (false) return antwort(res, 413", "Größengrenze"],
  ["Kim-sync: der Text zum Weitergeben nennt den Code nicht", "public/app.js",
    "Server: ${location.origin}\\nZugangscode: ${code}", "Server: ${location.origin}", "im Browser"],
  ["Kim-sync: der Knopf zeigt den Zugang nicht", "public/app.js",
    'teilenZeigen(code, "kimsync");', ";", "im Browser"],
  ["Kim-sync: Videos stehen in der normalen Dateiliste", "server.mjs",
    'if (!d || !d.fertig || d.art === "kimsync") continue;', "if (!d || !d.fertig) continue;", "Zugang bleibt"],
  // Briefkasten (2026-12-29): the household book of two devices
  ["Briefkasten: wer einen alten Stand hat, überschreibt", "briefkasten.mjs",
    'if (stand !== erwartet) return antwort(res, 409, { fehler: "stand", stand });', ";", "Zähler schützt"],
  ["Briefkasten: ein neuer Teil zählt wieder von vorn", "briefkasten.mjs",
    "const neu = da ? stand + 1 : Date.now();", "const neu = stand + 1;", "Zähler schützt"],
  ["Briefkasten: ein Teil lässt sich ungelesen löschen", "briefkasten.mjs",
    'if (String(da.stand) !== String(req.headers["x-stand"])) return antwort(res, 409, { fehler: "stand", stand: da.stand });', ";", "gelesenen Zähler weg"],
  ["Briefkasten: das Fach öffnet sich ohne Token", "briefkasten.mjs",
    'if (!gleich(sha256(String(req.headers["x-fach-token"] || "")), m.token)) return { status: 403 };', ";", "ohne Fach-Token"],
  ["Briefkasten: jeder Zugangscode legt ein Fach an", "briefkasten.mjs",
    'if (!c || c.art !== "akte" || c.status !== "offen")', "if (!c)", "Zugang für Kim-sync"],
  ["Briefkasten: der Schlüssel des Gasts reist mit dem ersten Aufruf", "briefkasten.mjs",
    ["        await jsonKoerper(req);\n", "r.gast = zufall(16);"], ["        const bb = await jsonKoerper(req);\n", "r.gast = zufall(16); r.pkGast = bb.pk;"], "vier Ziffern"],
  ["Briefkasten: Ziffern lassen sich durchprobieren", "briefkasten.mjs",
    'if (sperre.gesperrt(schl)) return antwort(res, 429, { fehler: "gesperrt" });\n        await jsonKoerper(req);', "await jsonKoerper(req);", "Ziffern raten"],
  ["Briefkasten: CORS erlaubt jede Herkunft", "briefkasten.mjs",
    'if (o && bk.herkunft.includes(o)) { res.setHeader', "if (o) { res.setHeader", "App-Adressen"],
  ["Briefkasten: ein Lesefehler sieht aus wie „nicht da“", "briefkasten.mjs",
    'if (e.code === "ENOENT") return null; throw e; } return JSON.parse(t);', "return null; } try { return JSON.parse(t); } catch { return null; }", "Lesefehler"],
  ["Briefkasten: beendet, aber der Inhalt bleibt liegen", "briefkasten.mjs",
    'await fsp.rm(path.join(dir, "teile"), { recursive: true, force: true }); summen.clear(); };', "};", "Lesefehler"],
  ["Briefkasten: Aufräumen löscht nichts", "briefkasten.mjs",
    "if (!(x.m.bleibt && !x.m.ende) && Date.parse(x.m.benutzt) + bk.tage * 86400 * 1000 <= jetzt)", "if (false)", "Grenzen"],
  ["Briefkasten: auf die volle Platte wird weiter geschrieben", "briefkasten.mjs",
    "if (voll() || hier + mehr > bk.fachMax ||", "if (hier + mehr > bk.fachMax ||", "Platte voll"],
  ["Briefkasten: Abgelaufenes wird bis zum Aufräumen ausgeliefert", "briefkasten.mjs",
    "if (!m || (await teilZeit(dir, f, m)) + frist <= Date.now()) continue;", "if (!m) continue;", "sieben Tagen"],
  ["Briefkasten: Abgelaufenes bleibt auf der Platte", "briefkasten.mjs",
     ": teilFrist(x.m)) <= jetzt) await fsp.rm(p, { force: true });", ": teilFrist(x.m)) <= jetzt) ;", "sieben Tagen"],
  ["Briefkasten: die Zahl der App wird nicht gemerkt", "briefkasten.mjs",
    "...(tage ? { teilTage: tage } : {}), ", "", "nennt beim Anlegen"],
  ["Briefkasten: eine App bekommt beliebig viele Tage", "briefkasten.mjs",
    "tage <= bk.teilTageMax)", "true)", "nennt beim Anlegen"],
  // people and shared books (2026-12-29)
  ["Briefkasten: auch ein Fach, das bleibt, wird aufgeräumt", "briefkasten.mjs",
    "if (!(x.m.bleibt && !x.m.ende) && ", "if (", "das bleibt"],
  ["Briefkasten: in einem Fach, das bleibt, verfallen die Teile", "briefkasten.mjs",
    "m?.bleibt ? Infinity : ", "", "das bleibt"],
  ["Briefkasten: jeder darf die gemeinsamen Bücher für alle beenden", "briefkasten.mjs",
    'if (!unter && req.method === "DELETE" && f.m.bleibt && ', 'if (false && ', "das bleibt"],
  ["Briefkasten: mit dem Zugang für die Rezepte geht auch ein Fach für die Akten auf", "briefkasten.mjs",
    'if (Array.isArray(c?.fuer) && !c.fuer.includes(b.bereich)) return antwort(res, 403, { fehler: "bereich" });', "", "kein Fach für die Akten"],
  ["Briefkasten: eigene Codes lassen sich durchprobieren", "briefkasten.mjs",
    'if (tuer && f.status) sperre.fehler(versuch);', "", "Raten wird gesperrt"],
  ["Briefkasten: eine Tür antwortet auch auf dem gewöhnlichen Weg", "briefkasten.mjs",
    "if (!m || !!m.tuer !== tuer) return", "if (!m) return", "Raten wird gesperrt"],
  ["Briefkasten: Reste bleiben ewig liegen", "briefkasten.mjs",
    "(rest ? Math.min(teilFrist(x.m), 86400 * 1000) : teilFrist(x.m))", "teilFrist(x.m)", "das bleibt"],
  ["Briefkasten: eine Person füllt den ganzen Server", "briefkasten.mjs",
    " || s[0].n + mehr > (m.ziffern ? bk.ziffernMax : bk.zugangMax) + extra", "", "so viel Platz"],
  ["der Name einer Person geht ungeprüft hinein", "server.mjs",
    "if (b.nameHaupt !== undefined && !istB64(b.nameHaupt, 1024))", "if (false)", "so viel Platz"],
  ["die Einladung zeigt keinen Code", "public/app.js",
    '$("#einladung-code").textContent = code;', "", "im Browser: hochladen"],
  ["Server: eine unsinnige Adresse beendet ihn", "server.mjs",
    'const url = new URL(req.url, "http://x").pathname;', 'let url; try { url = new URL(req.url, "http://x").pathname; } catch { return; }', "unsinnige Adresse"],
];

let tot = 0;
const liste = (x) => (Array.isArray(x) ? x : [x]);
for (const [name, datei, anker] of FAELLE) {
  for (const a of liste(anker)) {
    const n = fs.readFileSync(path.join(WURZEL, datei), "utf8").split(a).length - 1;
    if (n !== 1) { console.log(`✗ TOTER ANKER (${n}×): ${name}`); tot++; }
  }
}
if (process.env.NUR_ANKER) { console.log(`${FAELLE.length} Anker · ${tot} tot`); process.exit(tot ? 1 : 0); }

let kopie = "";
// only the file that holds the expected test: the whole set takes a minute per case
const reiheVon = (erwartet) => fs.readdirSync(path.join(WURZEL, "tests")).filter((f) => f.endsWith(".test.mjs") && fs.readFileSync(path.join(WURZEL, "tests", f), "utf8").split("\n").some((z) => z.startsWith("test(") && z.includes(erwartet))).map((f) => "tests/" + f);
const lauf = (erwartet) => {
  try { execFileSync("node", ["--test", "--test-force-exit", "--test-reporter=tap", ...reiheVon(erwartet)], { cwd: kopie, stdio: "pipe", encoding: "utf8" }); return ""; }
  catch (e) { return String(e.stdout || ""); }
};
let gefangen = 0, blind = 0, falsch = 0;
for (const [name, datei, anker, ersatz, erwartet] of FAELLE) {
  if (process.env.NUR_FALL && !name.includes(process.env.NUR_FALL)) continue;
  // a fresh throwaway copy per case; node_modules is linked, never copied
  kopie = fs.mkdtempSync(path.join(os.tmpdir(), "dp-gegenprobe-"));
  fs.cpSync(WURZEL, kopie, { recursive: true, filter: (p) => !/\/(\.git|node_modules)(\/|$)/.test(p.slice(WURZEL.length)) });
  if (fs.existsSync(path.join(WURZEL, "node_modules"))) fs.symlinkSync(path.join(WURZEL, "node_modules"), path.join(kopie, "node_modules"));
  const ziel = path.join(kopie, datei);
  let text = fs.readFileSync(ziel, "utf8");
  liste(anker).forEach((a, i) => { text = text.replace(a, liste(ersatz)[i]); });
  fs.writeFileSync(ziel, text);
  const aus = lauf(erwartet);
  const rot = aus.split("\n").filter((z) => /^not ok \d+ - /.test(z)).map((z) => z.replace(/^not ok \d+ - /, ""));
  if (!rot.length) { console.log(`✗ BLIND: ${name}`); blind++; }
  else if (!rot.some((r) => r.includes(erwartet))) { console.log(`✗ ROT AUS FALSCHEM GRUND: ${name} → ${rot.join(" | ")}`); falsch++; }
  else { console.log(`✓ ${name} → ${rot.join(" | ")}`); gefangen++; }
  fs.rmSync(kopie, { recursive: true, force: true });
}
console.log(`\n${gefangen} gefangen · ${blind} blind · ${falsch} aus falschem Grund · ${tot} tote Anker`);
process.exit(blind || falsch || tot ? 1 : 0);

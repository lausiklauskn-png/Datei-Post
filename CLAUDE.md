**🔬 Regel: Forschung nur in Kimhub (Klaus 2026-10-31: „einheitlich alles in Kimhub … in den einzelnen Repos soll keine Forschungseinträge sein“):** jeder Forschungseintrag (Sitzungs-Befunde, Messungen, Stunden-Auswertungen, Forschungsnotizen) kommt nach **Kimhub `forschung/messungen/`**; in diesem Repo werden keine Forschungseinträge geführt und keine Forschungsdateien angelegt. Öffentliche Forschungs**aufgaben** stehen in Sage-Protokol.

# Datei-Post — Sitzungs-Anker

Dateien per **Einmal-Code** über Klaus' Hetzner-Cloud-Server weitergeben,
**im Browser verschlüsselt**. Node 22 ohne Abhängigkeiten, kein Build-Schritt.
Läuft als Container `datei-post` hinter Caddy (`dateien.family-projekt.de`).

## Prüfen

```bash
npm install --no-save playwright-core && npm test
node tests/gegenprobe.mjs      # 58 Fälle, jeder muss rot werden — mit dem richtigen Namen
```

## Was hier leicht kaputtgeht

- **`public/krypto.js` ist die einzige Stelle für Krypto** — Browser UND Server
  (Hauptcode setzen) holen sie dort. Wer `ITERATIONEN`, die Zweck-Salze oder die
  Teil-Bindung ändert, macht jede vorhandene Datei und jeden ausgegebenen Code
  unbrauchbar.
- **Der Server bekommt nie einen Code**, nur `kennung` (abgeleitet). Neue
  Endpunkte dürfen daran nichts ändern.
- **Namen von Fremden sind Text, nie HTML** (`el()` hängt Zeichenketten als
  Textknoten an). Die Browser-Probe lädt eine Datei mit `<b>` im Namen hoch.
- **`STATISCH` in `server.mjs` ist eine geschlossene Liste** — `server.mjs`,
  `daten/` und alles andere wird nie ausgeliefert.
- **Caddyfile auf dem Server nur mit `>>` / `cat >` ändern, nie mit `cp`/`sed -i`**:
  der Container sieht die Datei über ihren Inode.
- Headless-Chromium nennt jeden Download mit Nicht-ASCII-Namen „download" — die
  Probe liest den Namen aus `window.__dateiPost.letzterDownload`.

- **Der E-Mail-Weg wird je Browser gewählt** (`dateipost_mailweg_v1`, Klaus
  2026-09-26: auf einem alten Windows öffnete `mailto:` Edge). Eigene Adressen
  nur `http(s)`; ein unsauberer gespeicherter Wert wird nicht geglaubt.
- **playwright-core muss zum installierten Chromium passen.** Mit 1.63 suchte es
  eine Fassung, die im Behälter fehlt, und die Browser-Probe **hing**, statt rot
  zu werden. Hier: `npm install --no-save playwright-core@1.56.1`.

- **Kim-sync** (2026-10-03, `/api/kimsync/…`, `tests/kimsync.test.mjs`): ein
  wiederverwendbarer Zugangscode der Art `kimsync` darf **nur** Videos ablegen;
  CORS nur für `KIMSYNC_HERKUNFT`, **nie `*`**; Ablauf `KIMSYNC_TAGE`, danach 410
  und Aufräumen; halbfertig → 410; Widerruf nimmt die Videos mit. Der Code
  steht nie im Text zum Weitergeben und nie auf dem Knopf.
- **Treffpunkt** (2027-01-01, `treffen.mjs`, `/api/briefkasten/treffen/<Name>`): zwei Geräte verbinden sich über einen QR-Code. Name und Schlüssel folgen beide aus dem Bild, der Server sieht nur Verschlüsseltes und hält es nur im Arbeitsspeicher: ungescannt drei Minuten, danach höchstens zehn, dann von selbst vergessen. Fünf je Anschluss (IPv6 je /64), 300 insgesamt, acht Nachrichten je Seite zu 12 KB. Den Ablauf dazu macht die App (`lib/verbinden-qr.ts` in Meine Familienakte).
  EIN gemeinsamer Timer räumt auf (einer je Treffen blieb nach dem Beenden liegen und füllte den Speicher). Ein Zugang ist nicht nötig, ein neuer PC hat noch keinen. **Regeln:** genau ein Gerät kann dazukommen · Gesagtes ändert niemand mehr · Gespeichertes ist von hier aus nie zu erreichen ·
  falscher Ausweis und „vorbei“ sehen gleich aus. Den Ablauf (wer gibt, Prüfzahl, Ja am gebenden Gerät) macht die App, Quelle Familienakte. Probe `tests/treffen.test.mjs`.
- **Freischaltcode** (2026-12-30, `freischalten.mjs`): vier Ziffern statt einer Einladung. Wer sie kennt, bekommt
  über `POST /api/briefkasten/frei/<akten|kueche>` einen Pass (eine Stunde, EIN Zugang, darin auch mehrere Fächer) und damit einen EIGENEN Zugang,
  nie fremde Daten. Setzen und ändern: `PUT /<fach>/frei/<bereich>`, nur der Besitzer: der älteste eingeladene Zugang,
  oder der mit dem Hauptcode bestimmte (`PUT /api/freischalten/<bereich>`, Knopf in der Liste). Geht der Besitzer,
  rückt niemand von selbst nach; wer über die Ziffern kam, darf nie. 50 falsche Versuche in 30 Tagen (alle Adressen
  zusammen) → sie ruhen, bis der Besitzer sie neu setzt; ebenso, wenn ein Fehlversuch nicht notiert werden konnte.
  Gäste eines gemeinsamen Buchs oder der Einkaufsliste haben dasselbe Fach wie der Besitzer: in der Küche gilt `/frei/`
  darum nur mit `x-fach-besitz` (beim Anlegen genannt, auch ohne `bleibt`), sonst überall dort, wo das Fach eines hat.
  Ein Fach merkt sich seine Art (`bereich`) und spricht nur für sie; alte ohne Vermerk nur, wenn die Einladung für eine
  Art galt, oder mit Besitz. Sonst legt man die Ziffern mit dem Hauptcode in der Liste fest.
  Über der Grenze bleiben 20 MB für kleine Teile (≤ 256 KB), sonst könnte niemand mehr melden, was er geholt hat.
  Grenzen für so Zugelassene: 300 MB je Person, 1500 MB zusammen, zwei neue am Tag, zehn je Art, nichts Bleibendes,
  nach dem ersten Tag nie wieder benutzt → nach 14 Tagen weg. Die Ziffern wählt der Mensch und sie gelten, bis er sie
  ändert (Klaus: „zweimal eingeben, dann später nur einmal“), nicht nur kurz.
- **Briefkasten** (2026-12-29, `briefkasten.mjs`, `/api/briefkasten/…`,
  `tests/briefkasten.test.mjs`): die Private Akte gleicht ihr Haushaltsbuch
  zwischen Handy und Tablet ab. Der Server legt nur verschlüsselte Teile ab;
  Name, Inhalt und Schlüssel kommen nie im Klartext an. Zugangscode der Art
  `akte`, CORS nur für `BRIEFKASTEN_HERKUNFT`, geschrieben wird nur mit dem
  gelesenen Zähler (`x-stand`, sonst 409). Nach `BRIEFKASTEN_TAGE` (400) ohne
  Benutzung wird gelöscht, beim Widerruf sofort. Byte-gleiche Kopie für die Probe
  der App: `Private-Akte/tests/briefkasten/` — nach jeder Änderung dort neu kopieren.
  Seit 2026-12-29 auch für Mein Rezeptbuch und Mein Mixarium (Kopie dort ebenso unter `tests/briefkasten/`): Herkunft `app://paket`
  (Windows-Fassung), je Bild ein Teil, ein Teil einzeln löschbar (nur mit gelesenem Zähler), 600 MB und 5000 Teile je Fach. Ein neuer Teil
  zählt ab der Uhrzeit, nie ab 1: sonst hielte ein Gerät ihn für den alten, den es schon kennt.
  **Jeder Teil ist spätestens sieben Tage nach dem Hochladen gelöscht** (`BRIEFKASTEN_TEIL_TAGE`, Klaus 2026-12-29); Abgelaufenes wird
  auch vor dem stündlichen Aufräumen nie ausgeliefert. Das Fach (Ausweis) bleibt. Die Apps legen neu hin, was gebraucht wird.
  **Ausnahme Mein Rezeptbuch: 15 Tage** (Klaus 2026-12-29: „da kann es ruhig 15 Tage drauf liegen“): die App nennt die Zahl beim Anlegen des Fachs (`teilTage`),
  höchstens `BRIEFKASTEN_TEIL_TAGE_MAX` (15). Alles andere bleibt bei sieben.
  Der Text in den Datenschutzerklärungen nennt diese Fristen: nie verlängern, ohne ihn zu ändern.
- **Personen zulassen** (Klaus 2026-12-29: „das Rezeptbuch und Mixarium von Privatakte und Familienakte getrennt“): ein Zugang der Art `akte` trägt den Namen
  (nur mit dem Hauptcode lesbar, `nameHaupt`) und gilt für EINEN Bereich (`fuer`: `kueche` oder `akten`); die Apps nennen beim Anlegen eines Fachs ihren `bereich`. Zugänge von vorher haben kein
  `fuer` und öffnen alles. Weitergegeben wird ein Link `#einladung=CODE` (`&fuer=akten` nur für den Text der Seite). Ein Zugang gibt eigenen, leeren Platz, nie einen Blick auf andere.
- **Fächer, die bleiben** (`bleibt`, die gemeinsamen Rezeptbücher): kein Verfall, für alle beenden nur mit dem Besitz-Schlüssel dessen, der es angelegt hat (`x-fach-besitz`).
  Wird der Zugang entzogen, gehen auch sie. Je Person zusammen höchstens `BRIEFKASTEN_ZUGANG_MB` (3000). Der eigene Satz in der Datenschutzerklärung der Apps braucht Klaus' Ja, bevor eine App es anbietet.
- **Türen** (eigener Code, Klaus 2026-12-29: „dann kann er sich einen eigenen PIN erstellen“): wer ein Fach hat, stellt eine Tür davor (`POST /<fach>/tuer`); ihr Name
  kommt aus Name und selbst gewähltem Code. Dahinter liegt nur der verschlüsselte Schlüssel des Fachs, auch er höchstens sieben Tage (die verbundenen Geräte legen ihn neu hin).
  Eine Tür antwortet nur unter `/tuer/…`, dort zählt jeder Fehlversuch (wie bei der Anmeldung). ⛔ Sie darf auf dem gewöhnlichen Weg nie zu finden sein, sonst ließen sich Codes frei durchprobieren.
- **Zwei Riegel decken einander:** eine gewöhnliche Datei hat kein `ablauf`, also
  gilt sie schon über `ksAbgelaufen` als abgelaufen. Ein Gegenprobe-Fall, der nur
  die Art-Prüfung wegnahm, war **blind** — Fall 27 nimmt beide zugleich.

## Stand auf dem Server (2026-09-26)

Eingerichtet und live: DNS `dateien` → `167.233.204.72` (INWX), Container
`datei-post`, Caddy-Block, Auto-Update alle 5 min, Hauptcode gesetzt. Klaus hat
Hochladen am Tablet und Abholen an einem Windows-Rechner bestätigt.

## ⬇ Installieren-Knopf (2026-10-18)

Klaus: *„Den Installieren-Button überall fest einbauen … Wenn es kein Einstellungsfeld gibt, dann oben ins Menü."*
Datei-Post hat keine Einstellungen und keine Knöpfe in der Kopfzeile; der Knopf steht deshalb **hinten in der
Kopfzeile** (`data-in="header.kopf"`, Klasse `leise`). `public/assets/installieren.js` ist byte-1:1 aus Sage-Protokol
(SHA-256 `e0644084…c3c3`) — dort pflegen, hier neu kopieren — und steht in der geschlossenen Liste `STATISCH`.
Als installierte App verschwindet er. Gemessen am echten `server.mjs` (mit seiner CSP): keine Installierbarkeits-Fehler,
360 px ohne Überlauf, Meldung lesbar. ⚠ **Benannt, nicht gebaut:** Datei-Post hat **keinen Service-Worker** (kein
Offline-Vorrat); Chrome hält die Seite trotzdem für installierbar. Manifest ohne `id` (eigene Adresse, keine
Kollision). ⚠ Am Tablet/Handy nicht gemessen.

## Netzweit

Freibrief · frisch von `origin/main` · Ton · kein PII · Ehrlichkeit:
[Sage-Protokol/docs/NETZWEIT.md](https://github.com/lausiklauskn-png/Sage-Protokol/blob/main/docs/NETZWEIT.md)

## 🛡 Geht hier etwas an eine KI? Nein (nachgesehen 2026-10-14, Sitzung 2 von 4)

Gelesen auf `main` (`16b37e4`), nicht vermutet: `public/app.js` ruft `fetch` nur gegen den **eigenen** Server (`/api/…`); `server.mjs` ruft nichts nach draußen. Die einzigen fremden Adressen sind Links, die der **Nutzer** antippt (WhatsApp, Gmail, Outlook, eigener Mail-Dienst) — sie tragen den Text zum Weitergeben, nie die Datei. Kein Modul 04, kein Modul 24, kein KI-Anbieter.

**Deshalb ist hier nichts gebaut** (Brief Sitzung 2: „Wenn nein: nichts bauen, das benennen"). Eine Prüfung der Datei beim Hochladen auf Knopfdruck wäre ein eigener Wunsch von Klaus, kein Befund — nicht ungefragt bauen. Wer hier einen KI-Weg ergänzt, zieht die Regel der übrigen Apps mit: prüfen, einmal anhalten, nie das Original.

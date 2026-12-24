# Rollout 🚗🚙🏎️

Prototyp einer mobilen App für gemeinsame Kolonnenfahrten, angelehnt an Life360. Alle Teilnehmenden sehen
sich während der Fahrt live auf einer Karte und können sich nach einem Abriss mit zwei Taps zu einem
bestimmten Fahrzeug navigieren lassen.

Entstanden im Rahmen des Informatikstudiums.

## Inhalt des Repositorys

| Pfad | Inhalt |
|---|---|
| [APP.md](APP.md) | Beschreibung der App: Idee, Funktionen, Rollen, Architektur, Datenmodell, Datenschutz |
| [app/](app/) | React-Native-/Expo-App (TypeScript, Expo Router) |
| [supabase/](supabase/) | Datenbank-Migration (Schema, RLS, RPCs), Edge Functions `route` und `geocode`, Tests der Rechtematrix |
| [simulator/](simulator/) | Virtuelle Fahrzeuge zum Ausprobieren ohne echte Fahrt |

## Tech-Stack

React Native (Expo SDK 58, TypeScript, Expo Router) · react-native-maps · expo-location · expo-camera (QR) ·
Supabase (PostgreSQL, Auth, Realtime, Edge Functions) · OpenRouteService · Jest · PGlite (DB-Tests)

## Architektur im Code

```text
app/src/
├── app/                 Screens (Expo Router): Start, Profil, Erstellen, Beitreten, Lobby, Live-Karte, Teilnehmende, Route
├── components/          UI-Bausteine (große Touch-Flächen ≥ 48 dp, Rollen immer mit Icon + Text)
├── domain/              Reine Logik mit Unit-Tests: Haversine, Routenprojektion, Abriss-Erkennung, Rechtematrix, Navigation
├── hooks/useConvoy.tsx  Ein privater Realtime-Kanal pro Kolonne: Positions-Broadcast (2,5 s), DB-Upsert (25 s), DB-Änderungen
├── services/            Supabase-RPCs, Routing und Adresssuche (Edge Functions + Luftlinien-Fallback), Standort
└── lib/                 Supabase-Client, Session, Typen, Theme
```

Alle [Rechte](APP.md#3-rollen-und-rechte) werden **serverseitig** geprüft:
Lesen per Row Level Security, alle Verwaltungsaktionen ausschließlich über RPC-Funktionen
(`create_convoy`, `join_convoy`, `start_convoy`, `end_convoy`, `set_permission`, `remove_member`,
`update_route`, `plan_trip`, `leave_convoy`, `delete_convoy`). Die App blendet Buttons je Rolle nur zusätzlich aus.

## Welche Keys werden gebraucht?

Für den lokalen Start ist **kein eigener API-Key nötig**.

| Key | Nötig? | Woher | Wohin |
|---|---|---|---|
| Supabase Publishable Key | ja | Erzeugt das lokale Backend selbst, `npx supabase status` zeigt ihn an | `app/.env` (für den Simulator auch `simulator/.env`) |
| OpenRouteService-Key (`ORS_API_KEY`) | nein | Kostenlos über [openrouteservice.org](https://openrouteservice.org/dev/#/signup) | `supabase/functions/.env` |

Ohne OpenRouteService-Key erscheinen Routen als Luftlinie, Abbiegehinweise und Adresssuche fehlen. Ziel und Wegpunkte
setzt man dann per Tipp auf die Karte. Alles andere funktioniert.

## Schnellstart (lokal, ohne Cloud)

Der kürzeste Weg zur laufenden App. Voraussetzungen:

- [Node.js](https://nodejs.org) ≥ 22 und Git
- [Docker Desktop](https://www.docker.com/products/docker-desktop/), muss laufen
- **Expo Go** in der aktuellen Version (App Store bzw. Google Play), passend zu Expo SDK 58
- Handy und PC im selben WLAN

**1. Projekt laden und Backend starten.** Der erste Start lädt mehrere Docker-Images und dauert einige Minuten.

```powershell
git clone https://github.com/nikolas109/Rollout.git
cd Rollout
```

Optional, nur mit OpenRouteService-Key: die Vorlage kopieren und in `supabase/functions/.env` den Key hinter
`ORS_API_KEY=` eintragen.

```powershell
copy supabase\functions\.env.example supabase\functions\.env    # macOS/Linux: cp supabase/functions/.env.example supabase/functions/.env
```

```powershell
npx supabase start            # lokales Backend in Docker, spielt die Migrationen ein
npx supabase status           # zeigt den Publishable Key (sb_publishable_...)
```

**2. App konfigurieren.**

```powershell
cd app
npm install
copy .env.example .env        # macOS/Linux: cp .env.example .env
```

In `app/.env` beide Werte ersetzen. Die LAN-IP zeigt `ipconfig` (macOS: `ipconfig getifaddr en0`). `127.0.0.1`
funktioniert auf dem Handy nicht, weil es dort das Handy selbst meint.

```text
EXPO_PUBLIC_SUPABASE_URL=http://<LAN-IP des PCs>:54321
EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<Publishable Key aus Schritt 1>
```

**3. App starten.**

```powershell
npx expo start                # QR-Code scannen: iPhone mit der Kamera, Android in Expo Go
```

Fragt die Firewall nach einer Freigabe für Node.js oder Docker, bitte zulassen (Ports 8081 und 54321). Ohne Handy geht es
auch mit dem Android-Emulator, siehe [Lokal testen ohne Cloud](#lokal-testen-ohne-cloud-docker--android-emulator--iphone).
Beenden: `Strg+C` für die App, danach im Repo-Ordner `npx supabase stop`.

Ohne zweites Handy und ohne Simulator: In der App im ☰-Menü der Startseite den **Debug-Modus** einschalten, eine Kolonne
anlegen und in der Lobby **🧪 Fahrt im Demo-Modus starten** wählen. Fünf virtuelle Fahrer fahren dann mit.

**Datenbank auf Startzustand zurücksetzen:** im Repo-Ordner `npx supabase db reset`. Das löscht
alle Daten im lokalen Backend und spielt die Migrationen neu ein. Danach in der App neu anmelden.

## Einrichtung mit eigenem Supabase-Cloud-Projekt

Alternative zum lokalen Backend, zum Beispiel für Fahrten außerhalb des eigenen WLANs. Voraussetzungen: Node.js ≥ 22 (getestet mit 26), ein kostenloses [Supabase](https://supabase.com)-Projekt,
optional ein kostenloser [OpenRouteService](https://openrouteservice.org/dev/#/signup)-API-Key und
**Expo Go** auf dem iPhone bzw. Android-Handy.

### 1. Supabase-Projekt

```powershell
npx supabase login
npx supabase link --project-ref <project-ref>
npx supabase db push                      # spielt supabase/migrations/ ein
npx supabase functions deploy route geocode   # Straßenrouting und Adresssuche über OpenRouteService (HeiGIT)
npx supabase secrets set ORS_API_KEY=<key>
```

Im Supabase-Dashboard zusätzlich:

- **Authentication → Sign In / Providers:** „Allow anonymous sign-ins“ aktivieren (Anmeldung nur mit Anzeigename).
- **Realtime → Settings:** „Allow public access“ deaktivieren, damit nur private Kanäle mit RLS erlaubt sind.

Ohne ORS-Key funktioniert alles außer Straßenrouting und Adresssuche: Routen erscheinen dann als Luftlinie, Ziel und
Wegpunkte setzt man per Tipp auf die Karte. Hinweis: OpenRouteService ist nur noch unter `api.heigit.org` erreichbar,
`api.openrouteservice.org` antwortet seit November 2026 mit 410. Der bisherige ORS-Key funktioniert dort weiter.

### 2. App starten

```powershell
cd app
copy .env.example .env    # EXPO_PUBLIC_SUPABASE_URL und EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY eintragen
npm install
npx expo start            # QR-Code mit Expo Go scannen (anderes Netz: npx expo start --tunnel)
```

### 3. Simulator (ohne echte Fahrt)

```powershell
cd simulator
copy .env.example .env    # gleiche Werte wie in app/.env
npm install
npm start -- --code K7X2QP --vehicles 4 --speed 80
```

Die virtuellen Fahrzeuge (Marie, Tim, Sarah, Lea) treten per Code bei, warten auf „Fahrt starten“ (auch wenn die
Kolonne gerade zwischen zwei Fahrten ist) und fahren dann entlang der Hauptroute. Tasten im Terminal: **l** = Lea hält an einer Ampel (Abriss), **c** = Lea holt auf,
**p** = Pause, **q** = Beenden. Tipp: Startet die Route am eigenen Standort, liegen die echten
Handys am Anfang der Kolonne.

### 4. Eigene iOS-App im iPhone-Simulator (ohne Expo Go)

Ein eigenständiger Release-Build mit eingebautem JavaScript-Bundle läuft im iPhone-Simulator, ohne Expo Go
und ohne laufenden Entwicklungsserver. Gebaut wird in der Cloud mit EAS Build (Profil `ios-simulator` in
`app/eas.json`). Ein Apple-Entwicklerkonto ist dafür nicht nötig, wohl aber Xcode für den Simulator.

Einmalig:

1. **Xcode** aus dem Mac App Store installieren, einmal öffnen und unter *Settings → Components* eine
   iOS-Simulator-Runtime laden. Danach `sudo xcode-select -s /Applications/Xcode.app` ausführen.
2. Kostenloses Konto auf [expo.dev](https://expo.dev) anlegen, dann im Ordner `app`:

```bash
npx eas-cli@latest login
npx eas-cli@latest init        # verknüpft das Projekt, trägt extra.eas.projectId in app.json ein (committen)
npx eas-cli@latest env:create --environment preview --name EXPO_PUBLIC_SUPABASE_URL --value https://<project-ref>.supabase.co --visibility plaintext
npx eas-cli@latest env:create --environment preview --name EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY --value sb_publishable_... --visibility plaintext
```

Die Werte sind dieselben wie in `app/.env`. Die lokale `.env` wird nicht hochgeladen, der Cloud-Build bekommt
sie nur über die EAS-Umgebung `preview`. Als Backend gehen das Supabase-Cloud-Projekt (https) oder ein lokales
Supabase aus Docker auf demselben Mac über `http://127.0.0.1:54321`: Der Simulator nutzt das Netzwerk des Mac, und
der Release-Build erlaubt lokale Verbindungen (`NSAllowsLocalNetworking`). Ein echtes iPhone erreicht das lokale
Backend über die LAN-IP des Mac, siehe Abschnitt 5.

Alternativ lässt sich mit installiertem Xcode ohne Expo-Konto lokal bauen. Dabei werden die Werte aus `app/.env`
eingebaut: `npx expo run:ios --configuration Release`. Der Befehl schreibt die Skripte `ios` und `android` in
`app/package.json` auf `expo run:…` um, diese Änderung bitte nicht committen.

Bauen und starten:

```bash
cd app
npm run build:ios-sim     # Cloud-Build, dauert etwa 10–20 Minuten
npm run run:ios-sim       # lädt den letzten Build, startet den Simulator und installiert die App
```

Im Simulator den Standort unter *Features → Location* setzen (z. B. *Custom Location* oder *Freeway Drive*).
Einladungs-QR-Codes nutzen im eigenen Build das Schema `rollout://`, Expo Go öffnet sie nicht.

### 5. Eigene App auf einem echten iPhone (Mac als Backend)

Der Mac ist dabei gleichzeitig Build-Rechner und Backend-Server. Das iPhone muss im selben WLAN sein. Ein kostenloses
Apple-Konto reicht.

Voraussetzungen:

- Xcode mit angemeldeter Apple-ID (*Settings → Accounts*). Am iPhone den **Entwicklermodus** einschalten
  (*Einstellungen → Datenschutz & Sicherheit*) und das iPhone per Kabel einmal mit dem Mac koppeln.
- Lokales Supabase läuft (`npx supabase start`).
- In `app/.env` steht die **LAN-IP des Mac**, nicht `127.0.0.1`: `EXPO_PUBLIC_SUPABASE_URL=http://<LAN-IP>:54321`
  (IP mit `ipconfig getifaddr en0`). Die Werte werden beim Bauen eingebaut. Wechselt der Mac das Netz oder die IP,
  muss neu gebaut werden.

Bauen und installieren (im Ordner `app`; Team-ID und UDID anpassen, die UDID zeigt `xcrun devicectl list devices`):

```bash
npx expo prebuild --platform ios --clean         # erzeugt app/ios/ (nicht im Git)
cd ios
xcodebuild -workspace Rollout.xcworkspace -scheme Rollout -configuration Release \
  -destination id=<UDID> -derivedDataPath build \
  -allowProvisioningUpdates DEVELOPMENT_TEAM=<TEAM-ID>
xcrun devicectl device install app --device <UDID> build/Build/Products/Release-iphoneos/Rollout.app
xcrun devicectl device process launch --device <UDID> de.rollout.app
cd .. && git checkout -- package.json            # falls expo die Skripte umgeschrieben hat
```

`-allowProvisioningUpdates` legt das Provisioning-Profil für `de.rollout.app` beim ersten Mal an. Ohne diese Option
scheitert der Build mit „No profiles for 'de.rollout.app' were found“, auch `npx expo run:ios --device` läuft dann
in diesen Fehler. Schlägt `devicectl device install` einmal mit `IXRemoteErrorDomain` fehl, iPhone entsperren und
den Befehl wiederholen.

Grenzen der kostenlosen Signatur:

- Beim ersten Start am iPhone dem Entwickler vertrauen: *Einstellungen → Allgemein → VPN und Geräteverwaltung*.
- Die Installation läuft nach **7 Tagen** ab, dann neu bauen und installieren.
- Höchstens **3 selbst signierte Apps** gleichzeitig auf dem Gerät.

Sicherheit: In diesem Aufbau lauschen API, Datenbank (Port 54322, Passwort `postgres`) und Studio (54323) auf allen
Netzwerkschnittstellen des Mac, ohne TLS. Nur in einem vertrauenswürdigen WLAN nutzen und die macOS-Firewall
einschalten. Für den echten Betrieb gehört das Backend in die Cloud bzw. auf einen gehärteten Server.

## Lokal testen ohne Cloud (Docker + Android-Emulator / iPhone)

Für Tests braucht es kein Supabase-Cloud-Projekt. Das komplette Backend läuft lokal in Docker. Getestet unter
Windows 11 mit Docker Desktop, Android Studio und Expo Go.

```powershell
npx supabase start          # Docker Desktop muss laufen; spielt die Migration automatisch ein
npx supabase status         # zeigt API-URL und Publishable Key (lokale Standardwerte, kein Geheimnis)
```

- **`app/.env`:** `EXPO_PUBLIC_SUPABASE_URL=http://<LAN-IP des PCs>:54321` und den lokalen Publishable Key eintragen.
  Mit der LAN-IP (z. B. `192.168.x.y`, siehe `ipconfig`) erreichen Emulator *und* iPhone dasselbe Backend.
- **`simulator/.env`:** `SUPABASE_URL=http://127.0.0.1:54321` und derselbe Key.
- **Android-Emulator:** In Android Studio im *Device Manager* ein Gerät anlegen und starten. Danach
  `cd app; npx expo start --android`, Expo Go wird dabei automatisch installiert. Den GPS-Standort setzt du
  im Emulator unter *Extended Controls → Location* oder per `adb emu geo fix <lng> <lat>`.
- **iPhone:** Expo Go aus dem App Store installieren. Es muss im selben WLAN wie der PC sein. Dann
  `cd app; npx expo start` und den QR-Code mit der Kamera scannen. Ein Mac ist dafür nicht nötig.
  Fragt Windows nach einer Firewall-Freigabe für Node.js oder Docker, bitte zulassen (Ports 8081 und 54321).
- **Studio:** Unter http://127.0.0.1:54323 lassen sich Tabellen und Daten direkt ansehen.
- Straßenrouting und Adresssuche: `supabase/functions/.env.example` nach `supabase/functions/.env` kopieren und
  `ORS_API_KEY` eintragen. Die Datei ist von Git ausgeschlossen, der Key gehört nie in die `.env.example`.
  `npx supabase start` lädt sie automatisch. Nach Änderungen am Key oder an den Edge Functions:
  `npx supabase stop` und dann `npx supabase start`. Ohne Key zeigt die App Routen als Luftlinie.

Hinweis: Ein frisch angelegter Emulator aktualisiert in den ersten Minuten die Google Play-Dienste. Android
beendet dabei Expo Go einmalig, weil die Karte die Play-Dienste nutzt. Einfach neu öffnen.

## App ausprobieren

Vollständiger Ablauf mit zwei Handys (A und B) und dem Simulator:

| Schritt | In der App |
|---|---|
| 1 | Handy A (Ersteller): **Kolonne erstellen** → Assistent: Treffpunkt (📍 Mein Standort) → Ziel per Adresssuche („Nürburgring“) → Zwischenstopps überspringen → Name übernehmen → Erstellen → Code direkt im Einladen-Schritt; Simulator mit dem Code starten |
| 2 | Lobby → **Fahrt starten** → simulierte Fahrzeuge fahren los |
| 3 | Handy B: QR-Code mit der Kamera scannen (oder **Beitreten → QR-Code scannen**) → erscheint als Mitglied |
| 4 | Handy A: Lobby → **🔑 Rechte** → Person B das Recht **„Ziel und Wegpunkte ändern“** geben (B wird damit als Moderator angezeigt), über 👥 → „Mehr …“ Marie als **Führungsfahrzeug** markieren |
| 5 | Handy B: **⋯ → 🧪 Demo-Modus starten** → eigenes Fahrzeug fährt am Ende der Kolonne mit. Oben zeigt die **Routenansage** den nächsten Abbiegehinweis, die Distanz zum Ziel, die Ankunftszeit und das nächste Fahrzeug |
| 6 | Handy B: **🔴 Anhalten (Ampel)** → nach ca. 1 Minute „Anschluss verloren“ (beim Ersteller: Abriss-Hinweis) |
| 7 | Handy B: **Route zur Gruppe** → orange Straßenroute mit Abbiegehinweis → **🟢 Aufholen** → „Du bist wieder bei …“ |
| 8 | Handy B (Moderator): ✏️ Wegpunkt ändern → Banner „Route geändert von …“ auf allen Geräten |
| 9 | Optional: **⚠️ Panne** antippen → Status erscheint bei allen am Fahrzeug |
| 10 | Handy A: **⋯ → 🏁 Fahrt beenden** → Positionen gelöscht, Demo-Modus endet. Danach in der Lobby **Neue Fahrt planen**: Mitglieder und Code bleiben |

### Demo-Modus

Der Demo-Modus ersetzt **nur auf dem eigenen Gerät** das GPS durch eine simulierte Fahrt entlang der Hauptroute.
Er startet 100 m hinter dem letzten Fahrzeug und fährt im Tempo der Kolonne mit. Ohne Konsequenzen:

- Er braucht keine Standortberechtigung und schreibt nichts Zusätzliches in die Datenbank. Gespeichert wird nur die
  simulierte statt der echten Position, und die wird beim Fahrtende wie immer gelöscht.
- Er ist nirgends gespeichert und endet mit „Demo beenden“, mit dem Fahrtende oder beim Schließen der App.
- Das eigene Fahrzeug trägt das Label **DEMO**, das violette Panel macht den Modus jederzeit sichtbar.
- Die Karte hält im Demo-Modus alle Fahrzeuge automatisch im Bild. Wer die Karte selbst verschiebt, pausiert das
  Mitführen für 15 Sekunden.

**Ohne Simulator:** Im Debug-Modus (☰-Menü der Startseite) startet die Lobby mit **🧪 Fahrt im Demo-Modus starten**
eine **Demo-Kolonne**. Fünf virtuelle Fahrer tauchen in Straßen bis 2 km um den eigenen Standort auf (ohne Standort
bis 1 km um den Treffpunkt), fahren zum Treffpunkt, warten aufeinander und fahren dann gemeinsam die Hauptroute.
Die Fahrer laufen in der App; wird sie beendet, bleiben sie bis zum Fahrtende als Mitglieder ohne Signal stehen.

Der Simulator (`npm start -- --code …`) bleibt für die übrigen Fahrzeuge zuständig. Seine Taste **l** lässt weiterhin
Lea zurückfallen, falls der Abriss bei einem fremden Fahrzeug gezeigt werden soll.

## Funktionen während der Fahrt

- **Routenansage:** Leiste über dem Panel der Live-Karte wie bei einem Navi: nächster Abbiegehinweis mit Entfernung,
  Distanz bis zum Ziel, Ankunftszeit und klein der Abstand zum nächsten Fahrzeug. Mehr als 1 km neben der Route
  steht dort „Abseits der Route“ mit der Distanz zum Ziel.
- **Schnellstatus** (⛽ Tankstopp, 🚬 Pause, ⚠️ Panne): ein Tipp auf der Live-Karte, erneuter Tipp hebt ihn auf.
  Er erscheint bei allen am Fahrzeug und in der Teilnehmerliste und verschwindet nach 10 Minuten.
- **⋯-Menü:** Standortfreigabe pausieren/fortsetzen, Demo-Modus, Zur Lobby, Zur Übersicht, Fahrt beenden (nur Ersteller).
  Pausieren löscht die gespeicherte Position sofort, die anderen sehen „Freigabe pausiert“.
- **Live-Karte verlassen:** „‹“ oben rechts, die Android-Zurück-Taste oder „Zur Lobby“ im ⋯-Menü führen in die Lobby,
  die Fahrt läuft weiter. Über „Zur Übersicht“ geht es zur Startseite. Dort wird der eigene Standort erst wieder geteilt,
  wenn man die Kolonne öffnet.
- **Kolonne erstellen per Assistent:** Pro Bildschirm eine Frage (Treffpunkt → Ziel → Zwischenstopps → Name →
  Zusammenfassung → Einladen) mit Fortschrittsanzeige. Zurück/Weiter behalten alle Eingaben, „Weiter“ ist erst bei
  gültigem Schritt aktiv. Der Treffpunkt ist Pflicht, damit immer eine Hauptroute entsteht. Ohne ORS-Key: Tipp auf die
  Karte statt Adresssuche. „Neue Fahrt planen“ nutzt denselben Assistenten ohne Name und Einladen, vorausgefüllt mit der
  letzten Route. Die Route während der Fahrt (✏️) wird weiter im kompakten Editor geändert.
- **Mehrere Fahrten pro Kolonne:** Eine Kolonne ist eine dauerhafte Gruppe. Nach „Fahrt beenden“ bleiben Mitglieder,
  Rollen und Einladungscode erhalten. Ersteller und Moderatoren planen in der Lobby mit **Neue Fahrt planen** die
  nächste Fahrt. Vergangene Fahrten stehen als Verlauf in der Lobby. Beitreten per Code geht auch zwischen zwei Fahrten.
- **Teilnehmerliste → „Mehr …“:** Führungs-/Schlussfahrzeug markieren (Ersteller, Moderatoren) und
  Ersteller-Rolle übertragen (nur Ersteller; die bisherige Person wird Moderator).
- **Verbindungsanzeige:** Bricht die Realtime-Verbindung ab, erscheint „Verbindung unterbrochen – verbinde neu“.
  Nach dem Neuverbinden werden Änderungen automatisch nachgeladen.
- **Konto sichern** (Profil & Fahrzeug): E-Mail-Adresse per 6-stelligem Code mit dem anonymen Konto verknüpfen.
  Danach im Willkommensbildschirm mit „Mit E-Mail-Code anmelden“ auf jedem Gerät anmelden. Lokal landen
  die E-Mails in Mailpit unter http://127.0.0.1:54324.

## Tests

Jeden Block im Repo-Ordner starten. Docker und Backend sind dafür nicht nötig.

```powershell
# App, 844 Tests: Domänenlogik, Screens, Realtime-Kanal, Rechte, Routenansage, Demo
cd app
npm install
npm test
npm run typecheck
npm run lint
```

```powershell
# Datenbank und Edge Functions, 153 Tests: Migrationen, Rechtematrix, Sperrliste, mehrere Fahrten (PGlite)
cd supabase/tests
npm install
npm test
```

```powershell
# Simulator, 13 Tests: Bewegungslogik und Optionen
cd simulator
npm install
npm test
```

## Bekannte Grenzen des Prototyps

- Standort nur im Vordergrund. Das Display bleibt während der Fahrt an (`expo-keep-awake`).
- Das lokale Backend aus Docker ist nicht gehärtet: Standardschlüssel, DB-Passwort `postgres`, kein TLS, Ports im
  ganzen LAN erreichbar. Die Daten liegen im Klartext und sind nur über RLS geschützt.
- Fahrer der Demo-Kolonne laufen im App-Prozess. Wird die App beendet, bleiben sie bis zum Fahrtende als Mitglieder
  ohne Signal in der Kolonne und zählen in der Teilnehmerzahl mit.
- Positions-Broadcasts enthalten die `user_id` des Absenders. Der Server prüft nur die Kolonnenmitgliedschaft,
  nicht den Absender selbst. Ein manipulierter Client könnte also Positionen anderer Mitglieder *derselben*
  Kolonne vortäuschen. Die DB-Positionen sind davon nicht betroffen (RLS: nur eigene Zeile).
- Realtime cacht Kanalrechte pro Verbindung. Eine entfernte Person wird von der App sofort aus dem Kanal
  genommen; ein manipulierter Client könnte bis zum Reconnect weiter Broadcasts empfangen.
- Nicht gesicherte (anonyme) Konten sind an das Gerät gebunden. Abmelden heißt dann: Zugriff auf alte Kolonnen weg.
- Der Einladungs-QR-Code öffnet die App in Expo Go direkt über die Handykamera. Er enthält die Adresse des
  Dev-Servers und funktioniert daher nur, solange dieser läuft.

## Team

- Nikolas
- Denzel

## Lizenz

Copyright (c) 2026 Nikolas und Denzel. Veröffentlicht unter der [PolyForm Strict License 1.0.0](LICENSE.md).

Kurz gesagt: Ansehen, Ausführen und Testen ist für nicht kommerzielle Zwecke erlaubt, ausdrücklich auch an
Bildungseinrichtungen. Weitergeben, Verändern, darauf Aufbauen und kommerzielle Nutzung sind ohne unsere Zustimmung nicht
erlaubt. Verbindlich ist der Lizenztext. Eingebundene Bibliotheken stehen unter ihren eigenen Lizenzen.

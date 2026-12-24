# Rollout – Beschreibung der App

Was die App macht, wie sie aufgebaut ist und wie die wichtigsten Teile funktionieren. Installation und Start stehen in
der [README](README.md).

1. [Idee](#1-idee)
2. [Funktionen](#2-funktionen)
3. [Rollen und Rechte](#3-rollen-und-rechte)
4. [Architektur](#4-architektur)
5. [Datenmodell](#5-datenmodell)
6. [Lebenszyklus einer Kolonne](#6-lebenszyklus-einer-kolonne)
7. [Abriss-Erkennung](#7-abriss-erkennung)
8. [Bedienung während der Fahrt](#8-bedienung-während-der-fahrt)
9. [Datenschutz und Sicherheit](#9-datenschutz-und-sicherheit)

## 1. Idee

Bei gemeinsamen Ausfahrten mit mehreren Fahrzeugen reißt die Kolonne leicht ab: durch rote Ampeln, dichten Verkehr,
Baustellen oder verpasste Abfahrten. Sich dann per Live-Standort im Messenger, Anruf oder Warten am Straßenrand
wiederzufinden, ist umständlich und lenkt beim Fahren ab.

Rollout richtet sich an Autoclubs, Freundeskreise und alle, die mit mehreren Fahrzeugen unterwegs sind. Alle sehen sich
live auf einer Karte mit gemeinsamer Route und können sich mit zwei Taps zu einem bestimmten Fahrzeug navigieren lassen.

Das Kartenbild ist an Life360 angelehnt, der Zweck ist ein anderer:

| | Life360 | Rollout |
|---|---|---|
| Zweck | Dauerhafte Ortung von Familie und Freunden | Gemeinsame Fahrt mit gemeinsamer Route |
| Standortfreigabe | Dauerhaft im Hintergrund | Nur während einer aktiven Fahrt, danach gelöscht |
| Kernfrage | „Wo ist wer?“ | „Wie bleibe ich auf der Route und finde zurück zur Gruppe?“ |
| Nutzung | Meist im Stand | Während der Fahrt, daher ablenkungsarm |

## 2. Funktionen

| Bereich | Was die App kann |
|---|---|
| Einstieg | Anonym mit Anzeigename und Fahrzeug starten, Konto später optional per E-Mail-Code sichern |
| Kolonne anlegen | Assistent: Treffpunkt → Ziel → Zwischenstopps → Name → Zusammenfassung → Einladen |
| Beitreten | Per 6-stelligem Code, Link oder QR-Code |
| Live-Karte | Alle Fahrzeuge und die gemeinsame Hauptroute, Folge-Kamera mit Kompass |
| Routenansage | Nächster Abbiegehinweis, Restdistanz, Ankunftszeit und Abstand zum nächsten Fahrzeug |
| Abriss-Erkennung | Hinweis, wenn jemand den Anschluss verliert, dazu **Route zur Gruppe** |
| Navigation zu einem Fahrzeug | Route zu einem Ziel, das sich bewegt, laufend neu berechnet |
| Route ändern | Ziel und Wegpunkte auch während der Fahrt ändern, alle bekommen einen Hinweis |
| Schnellstatus | Tankstopp, Pause oder Panne mit einem Tipp, 10 Minuten sichtbar |
| Mehrere Fahrten | Die Kolonne ist eine dauerhafte Gruppe, vergangene Fahrten stehen im Verlauf |
| Verwaltung | Einzelrechte vergeben, Führungs- und Schlussfahrzeug markieren, entfernen und sperren |
| Darstellung | Heller und dunkler Modus, die Karte folgt auf Wunsch dem Sonnenstand |
| Ausprobieren ohne Fahrt | Demo-Modus, Demo-Kolonne und Simulator mit virtuellen Fahrzeugen |

## 3. Rollen und Rechte

Gespeichert sind zwei Rollen: **Ersteller** und **Mitglied**. Der Ersteller kann jeder Person einzelne Rechte geben. Wer
mindestens eines hat, wird als **Moderator** angezeigt.

| Aktion | Ersteller | Mitglied |
|---|:---:|:---:|
| Karte und Route sehen, zu einem Fahrzeug navigieren | ✅ | ✅ |
| Schnellstatus senden, eigene Standortfreigabe pausieren | ✅ | ✅ |
| Einladen (Code sehen und teilen) | ✅ | mit Einzelrecht |
| Ziel und Wegpunkte ändern | ✅ | mit Einzelrecht |
| Neue Fahrt planen | ✅ | mit Einzelrecht |
| Mitglieder entfernen | ✅ | mit Einzelrecht, nur Personen ohne eigene Rechte |
| Führungs- und Schlussfahrzeug markieren | ✅ | mit Einzelrecht |
| Fahrt starten und beenden | ✅ | mit Einzelrecht |
| Rechte vergeben, Sperren aufheben | ✅ | ❌ |
| Ersteller-Rolle übertragen, Kolonne löschen | ✅ | ❌ |
| Kolonne verlassen | erst nach Übertragen der Rolle | ✅ |

Verbindlich geprüft wird auf dem Server. Die App blendet nicht erlaubte Aktionen nur zusätzlich aus.

## 4. Architektur

```mermaid
flowchart TB
  subgraph Phone["📱 App (React Native / Expo)"]
    UI["Screens und Komponenten"]
    Hooks["Hooks<br/>Kolonnenzustand, Analyse, Routenansage"]
    Domain["domain/<br/>reine Logik ohne Netzwerk"]
    Services["services/<br/>Supabase, Routing, Standort"]
    UI --> Hooks
    Hooks --> Domain
    Hooks --> Services
  end
  subgraph Supabase["Supabase"]
    Auth["Auth"]
    DB[("PostgreSQL<br/>Row Level Security")]
    RT["Realtime"]
    Fn["Edge Functions<br/>route, geocode"]
    DB -. "Änderungen" .-> RT
  end
  Services --> Auth
  Services --> DB
  Services <--> RT
  Services --> Fn
  Fn --> ORS["OpenRouteService<br/>Routen und Adresssuche"]
  Sim["🖥️ Simulator (Node.js)"] --> DB
  Sim --> RT
```

- **Der Server entscheidet über Rechte.** Lesen ist per Row Level Security abgesichert. Verwaltungsaktionen laufen über
  Datenbankfunktionen, die die Berechtigung selbst prüfen.
- **Live-Positionen gehen an der Datenbank vorbei.** Jede App sendet ihre Position alle 2,5 Sekunden über einen privaten
  Realtime-Kanal. Nur alle 25 Sekunden wird die letzte Position gespeichert, damit später Dazukommende sofort alle
  Fahrzeuge sehen.
- **Die Hauptroute wird einmal berechnet.** Das macht das Gerät, das die Route ändert. Die anderen bekommen den fertigen
  Verlauf über die Datenbank. Abbiegehinweise holt jedes Gerät einmal je Routenversion.
- **Die Rechenlogik ist unabhängig.** Distanzen, Reihenfolge, Abriss und Rechte liegen in `app/src/domain/`, ohne React
  und Netzwerk, und sind durch Unit-Tests abgedeckt.

```mermaid
sequenceDiagram
  participant A as 📱 Handy A
  participant RT as Realtime-Kanal der Kolonne
  participant DB as PostgreSQL
  participant B as 📱 Handy B
  loop alle 2,5 s
    A->>RT: Position senden
    RT-->>B: Position von A
  end
  loop alle 25 s
    A->>DB: letzte Position speichern
  end
  Note over B: Anschluss verloren → „Route zur Gruppe“
  B->>B: Route zum Fahrzeug berechnen lassen,<br/>neu nach 30 s oder wenn sich das Ziel 200 m bewegt
  Note over A,DB: Fahrt beenden → alle Positionen werden gelöscht
```

## 5. Datenmodell

```mermaid
erDiagram
  PROFILES ||--o{ CONVOY_MEMBERS : "ist Mitglied"
  CONVOYS ||--o{ CONVOY_MEMBERS : "hat"
  CONVOYS ||--|| CONVOY_INVITES : "Einladungscode"
  CONVOY_MEMBERS ||--o{ CONVOY_PERMISSIONS : "Einzelrechte"
  CONVOY_MEMBERS ||--o| POSITIONS : "letzte Position"
  CONVOYS ||--o{ WAYPOINTS : "Route"
  CONVOYS ||--o{ TRIPS : "Verlauf"
  CONVOYS ||--o{ CONVOY_EVENTS : "Ereignisse"
  CONVOYS ||--o{ CONVOY_BANS : "Sperrliste"
```

| Tabelle | Inhalt |
|---|---|
| `profiles` | Anzeigename und Fahrzeug |
| `convoys` | Kolonne mit Status und aktueller Hauptroute |
| `convoy_invites` | Einladungscode, nur mit Einladerecht lesbar |
| `convoy_members` | Mitgliedschaft, Rolle, Fahrzeugmarkierung, Schnellstatus, Freigabe pausiert |
| `convoy_permissions` | Vergebene Einzelrechte |
| `waypoints` | Treffpunkt, Zwischenstopps und Ziel in Reihenfolge |
| `positions` | Letzte Position je Mitglied, nur während einer Fahrt |
| `trips` | Zusammenfassung beendeter Fahrten ohne Positionen |
| `convoy_events` | Ereignisse für Hinweise in der App |
| `convoy_bans` | Entfernte Personen, die nicht erneut beitreten dürfen |

## 6. Lebenszyklus einer Kolonne

```mermaid
stateDiagram-v2
  state "Geplant" as planned
  state "Aktiv" as active
  state "Beendet" as ended
  [*] --> planned: Kolonne anlegen
  planned --> active: Fahrt starten
  active --> ended: Fahrt beenden
  ended --> planned: Neue Fahrt planen
  planned --> [*]: Kolonne löschen
  ended --> [*]: Kolonne löschen
```

Der Standort wird nur im Status „Aktiv“ geteilt. Mitglieder, Rechte und Einladungscode bleiben über mehrere Fahrten
erhalten.

## 7. Abriss-Erkennung

1. Jede Fahrzeugposition wird auf die Hauptroute projiziert. Daraus ergibt sich die zurückgelegte Strecke und damit die
   Reihenfolge der Kolonne. Ohne Route zählt die Luftlinie zum Ziel.
2. Für jedes Fahrzeug wird der Abstand zum Vordermann bestimmt: entlang der Route, mindestens aber die Luftlinie
   (Haversine-Formel).
3. Liegt der Abstand länger als 10 Sekunden über 1 km, gilt das Fahrzeug als abgerissen. Die Wartezeit fängt
   GPS-Sprünge ab.
4. Unter 150 m gehört es wieder zur Gruppe.

Kommt länger als 15 Sekunden keine Position an, wird das Fahrzeug ausgegraut als „Signal verloren“ angezeigt.

Der Code dazu steht in [`convoyOrder.ts`](app/src/domain/convoyOrder.ts) und [`geo.ts`](app/src/domain/geo.ts).

## 8. Bedienung während der Fahrt

- Die Navigation zu einem Fahrzeug braucht höchstens zwei Taps.
- Bedienelemente sind mindestens 48 × 48 dp groß.
- Während der Fahrt ist keine Texteingabe nötig.
- Rollen, Status und Fahrzeuge sind nie nur an der Farbe erkennbar, sondern immer auch an Symbol oder Text.
- Farbkontraste folgen WCAG 2.1 AA, in hellem und dunklem Modus.
- Die Hauptroute und die Route zu einem Fahrzeug haben verschiedene Farben.

Die App sollte während der Fahrt nur von Mitfahrenden oder im Stand bedient werden.

## 9. Datenschutz und Sicherheit

- Der Standort wird nur während einer aktiven Fahrt und nur bei geöffneter App geteilt. Die Freigabe lässt sich jederzeit
  pausieren.
- Gespeichert wird höchstens die letzte Position, kein Verlauf. Mit dem Ende der Fahrt wird sie gelöscht.
- Nur Mitglieder derselben Kolonne können Positionen, Route und Teilnehmende sehen.
- Jede Person kann nur ihre eigene Position speichern.
- Der API-Key für OpenRouteService liegt nur auf dem Server, nie in der App.

Bekannte Einschränkungen stehen in der [README](README.md#bekannte-grenzen-des-prototyps).

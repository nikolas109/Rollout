import type { RealtimeChannel } from '@supabase/supabase-js';
import { parseExitNotice, type ExitNotice } from '@/domain/convoyExit';
import { prepareTopic, releaseChannel } from '@/lib/realtime';
import { errorMessage, supabase } from '@/lib/supabase';

type Listener = (notice: ExitNotice) => void;

/**
 * Ein geteilter Kanal je Person: alle Listener, der Kanal (sobald geöffnet), ob er schon geschlossen wurde und ob der
 * letzte Öffnungsversuch fehlgeschlagen ist (dann öffnet die nächste Anmeldung neu, die Listener bleiben erhalten)
 */
type Hub = { listeners: Set<Listener>; channel: RealtimeChannel | null; closed: boolean; failed: boolean };

/** App-weit höchstens ein Kanal "user:<id>"; mehrere gleichzeitig gemountete Kolonnen teilen ihn */
const hubs = new Map<string, Hub>();

/** Öffnet den Kanal des Hubs; schlägt die Vorbereitung fehl (z. B. offline), wird der Hub als fehlgeschlagen markiert */
function openChannel(userId: string, hub: Hub): void {
  const topic = `user:${userId}`;
  hub.failed = false;
  prepareTopic(topic)
    .then(() => {
      if (hub.closed) return;
      hub.channel = supabase
        .channel(topic, { config: { private: true } })
        .on('broadcast', { event: 'convoy_exit' }, ({ payload }) => {
          const notice = parseExitNotice(payload);
          if (!notice || hub.closed) return;
          // Kopie: Ein Listener kann sich beim Verarbeiten abmelden
          for (const listener of [...hub.listeners]) listener(notice);
        })
        .subscribe((state, err) => {
          if (err) console.warn('Persönlicher Kanal:', state, err.message);
        });
    })
    .catch((e) => {
      console.warn('Persönlicher Kanal konnte nicht geöffnet werden', errorMessage(e));
      if (!hub.closed) hub.failed = true;
    });
}

function closeHub(userId: string, hub: Hub): void {
  hub.closed = true;
  if (hubs.get(userId) === hub) hubs.delete(userId);
  if (hub.channel) releaseChannel(`user:${userId}`, hub.channel);
}

/**
 * Persönlicher privater Kanal "user:<id>": Der Server meldet hier nur der betroffenen Person, dass sie entfernt
 * wurde, die Kolonne gelöscht wurde oder sie sie auf einem anderen Gerät verlassen hat (Migration „Sperrliste“).
 * Ersetzt das ungefilterte DELETE-Abo auf convoy_members, über das jede App alle Austritte sah.
 *
 * Alle Aufrufer derselben Person teilen sich einen Kanal (Listener-Registrierung, Referenzzählung): Liegen zwei
 * Kolonnen gleichzeitig im Stack (z. B. Einladungslink aus einer Kolonne heraus geöffnet), darf das Öffnen der
 * zweiten den Kanal der ersten nicht ersetzen. Jeder Listener bekommt alle Hinweise und filtert nach convoyId.
 * Mit dem letzten Listener wird der Kanal abgemeldet. Bei Personenwechsel (Abmelden, anderes Konto) melden die
 * Screens sich mit der alten ID ab und mit der neuen an; ein erneuertes Token setzt supabase-js selbst im Kanal.
 * Liefert eine Funktion zum Abmelden.
 */
export function watchExitNotices(userId: string, onNotice: Listener): () => void {
  let hub = hubs.get(userId);
  if (!hub) {
    hub = { listeners: new Set(), channel: null, closed: false, failed: false };
    hubs.set(userId, hub);
    openChannel(userId, hub);
  } else if (hub.failed) {
    // Letzter Öffnungsversuch gescheitert: neu öffnen; bereits registrierte Listener bekommen danach ebenfalls Hinweise
    openChannel(userId, hub);
  }
  const current = hub;
  // Eigene Funktion je Registrierung: derselbe Callback darf mehrfach angemeldet sein
  const listener: Listener = (notice) => onNotice(notice);
  current.listeners.add(listener);

  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    current.listeners.delete(listener);
    if (current.listeners.size === 0) closeHub(userId, current);
  };
}

// QA: Referenzzählung des geteilten Kanals "user:<id>" (Befund 3) – Abmelden/erneutes Öffnen schnell hintereinander,
// Abmelden vor dem Öffnen, Hinweise während einer laufenden Abmeldung, Personenwechsel, keine Reste nach dem letzten Listener.
import { watchExitNotices } from '../exitNoticeService';

type Handler = { type: string; filter: { event?: string }; cb: (msg: { payload: unknown }) => void };
type FakeChannel = { topic: string; handlers: Handler[]; removed: boolean; subscribed: number };

jest.mock('@/lib/supabase', () => {
  const channels: FakeChannel[] = [];
  // Abmeldungen laufen, bis der Test sie freigibt (simuliert langsames removeChannel)
  const pending: (() => void)[] = [];
  const control = { slowRemoval: false };
  return {
    __channels: channels,
    __pending: pending,
    __control: control,
    errorMessage: String,
    supabase: {
      channel(topic: string) {
        const ch = {
          topic: `realtime:${topic}`,
          handlers: [] as Handler[],
          removed: false,
          subscribed: 0,
          on(type: string, filter: Handler['filter'], cb: Handler['cb']) {
            ch.handlers.push({ type, filter, cb });
            return ch;
          },
          subscribe() {
            ch.subscribed++;
            return ch;
          },
        };
        channels.push(ch);
        return ch;
      },
      getChannels: () => channels.filter((c) => !c.removed),
      removeChannel: (ch: FakeChannel) => {
        if (!control.slowRemoval) {
          ch.removed = true;
          return Promise.resolve('ok');
        }
        return new Promise((resolve) => {
          pending.push(() => {
            ch.removed = true;
            resolve('ok');
          });
        });
      },
      realtime: { setAuth: async () => undefined },
    },
  };
});

const mock = jest.requireMock('@/lib/supabase');
const channels: FakeChannel[] = mock.__channels;
const pending: (() => void)[] = mock.__pending;
const control: { slowRemoval: boolean } = mock.__control;
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};
const live = (userId: string) => channels.filter((c) => c.topic === `realtime:user:${userId}` && !c.removed);
const all = (userId: string) => channels.filter((c) => c.topic === `realtime:user:${userId}`);
const send = (ch: FakeChannel, convoyId: string, reason: string) =>
  ch.handlers.find((h) => h.type === 'broadcast' && h.filter.event === 'convoy_exit')!.cb({ payload: { convoy_id: convoyId, reason } });

afterEach(() => {
  control.slowRemoval = false;
  while (pending.length) pending.shift()!();
});

test('zwei Listener: genau ein Kanal; beide bekommen jeden Hinweis; erst der letzte meldet ab', async () => {
  const a = jest.fn();
  const b = jest.fn();
  const stopA = watchExitNotices('qa1', a);
  const stopB = watchExitNotices('qa1', b);
  await flush();
  expect(all('qa1')).toHaveLength(1);
  send(live('qa1')[0], 'K', 'removed');
  expect(a).toHaveBeenCalledTimes(1);
  expect(b).toHaveBeenCalledTimes(1);

  stopA();
  stopA(); // doppeltes Abmelden zählt nicht doppelt
  expect(live('qa1')).toHaveLength(1);
  send(live('qa1')[0], 'K', 'deleted');
  expect(a).toHaveBeenCalledTimes(1);
  expect(b).toHaveBeenCalledTimes(2);

  stopB();
  await flush();
  expect(live('qa1')).toHaveLength(0);
});

test('derselbe Callback zweimal angemeldet: Abmelden einer Registrierung lässt die andere bestehen', async () => {
  const cb = jest.fn();
  const stop1 = watchExitNotices('qa2', cb);
  const stop2 = watchExitNotices('qa2', cb);
  await flush();
  stop1();
  send(live('qa2')[0], 'K', 'removed');
  expect(cb).toHaveBeenCalledTimes(1);
  stop2();
  await flush();
  expect(live('qa2')).toHaveLength(0);
});

test('Abmelden vor dem Öffnen und sofort neu anmelden: genau ein Kanal, und er liefert an den neuen Listener', async () => {
  const old = jest.fn();
  const fresh = jest.fn();
  watchExitNotices('qa3', old)();
  const stop = watchExitNotices('qa3', fresh);
  await flush();
  expect(all('qa3')).toHaveLength(1);
  send(live('qa3')[0], 'K', 'removed');
  expect(fresh).toHaveBeenCalledTimes(1);
  expect(old).not.toHaveBeenCalled();
  stop();
  await flush();
});

test('Abmelden und erneutes Öffnen während das Abmelden noch läuft: neuer Kanal erst danach, alter liefert nichts mehr', async () => {
  const first = jest.fn();
  const stopFirst = watchExitNotices('qa4', first);
  await flush();
  const oldChannel = live('qa4')[0];

  control.slowRemoval = true;
  stopFirst();
  const second = jest.fn();
  const stopSecond = watchExitNotices('qa4', second);
  await flush();
  // Solange die Abmeldung läuft, wird kein zweiter Kanal mit gleichem Topic angelegt
  expect(all('qa4')).toHaveLength(1);
  // Hinweis, der in diesem Moment noch über den alten Kanal kommt, geht an niemanden (Kanal geschlossen)
  send(oldChannel, 'K', 'removed');
  expect(first).not.toHaveBeenCalled();
  expect(second).not.toHaveBeenCalled();

  pending.shift()!();
  await flush();
  expect(all('qa4')).toHaveLength(2);
  expect(live('qa4')).toHaveLength(1);
  const newChannel = live('qa4')[0];
  expect(newChannel).not.toBe(oldChannel);
  expect(newChannel.subscribed).toBe(1);
  send(newChannel, 'K', 'deleted');
  expect(second).toHaveBeenCalledWith({ convoyId: 'K', reason: 'deleted' });
  expect(first).not.toHaveBeenCalled();

  control.slowRemoval = false;
  stopSecond();
  await flush();
  expect(live('qa4')).toHaveLength(0);
});

test('mehrfaches Öffnen/Schließen während einer laufenden Abmeldung: am Ende genau ein lebender Kanal', async () => {
  const stop0 = watchExitNotices('qa5', jest.fn());
  await flush();
  control.slowRemoval = true;
  stop0();
  watchExitNotices('qa5', jest.fn())();
  watchExitNotices('qa5', jest.fn())();
  const last = jest.fn();
  const stopLast = watchExitNotices('qa5', last);
  pending.shift()!();
  await flush();
  expect(live('qa5')).toHaveLength(1);
  send(live('qa5')[0], 'K', 'left');
  expect(last).toHaveBeenCalledTimes(1);
  control.slowRemoval = false;
  stopLast();
  await flush();
  expect(live('qa5')).toHaveLength(0);
});

test('Personenwechsel: alter Kanal wird abgemeldet, neuer gehört zur neuen Person; erneutes Anmelden der alten öffnet neu', async () => {
  const cb = jest.fn();
  const stopOld = watchExitNotices('qa6-alt', cb);
  await flush();
  stopOld();
  const stopNew = watchExitNotices('qa6-neu', cb);
  await flush();
  expect(live('qa6-alt')).toHaveLength(0);
  expect(live('qa6-neu')).toHaveLength(1);

  // Kein Rest in der Kanal-Tabelle: die alte Person bekommt beim nächsten Anmelden einen neuen Kanal
  const stopAgain = watchExitNotices('qa6-alt', cb);
  await flush();
  expect(all('qa6-alt')).toHaveLength(2);
  expect(live('qa6-alt')).toHaveLength(1);
  stopNew();
  stopAgain();
  await flush();
});

test('Listener, der sich beim Verarbeiten abmeldet, schließt den Kanal sauber; der andere bekommt den Hinweis trotzdem', async () => {
  const other = jest.fn();
  let stopSelf: () => void;
  const self = jest.fn(() => stopSelf());
  stopSelf = watchExitNotices('qa7', self);
  const stopOther = watchExitNotices('qa7', other);
  await flush();
  send(live('qa7')[0], 'K', 'removed');
  expect(self).toHaveBeenCalledTimes(1);
  expect(other).toHaveBeenCalledTimes(1);
  stopOther();
  await flush();
  expect(live('qa7')).toHaveLength(0);
});

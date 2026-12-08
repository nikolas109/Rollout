// QA-Befund N1: Schlägt das Öffnen des persönlichen Kanals fehl (setAuth/removeChannel wirft, offline), darf der Hub
// nicht tot in der Tabelle hängen bleiben. Die nächste Anmeldung öffnet neu, und alle Listener bekommen danach Hinweise.
import { watchExitNotices } from '../exitNoticeService';

type Handler = { type: string; filter: { event?: string }; cb: (msg: { payload: unknown }) => void };
type FakeChannel = { topic: string; handlers: Handler[]; removed: boolean; subscribed: number };

jest.mock('@/lib/supabase', () => {
  const channels: FakeChannel[] = [];
  const control = { failSetAuth: 0 };
  return {
    __channels: channels,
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
      removeChannel: async (ch: FakeChannel) => {
        ch.removed = true;
        return 'ok';
      },
      realtime: {
        setAuth: async () => {
          if (control.failSetAuth > 0) {
            control.failSetAuth--;
            throw new Error('offline');
          }
        },
      },
    },
  };
});

const mock = jest.requireMock('@/lib/supabase');
const channels: FakeChannel[] = mock.__channels;
const control: { failSetAuth: number } = mock.__control;
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};
const live = (userId: string) => channels.filter((c) => c.topic === `realtime:user:${userId}` && !c.removed);
const all = (userId: string) => channels.filter((c) => c.topic === `realtime:user:${userId}`);
const send = (ch: FakeChannel, convoyId: string, reason: string) =>
  ch.handlers.find((h) => h.type === 'broadcast' && h.filter.event === 'convoy_exit')!.cb({ payload: { convoy_id: convoyId, reason } });

let warn: jest.SpyInstance;
beforeEach(() => {
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  control.failSetAuth = 0;
  warn.mockRestore();
});

test('Öffnen schlägt fehl: die nächste Anmeldung öffnet den Kanal neu, beide Listener bekommen Hinweise', async () => {
  control.failSetAuth = 1;
  const a = jest.fn();
  const b = jest.fn();
  const stopA = watchExitNotices('r1', a);
  await flush();
  expect(all('r1')).toHaveLength(0);
  expect(warn).toHaveBeenCalled();

  const stopB = watchExitNotices('r1', b);
  await flush();
  expect(all('r1')).toHaveLength(1);
  const channel = live('r1')[0];
  expect(channel.subscribed).toBe(1);
  send(channel, 'K', 'removed');
  expect(a).toHaveBeenCalledWith({ convoyId: 'K', reason: 'removed' });
  expect(b).toHaveBeenCalledWith({ convoyId: 'K', reason: 'removed' });

  // Referenzzählung über den Neuversuch hinweg: erst der letzte Listener meldet ab, doppeltes Abmelden zählt nicht
  stopA();
  stopA();
  expect(live('r1')).toHaveLength(1);
  send(channel, 'K', 'deleted');
  expect(a).toHaveBeenCalledTimes(1);
  expect(b).toHaveBeenCalledTimes(2);
  stopB();
  await flush();
  expect(live('r1')).toHaveLength(0);
});

test('Neuversuch scheitert erneut: der übernächste öffnet, und es entsteht nur ein Kanal', async () => {
  control.failSetAuth = 2;
  const a = jest.fn();
  const stopA = watchExitNotices('r2', a);
  await flush();
  const stopB = watchExitNotices('r2', jest.fn());
  await flush();
  expect(all('r2')).toHaveLength(0);
  const stopC = watchExitNotices('r2', jest.fn());
  const stopD = watchExitNotices('r2', jest.fn()); // während des laufenden Versuchs: kein zweiter Versuch
  await flush();
  expect(all('r2')).toHaveLength(1);
  send(live('r2')[0], 'K', 'left');
  expect(a).toHaveBeenCalledTimes(1);
  stopA();
  stopB();
  stopC();
  stopD();
  await flush();
  expect(live('r2')).toHaveLength(0);
});

test('fehlgeschlagener Hub, alle Listener abgemeldet: neue Anmeldung öffnet frisch', async () => {
  control.failSetAuth = 1;
  watchExitNotices('r3', jest.fn())();
  await flush();
  const fresh = jest.fn();
  const stop = watchExitNotices('r3', fresh);
  await flush();
  expect(live('r3')).toHaveLength(1);
  send(live('r3')[0], 'K', 'removed');
  expect(fresh).toHaveBeenCalledTimes(1);
  stop();
  await flush();
  expect(live('r3')).toHaveLength(0);
});

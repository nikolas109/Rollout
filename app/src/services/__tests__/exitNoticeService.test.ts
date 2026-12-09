// B-7: persönlicher privater Kanal "user:<id>" statt ungefiltertem DELETE-Abo
import { watchExitNotices } from '../exitNoticeService';

type Handler = { type: string; filter: { event?: string }; cb: (msg: { payload: unknown }) => void };
type FakeChannel = { topic: string; options: unknown; handlers: Handler[]; removed: boolean };

jest.mock('@/lib/supabase', () => {
  const channels: FakeChannel[] = [];
  return {
    __channels: channels,
    errorMessage: String,
    supabase: {
      channel(topic: string, options: unknown) {
        const ch = {
          topic: `realtime:${topic}`,
          options,
          handlers: [] as Handler[],
          removed: false,
          on(type: string, filter: Handler['filter'], cb: Handler['cb']) {
            ch.handlers.push({ type, filter, cb });
            return ch;
          },
          subscribe() {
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
      realtime: { setAuth: async () => undefined },
    },
  };
});

const channels: FakeChannel[] = jest.requireMock('@/lib/supabase').__channels;
const flush = () => new Promise((r) => setTimeout(r, 0));

test('abonniert privat "user:<id>" und meldet nur gültige convoy_exit-Hinweise; Abmelden entfernt den Kanal', async () => {
  const onNotice = jest.fn();
  const stop = watchExitNotices('u1', onNotice);
  await flush();
  const channel = channels.find((c) => c.topic === 'realtime:user:u1')!;
  expect(channel.options).toEqual({ config: { private: true } });
  const handler = channel.handlers.find((h) => h.type === 'broadcast' && h.filter.event === 'convoy_exit')!;

  handler.cb({ payload: { convoy_id: 'c1', reason: 'removed' } });
  handler.cb({ payload: { convoy_id: 'c1', reason: 'kaputt' } });
  expect(onNotice).toHaveBeenCalledTimes(1);
  expect(onNotice).toHaveBeenCalledWith({ convoyId: 'c1', reason: 'removed' });

  stop();
  expect(channel.removed).toBe(true);
  handler.cb({ payload: { convoy_id: 'c1', reason: 'deleted' } });
  expect(onNotice).toHaveBeenCalledTimes(1);
});

test('sofortiges Abmelden vor dem Öffnen abonniert gar nicht erst', async () => {
  const before = channels.length;
  watchExitNotices('u2', jest.fn())();
  await flush();
  expect(channels.length).toBe(before);
});

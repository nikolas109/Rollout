// QA (Ringo): Zusammenspiel ConvoyProvider + ExitWatcher (B-3, B-5, B-7) und Reihenfolge-Schutz (N-3)
import { act, render, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Alert, Text } from 'react-native';
import { ExitWatcher } from '@/components/ExitWatcher';
import { ConvoyProvider, useConvoy, useConvoyExit } from '../useConvoy';

jest.mock('expo-router', () => ({ router: { dismissTo: jest.fn() } }));

jest.mock('@/lib/supabase', () => {
  const channels: { topic: string }[] = [];
  const client = {
    channel(topic: string) {
      const ch = {
        topic: `realtime:${topic}`,
        on: () => ch,
        subscribe(cb: (state: string) => void) {
          setTimeout(() => cb('SUBSCRIBED'), 0);
          return ch;
        },
        send: () => Promise.resolve('ok'),
      };
      channels.push(ch);
      return ch;
    },
    getChannels: () => channels,
    removeChannel: (ch: { topic: string }) => {
      const i = channels.indexOf(ch as never);
      if (i >= 0) channels.splice(i, 1);
      return Promise.resolve('ok');
    },
    realtime: { setAuth: () => Promise.resolve() },
  };
  return { supabase: client, errorMessage: String, isSupabaseConfigured: true };
});

const bundleOf = (name: string) => ({
  convoy: { id: 'c1', name, status: 'planned', route_geometry: null, created_by: 'boss' },
  members: [
    { convoy_id: 'c1', user_id: 'me', role: 'member', sharing_paused: false, profile: null },
    { convoy_id: 'c1', user_id: 'boss', role: 'owner', sharing_paused: false, profile: null },
  ],
  permissions: {},
  waypoints: [],
  inviteCode: null,
  lastEvent: null,
  trips: [],
  bans: [],
});

jest.mock('@/services/convoyService', () => ({
  fetchConvoyBundle: jest.fn(),
  fetchPositions: jest.fn(async () => []),
  upsertPosition: jest.fn(async () => undefined),
}));
jest.mock('@/services/locationService', () => ({
  watchOwnPosition: jest.fn(async () => ({ problem: 'unavailable' })),
  hasLocationPermission: jest.fn(async () => false),
}));

let mockOnNotice: ((n: { convoyId: string; reason: string }) => void) | null = null;
jest.mock('@/services/exitNoticeService', () => ({
  watchExitNotices: jest.fn((_userId: string, onNotice: (n: { convoyId: string; reason: string }) => void) => {
    mockOnNotice = onNotice;
    return () => undefined;
  }),
}));

const fetchConvoyBundle = jest.requireMock('@/services/convoyService').fetchConvoyBundle as jest.Mock;

type Snapshot = { convoy: ReturnType<typeof useConvoy>; exit: ReturnType<typeof useConvoyExit> };

function Probe({ onContext }: { onContext: (value: Snapshot) => void }) {
  const convoy = useConvoy();
  const exit = useConvoyExit();
  useEffect(() => {
    onContext({ convoy, exit });
  });
  return <Text>{convoy.bundle?.convoy.name ?? 'lädt'}</Text>;
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

async function renderAll() {
  let latest: Snapshot | null = null;
  await render(
    <ConvoyProvider convoyId="c1" userId="me">
      <ExitWatcher userId="me" />
      <Probe onContext={(v) => (latest = v)} />
    </ConvoyProvider>,
  );
  await waitFor(() => expect(latest!.convoy.bundle).not.toBeNull());
  return () => latest!;
}

let alertSpy: jest.SpyInstance;

beforeEach(() => {
  mockOnNotice = null;
  fetchConvoyBundle.mockReset();
  fetchConvoyBundle.mockImplementation(async () => bundleOf('Eifeltour'));
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  (router.dismissTo as jest.Mock).mockClear();
});

afterEach(() => alertSpy.mockRestore());

test('Hinweis "entfernt" und danach Neuladen ohne Kolonne: genau ein Hinweis, und zwar "Entfernt"', async () => {
  const current = await renderAll();
  await waitFor(() => expect(mockOnNotice).not.toBeNull());
  await act(async () => mockOnNotice!({ convoyId: 'c1', reason: 'removed' }));
  fetchConvoyBundle.mockResolvedValue(null);
  await act(async () => {
    await current().convoy.reload();
  });
  expect(current().exit.exitReason).toBe('removed');
  expect(alertSpy).toHaveBeenCalledTimes(1);
  expect(alertSpy.mock.calls[0][0]).toBe('Entfernt');
  expect(alertSpy.mock.calls[0][1]).toMatch(/„Eifeltour“/);
  expect(router.dismissTo).toHaveBeenCalledTimes(1);
});

test('eigenes Verlassen: auch der eigene Hinweis "left" vom Server löst keinen Hinweis aus', async () => {
  const current = await renderAll();
  await waitFor(() => expect(mockOnNotice).not.toBeNull());
  current().convoy.expectExit();
  await act(async () => mockOnNotice!({ convoyId: 'c1', reason: 'left' }));
  fetchConvoyBundle.mockResolvedValue(null);
  await act(async () => {
    await current().convoy.reload();
  });
  expect(current().exit.exitReason).toBeNull();
  expect(alertSpy).not.toHaveBeenCalled();
});

test('N-3: neuere Antwort "nicht verfügbar", ältere mit Bundle kommt später: Austritt bleibt, alte Antwort meldet false', async () => {
  const current = await renderAll();
  const older = deferred<unknown>();
  const newer = deferred<unknown>();
  fetchConvoyBundle.mockImplementationOnce(() => older.promise).mockImplementationOnce(() => newer.promise);
  let first: Promise<boolean | void> | undefined;
  let second: Promise<boolean | void> | undefined;
  await act(async () => {
    first = current().convoy.reload();
    second = current().convoy.reload();
  });
  await act(async () => {
    newer.resolve(null);
    await second;
  });
  await act(async () => {
    older.resolve(bundleOf('Alt'));
    await first;
  });
  await expect(first).resolves.toBe(false);
  await expect(second).resolves.toBe(false);
  expect(current().exit.exitReason).toBe('unavailable');
  expect(current().convoy.bundle?.convoy.name).toBe('Eifeltour');
  expect(alertSpy).toHaveBeenCalledTimes(1);
});

test('N-3: ein Netzfehler der älteren Anfrage nach übernommenem neueren Stand setzt keinen Fehler', async () => {
  const current = await renderAll();
  let rejectOlder: (e: Error) => void = () => undefined;
  const olderPromise = new Promise((_, reject) => (rejectOlder = reject));
  fetchConvoyBundle.mockImplementationOnce(() => olderPromise).mockImplementationOnce(async () => bundleOf('Neu'));
  let first: Promise<boolean | void> | undefined;
  await act(async () => {
    first = current().convoy.reload();
    await current().convoy.reload();
  });
  await act(async () => {
    rejectOlder(new Error('offline'));
    await first;
  });
  expect(current().convoy.error).toBeNull();
  expect(current().convoy.bundle?.convoy.name).toBe('Neu');
});

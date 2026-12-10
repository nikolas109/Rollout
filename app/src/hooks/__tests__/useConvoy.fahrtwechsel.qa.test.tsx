// Ergänzende QA-Tests für Bugs #10 und #11 (Fahrtwechsel in derselben Kolonne):
// Normalfälle, Grenzwerte, Kombinationen und Fehlerfälle ergänzend zu useConvoy.fahrtwechsel.test.tsx.
import { act, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Text } from 'react-native';
import type { ConvoyEvent, LivePosition } from '@/lib/types';
import { ConvoyProvider, useConvoy } from '../useConvoy';

type Handler = { type: string; filter: { event?: string; table?: string; filter?: string }; cb: (payload: unknown) => void };
type FakeChannel = { topic: string; state: 'closed' | 'joined' | 'leaving' | 'removed'; handlers: Handler[] };

jest.mock('@/lib/supabase', () => {
  const channels: FakeChannel[] = [];
  const client = {
    channel(topic: string) {
      const existing = channels.find((c) => c.topic === `realtime:${topic}`);
      if (existing) return existing;
      const ch = {
        topic: `realtime:${topic}`,
        state: 'closed',
        handlers: [] as Handler[],
        on(type: string, filter: Handler['filter'], cb: (payload: unknown) => void) {
          ch.handlers.push({ type, filter, cb });
          return ch;
        },
        subscribe(cb: (state: string) => void) {
          if (ch.state !== 'closed') return ch;
          ch.state = 'joined';
          setTimeout(() => cb('SUBSCRIBED'), 0);
          return ch;
        },
        send: () => Promise.resolve('ok'),
      };
      channels.push(ch as FakeChannel);
      return ch;
    },
    getChannels: () => channels,
    removeChannel(ch: FakeChannel) {
      ch.state = 'leaving';
      return new Promise((resolve) =>
        setTimeout(() => {
          const idx = channels.indexOf(ch);
          if (idx >= 0) channels.splice(idx, 1);
          ch.state = 'removed';
          resolve('ok');
        }, 10),
      );
    },
    realtime: { setAuth: () => Promise.resolve() },
  };
  return { supabase: client, errorMessage: String, isSupabaseConfigured: true, __channels: channels };
});

let mockStatus: 'planned' | 'active' | 'ended' = 'active';
let mockPaused = false;
let mockMembers = [
  { convoy_id: 'c1', user_id: 'me', role: 'member', sharing_paused: false, profile: null },
  { convoy_id: 'c1', user_id: 'boss', role: 'owner', sharing_paused: false, profile: null },
  { convoy_id: 'c1', user_id: 'a', role: 'member', sharing_paused: false, profile: null },
  { convoy_id: 'c1', user_id: 'b', role: 'member', sharing_paused: false, profile: null },
  { convoy_id: 'c1', user_id: 'c', role: 'member', sharing_paused: false, profile: null },
];

const bundleOf = () => ({
  convoy: { id: 'c1', name: 'QA-Kolonne', status: mockStatus, route_geometry: null, created_by: 'boss' },
  members: mockMembers.map((m) => (m.user_id === 'me' ? { ...m, sharing_paused: mockPaused } : m)),
  permissions: {},
  waypoints: [],
  inviteCode: null,
  lastEvent: null,
  trips: [],
  bans: [],
});

jest.mock('@/services/convoyService', () => ({
  fetchConvoyBundle: jest.fn(async () => bundleOf()),
  fetchPositions: jest.fn(async () => []),
  upsertPosition: jest.fn(async () => undefined),
}));

jest.mock('@/services/locationService', () => ({
  watchOwnPosition: jest.fn(async (onPosition: (p: object) => void) => {
    onPosition({ lat: 50, lng: 7, heading: null, speed: null });
    return { watch: { stop: jest.fn() } };
  }),
  hasLocationPermission: jest.fn(async () => true),
}));

type DemoOptions = {
  onModeChange: (mode: string) => void;
  onPosition: (p: { lat: number; lng: number; heading: number | null; speed: number | null }) => void;
  getOthers: () => { position: { lat: number; lng: number }; speed: number | null }[];
  initialMode?: string;
};

jest.mock('@/services/demoDriveService', () => ({
  startDemoDrive: jest.fn((options: DemoOptions) => ({
    stop: jest.fn(),
    setMode: (mode: string) => options.onModeChange(mode),
  })),
}));

const channels: FakeChannel[] = jest.requireMock('@/lib/supabase').__channels;
const fetchPositions = jest.requireMock('@/services/convoyService').fetchPositions as jest.Mock;
const watchOwnPosition = jest.requireMock('@/services/locationService').watchOwnPosition as jest.Mock;
const startDemoDrive = jest.requireMock('@/services/demoDriveService').startDemoDrive as jest.Mock;

type Convoy = ReturnType<typeof useConvoy>;

function Probe({ onContext }: { onContext: (value: Convoy) => void }) {
  const convoy = useConvoy();
  useEffect(() => {
    onContext(convoy);
  });
  return <Text>{convoy.bundle?.convoy.name ?? 'lädt'}</Text>;
}

async function renderProvider(convoyId: string) {
  let latest: Convoy | null = null;
  const view = await render(
    <ConvoyProvider convoyId={convoyId} userId="me">
      <Probe onContext={(value) => (latest = value)} />
    </ConvoyProvider>,
  );
  await waitFor(() => expect(latest!.bundle).not.toBeNull());
  await waitFor(() => expect(channels.find((c) => c.topic === `realtime:convoy:${convoyId}` && c.state === 'joined')).toBeDefined());
  return { current: () => latest!, view };
}

const flush = () => new Promise((r) => setTimeout(r, 30));

async function serverChange(current: () => Convoy, change: () => void) {
  change();
  await act(async () => {
    await current().reload();
  });
  await act(flush);
}

async function broadcast(convoyId: string, payload: unknown) {
  await act(async () => {
    for (const ch of channels.filter((c) => c.topic === `realtime:convoy:${convoyId}`)) {
      for (const h of ch.handlers) if (h.type === 'broadcast' && h.filter.event === 'pos') h.cb({ payload });
    }
  });
}

async function emitConvoyEvent(convoyId: string, event: ConvoyEvent) {
  await act(async () => {
    for (const ch of channels.filter((c) => c.topic === `realtime:convoy:${convoyId}`)) {
      for (const h of ch.handlers) {
        if (h.type === 'postgres_changes' && h.filter.table === 'convoy_events') h.cb({ new: event });
      }
    }
  });
  await act(flush);
}

const row = (userId: string, lat: number, lng: number, lastSeen: number): LivePosition => ({
  userId,
  lat,
  lng,
  heading: null,
  speed: null,
  lastSeen,
});

beforeEach(() => {
  mockStatus = 'active';
  mockPaused = false;
  mockMembers = [
    { convoy_id: 'c1', user_id: 'me', role: 'member', sharing_paused: false, profile: null },
    { convoy_id: 'c1', user_id: 'boss', role: 'owner', sharing_paused: false, profile: null },
    { convoy_id: 'c1', user_id: 'a', role: 'member', sharing_paused: false, profile: null },
    { convoy_id: 'c1', user_id: 'b', role: 'member', sharing_paused: false, profile: null },
    { convoy_id: 'c1', user_id: 'c', role: 'member', sharing_paused: false, profile: null },
  ];
  fetchPositions.mockReset();
  fetchPositions.mockResolvedValue([]);
  watchOwnPosition.mockReset();
  watchOwnPosition.mockImplementation(async (onPosition: (p: object) => void) => {
    onPosition({ lat: 50, lng: 7, heading: null, speed: null });
    return { watch: { stop: jest.fn() } };
  });
  startDemoDrive.mockReset();
  startDemoDrive.mockImplementation((options: DemoOptions) => ({
    stop: jest.fn(),
    setMode: (mode: string) => options.onModeChange(mode),
  }));
});

describe('QA #11: Live-Positionen bei Fahrtwechsel (ergänzende Fälle)', () => {
  test('direkter Wechsel active → planned (ohne ended) → active leert Positionen vollständig', async () => {
    fetchPositions.mockResolvedValueOnce([row('a', 50.1, 7.1, Date.now())]);
    const { current, view } = await renderProvider('qa-p1');
    await waitFor(() => expect(current().positions.a).toBeDefined());
    await broadcast('qa-p1', { user_id: 'b', lat: 50.2, lng: 7.2 });
    expect(current().positions.b).toBeDefined();

    await serverChange(current, () => (mockStatus = 'planned'));
    expect(current().positions).toEqual({});

    await serverChange(current, () => (mockStatus = 'active'));
    expect(current().positions.a).toBeUndefined();
    expect(current().positions.b).toBeUndefined();
    await view.unmount();
  });

  test('positionsRef bleibt beim Leeren synchron (Demo getOthers sieht keine alten Positionen nach Neustart)', async () => {
    fetchPositions.mockResolvedValueOnce([row('a', 50.1, 7.1, Date.now()), row('b', 50.2, 7.2, Date.now())]);
    const { current, view } = await renderProvider('qa-p2');
    await waitFor(() => expect(current().positions.b).toBeDefined());

    await serverChange(current, () => (mockStatus = 'ended'));
    await serverChange(current, () => (mockStatus = 'active'));

    await act(async () => current().demo.start());
    await act(flush);
    expect(startDemoDrive).toHaveBeenCalledTimes(1);
    const { getOthers } = startDemoDrive.mock.calls[0][0] as DemoOptions;
    expect(getOthers()).toEqual([]);
    await view.unmount();
  });

  test('Broadcast bei active direkt nach Neustart wird wieder übernommen (Handler nicht dauerhaft blockiert)', async () => {
    const { current, view } = await renderProvider('qa-p3');
    await broadcast('qa-p3', { user_id: 'a', lat: 50.1, lng: 7.1 });
    expect(current().positions.a).toMatchObject({ lat: 50.1, lng: 7.1 });

    await serverChange(current, () => (mockStatus = 'ended'));
    await broadcast('qa-p3', { user_id: 'a', lat: 50.9, lng: 7.9 });

    await serverChange(current, () => (mockStatus = 'active'));
    expect(current().positions.a).toBeUndefined();

    // Neuer Broadcast in der neuen aktiven Fahrt muss übernommen werden
    await broadcast('qa-p3', { user_id: 'a', lat: 51.5, lng: 8.5 });
    expect(current().positions.a).toMatchObject({ lat: 51.5, lng: 8.5 });
    await view.unmount();
  });

  test('Position der eigenen Person (userId) wird nach Fahrtwechsel nicht aus der alten Fahrt übernommen', async () => {
    watchOwnPosition.mockImplementationOnce(async (onPosition: (p: object) => void) => {
      onPosition({ lat: 50.55, lng: 7.55, heading: 90, speed: 12 });
      return { watch: { stop: jest.fn() } };
    });
    const { current, view } = await renderProvider('qa-p4');
    await waitFor(() => expect(current().positions.me).toMatchObject({ lat: 50.55, lng: 7.55 }));
    expect(current().ownPosition).toMatchObject({ lat: 50.55, lng: 7.55 });

    await serverChange(current, () => (mockStatus = 'ended'));
    expect(current().positions).toEqual({});
    expect(current().ownPosition).toBeNull();

    // In der neuen Fahrt liefert GPS noch keine Position (z. B. wartet auf Fix)
    watchOwnPosition.mockImplementationOnce(async () => ({ watch: { stop: jest.fn() } }));
    await serverChange(current, () => (mockStatus = 'active'));
    expect(current().positions.me).toBeUndefined();
    expect(current().ownPosition).toBeNull();
    await view.unmount();
  });

  test('mehrfacher Wechsel active → ended → active → ended → active schleppt keine alten Positionen durch', async () => {
    fetchPositions.mockResolvedValueOnce([row('a', 50.1, 7.1, Date.now())]);
    const { current, view } = await renderProvider('qa-p5');
    await waitFor(() => expect(current().positions.a).toBeDefined());
    await broadcast('qa-p5', { user_id: 'b', lat: 50.2, lng: 7.2 });
    expect(current().positions.b).toBeDefined();

    // Wechsel 1 → Fahrt 2
    await serverChange(current, () => (mockStatus = 'ended'));
    await serverChange(current, () => (mockStatus = 'active'));
    expect(current().positions.a).toBeUndefined();
    expect(current().positions.b).toBeUndefined();

    // Fahrt 2 empfängt Position von C
    await broadcast('qa-p5', { user_id: 'c', lat: 52.3, lng: 9.3 });
    expect(current().positions.c).toMatchObject({ lat: 52.3, lng: 9.3 });

    // Wechsel 2 → Fahrt 3
    await serverChange(current, () => (mockStatus = 'ended'));
    await serverChange(current, () => (mockStatus = 'active'));
    expect(current().positions.a).toBeUndefined();
    expect(current().positions.b).toBeUndefined();
    expect(current().positions.c).toBeUndefined();
    await view.unmount();
  });

  test('bei aktiver Fahrt überschreibt eine neuere DB-Zeile einen älteren Stand (neuere lastSeen gewinnt)', async () => {
    let resolveFetch: (rows: LivePosition[]) => void = () => undefined;
    fetchPositions.mockImplementationOnce(() => new Promise((r) => (resolveFetch = r)));
    const { current, view } = await renderProvider('qa-p6');

    await broadcast('qa-p6', { user_id: 'a', lat: 50.1, lng: 7.1 });
    expect(current().positions.a).toMatchObject({ lat: 50.1, lng: 7.1 });

    // DB-Zeile ist neuer als der Broadcast → DB-Zeile gewinnt
    await act(async () => resolveFetch([row('a', 53.0, 10.0, Date.now() + 60_000)]));
    await act(flush);
    expect(current().positions.a).toMatchObject({ lat: 53.0, lng: 10.0 });
    await view.unmount();
  });

  test('Fehlerfall: fetchPositions schlägt in der neuen Fahrt fehl → alte Positionen erscheinen nicht wieder', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    fetchPositions.mockResolvedValueOnce([row('a', 50.1, 7.1, Date.now())]);
    const { current, view } = await renderProvider('qa-p7');
    await waitFor(() => expect(current().positions.a).toBeDefined());

    await serverChange(current, () => (mockStatus = 'ended'));
    fetchPositions.mockRejectedValueOnce(new Error('DB offline'));
    await serverChange(current, () => (mockStatus = 'active'));

    expect(current().positions.a).toBeUndefined();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
    await view.unmount();
  });

  test('ungültige oder fremde/eigene Broadcast-Payloads nach Neustart werden ignoriert', async () => {
    const { current, view } = await renderProvider('qa-p8');
    await serverChange(current, () => (mockStatus = 'ended'));
    await serverChange(current, () => (mockStatus = 'active'));

    await broadcast('qa-p8', { user_id: 'a', lat: Number.NaN, lng: 7.1 });
    await broadcast('qa-p8', { user_id: 'unknown-user', lat: 51.0, lng: 8.0 });
    await broadcast('qa-p8', { user_id: 'me', lat: 99.0, lng: 99.0 });
    await broadcast('qa-p8', null);

    expect(current().positions.a).toBeUndefined();
    expect(current().positions['unknown-user']).toBeUndefined();
    expect(current().positions.me).toMatchObject({ lat: 50, lng: 7 });
    await view.unmount();
  });

  test('Broadcast bei ended erscheint nach direktem Wechsel ended → active (ohne planned) nicht in positions', async () => {
    mockStatus = 'ended';
    const { current, view } = await renderProvider('qa-p9');
    expect(current().positions).toEqual({});

    await broadcast('qa-p9', { user_id: 'a', lat: 50.4, lng: 7.4 });
    expect(current().positions).toEqual({});

    await serverChange(current, () => (mockStatus = 'active'));
    expect(current().positions.a).toBeUndefined();
    await view.unmount();
  });

  test('Broadcast bei planned erscheint nach Wechsel planned → active nicht in positions', async () => {
    mockStatus = 'planned';
    const { current, view } = await renderProvider('qa-p10');
    expect(current().positions).toEqual({});

    await broadcast('qa-p10', { user_id: 'b', lat: 50.6, lng: 7.6 });
    expect(current().positions).toEqual({});

    await serverChange(current, () => (mockStatus = 'active'));
    expect(current().positions.b).toBeUndefined();
    await view.unmount();
  });

  test('Pausieren und Fortsetzen bei active ohne Demo behält fremde Positionen', async () => {
    fetchPositions.mockResolvedValueOnce([row('a', 50.1, 7.1, Date.now())]);
    const { current, view } = await renderProvider('qa-p11');
    await waitFor(() => expect(current().positions.a).toMatchObject({ lat: 50.1, lng: 7.1 }));
    await broadcast('qa-p11', { user_id: 'b', lat: 50.2, lng: 7.2 });
    expect(current().positions.b).toMatchObject({ lat: 50.2, lng: 7.2 });
    expect(current().demo.mode).toBeNull();

    await serverChange(current, () => (mockPaused = true));
    expect(current().positions.a).toMatchObject({ lat: 50.1, lng: 7.1 });
    expect(current().positions.b).toMatchObject({ lat: 50.2, lng: 7.2 });
    expect(current().positions.me).toBeUndefined();

    await serverChange(current, () => (mockPaused = false));
    expect(current().positions.a).toMatchObject({ lat: 50.1, lng: 7.1 });
    expect(current().positions.b).toMatchObject({ lat: 50.2, lng: 7.2 });
    expect(current().positions.me).toMatchObject({ lat: 50, lng: 7 });
    expect(current().demo.mode).toBeNull();
    expect(startDemoDrive).not.toHaveBeenCalled();
    await view.unmount();
  });
});

describe('QA #10: Demo-Modus bei Fahrtwechsel (ergänzende Fälle)', () => {
  test('active → ended → active (ohne planned) beendet Demo-Modus und startet GPS', async () => {
    const { current, view } = await renderProvider('qa-d1');
    await act(async () => current().demo.start());
    await act(flush);
    expect(current().demo.mode).toBe('follow');
    expect(startDemoDrive).toHaveBeenCalledTimes(1);

    await serverChange(current, () => (mockStatus = 'ended'));
    expect(current().demo.mode).toBeNull();

    watchOwnPosition.mockClear();
    await serverChange(current, () => (mockStatus = 'active'));
    expect(current().demo.mode).toBeNull();
    expect(startDemoDrive).toHaveBeenCalledTimes(1);
    expect(watchOwnPosition).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  test('direkter Wechsel active → planned (ohne ended) → active beendet Demo-Modus', async () => {
    const { current, view } = await renderProvider('qa-d2');
    await act(async () => current().demo.start());
    await act(flush);
    expect(current().demo.mode).toBe('follow');

    await serverChange(current, () => (mockStatus = 'planned'));
    expect(current().demo.mode).toBeNull();

    watchOwnPosition.mockClear();
    await serverChange(current, () => (mockStatus = 'active'));
    expect(current().demo.mode).toBeNull();
    expect(startDemoDrive).toHaveBeenCalledTimes(1);
    expect(watchOwnPosition).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  test('Demo im Modus "hold" bei Fahrtende: nächste Fahrt startet ohne Demo, erneuter manueller Start beginnt mit "follow"', async () => {
    const { current, view } = await renderProvider('qa-d3');
    await act(async () => current().demo.start());
    await act(flush);
    await act(async () => current().demo.setMode('hold'));
    expect(current().demo.mode).toBe('hold');

    await serverChange(current, () => (mockStatus = 'ended'));
    watchOwnPosition.mockClear();
    await serverChange(current, () => (mockStatus = 'active'));

    expect(current().demo.mode).toBeNull();
    expect(startDemoDrive).toHaveBeenCalledTimes(1);
    expect(watchOwnPosition).toHaveBeenCalledTimes(1);

    // Manueller Neustart in der neuen Fahrt muss wieder bei 'follow' beginnen, nicht beim alten 'hold'
    await act(async () => current().demo.start());
    await act(flush);
    expect(current().demo.mode).toBe('follow');
    expect(startDemoDrive).toHaveBeenCalledTimes(2);
    expect(startDemoDrive.mock.calls[1][0].initialMode).toBe('follow');
    await view.unmount();
  });

  test('Entfernen eines anderen Mitglieds (member_removed) bei active lässt Demo-Modus unberührt', async () => {
    const { current, view } = await renderProvider('qa-d4');
    await broadcast('qa-d4', { user_id: 'a', lat: 50.1, lng: 7.1 });
    expect(current().positions.a).toBeDefined();

    await act(async () => current().demo.start());
    await act(flush);
    await act(async () => current().demo.setMode('hold'));
    expect(current().demo.mode).toBe('hold');

    mockMembers = mockMembers.filter((m) => m.user_id !== 'a');
    await emitConvoyEvent('qa-d4', {
      id: 'ev1',
      convoy_id: 'c1',
      type: 'member_removed',
      payload: { user_id: 'a', display_name: 'Alice' },
      created_by: 'boss',
      created_at: new Date().toISOString(),
    });

    expect(current().positions.a).toBeUndefined();
    expect(current().demo.mode).toBe('hold');
    expect(startDemoDrive).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  test('Pausieren im Demo-Modus gefolgt von Fahrtende setzt Demo-Modus zurück (kein Neustart in nächster Fahrt)', async () => {
    const { current, view } = await renderProvider('qa-d5');
    await act(async () => current().demo.start());
    await act(flush);
    await act(async () => current().demo.setMode('hold'));

    // Während aktiver Fahrt pausieren (behält Demo-Modus intern)
    await serverChange(current, () => (mockPaused = true));
    expect(current().demo.mode).toBeNull();

    // Fahrt endet während Pause → Demo-Modus muss verworfen werden
    await serverChange(current, () => (mockStatus = 'ended'));

    // Nächste Fahrt startet ohne Pause → GPS, kein Demo
    watchOwnPosition.mockClear();
    await serverChange(current, () => {
      mockPaused = false;
      mockStatus = 'active';
    });
    expect(current().demo.mode).toBeNull();
    expect(startDemoDrive).toHaveBeenCalledTimes(1);
    expect(watchOwnPosition).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  test('mehrfacher Wechsel active → ended → active → ended → active setzt Demo-Modus jedes Mal zurück', async () => {
    const { current, view } = await renderProvider('qa-d6');

    // Fahrt 1: Demo an
    await act(async () => current().demo.start());
    await act(flush);
    expect(current().demo.mode).toBe('follow');

    // Fahrt 2: Demo aus, dann manuell wieder an
    await serverChange(current, () => (mockStatus = 'ended'));
    await serverChange(current, () => (mockStatus = 'active'));
    expect(current().demo.mode).toBeNull();
    expect(startDemoDrive).toHaveBeenCalledTimes(1);

    await act(async () => current().demo.start());
    await act(flush);
    expect(current().demo.mode).toBe('follow');
    expect(startDemoDrive).toHaveBeenCalledTimes(2);

    // Fahrt 3: Demo wieder aus, GPS aktiv
    await serverChange(current, () => (mockStatus = 'ended'));
    watchOwnPosition.mockClear();
    await serverChange(current, () => (mockStatus = 'active'));
    expect(current().demo.mode).toBeNull();
    expect(startDemoDrive).toHaveBeenCalledTimes(2);
    expect(watchOwnPosition).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  test('Demo im Modus "catchUp" pausieren und fortsetzen behält "catchUp" und startet Treiber mit initialMode "catchUp"', async () => {
    const { current, view } = await renderProvider('qa-d7');
    await act(async () => current().demo.start());
    await act(flush);
    await act(async () => current().demo.setMode('catchUp'));
    expect(current().demo.mode).toBe('catchUp');
    expect(startDemoDrive).toHaveBeenCalledTimes(1);

    await serverChange(current, () => (mockPaused = true));
    expect(current().demo.mode).toBeNull();

    watchOwnPosition.mockClear();
    await serverChange(current, () => (mockPaused = false));
    expect(current().demo.mode).toBe('catchUp');
    expect(startDemoDrive).toHaveBeenCalledTimes(2);
    expect(startDemoDrive.mock.calls[1][0].initialMode).toBe('catchUp');
    expect(watchOwnPosition).not.toHaveBeenCalled();
    await view.unmount();
  });
});

// QA: Berechtigungen im Datenzugriff – Gruppierung im Bundle, eigene Rechte auf der Startseite, setPermission-RPC.
import { convoyApi, fetchConvoyBundle, fetchMyConvoys } from '../convoyService';

type Result = { data: unknown; error: unknown };

const mockTables: Record<string, Result> = {};
const mockRpc = jest.fn(async (): Promise<Result> => ({ data: null, error: null }));
const mockFilters: Record<string, [string, unknown][]> = {};

/** Abfrage-Builder wie bei supabase-js: jede Methode liefert sich selbst, await liefert das Ergebnis der Tabelle */
function mockBuilder(table: string) {
  const result = () => mockTables[table] ?? { data: [], error: null };
  const builder: Record<string, unknown> = {
    select: () => builder,
    order: () => builder,
    limit: () => builder,
    eq: (column: string, value: unknown) => {
      (mockFilters[table] ??= []).push([column, value]);
      return builder;
    },
    maybeSingle: () => Promise.resolve(result()),
    then: (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject),
  };
  return builder;
}

jest.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => mockBuilder(table),
    rpc: (...args: unknown[]) => (mockRpc as unknown as (...a: unknown[]) => Promise<Result>)(...args),
  },
}));

const convoy = (id: string, status: 'planned' | 'active' | 'ended' = 'planned') => ({
  id,
  name: id,
  status,
  route_geometry: null,
  route_distance_m: null,
  route_duration_s: null,
  route_updated_at: null,
  created_by: 'boss',
  created_at: '2026-12-08T10:00:00Z',
  started_at: null,
  ended_at: null,
});

beforeEach(() => {
  for (const key of Object.keys(mockTables)) delete mockTables[key];
  for (const key of Object.keys(mockFilters)) delete mockFilters[key];
  mockRpc.mockClear();
});

describe('fetchConvoyBundle', () => {
  test('gruppiert die Einzelrechte je Person und ignoriert unbekannte Schlüssel', async () => {
    mockTables.convoys = { data: convoy('c1'), error: null };
    mockTables.convoy_members = { data: [], error: null };
    mockTables.waypoints = { data: [], error: null };
    mockTables.convoy_permissions = {
      data: [
        { user_id: 'anna', permission: 'invite' },
        { user_id: 'anna', permission: 'startEnd' },
        { user_id: 'ben', permission: 'tagVehicles' },
        { user_id: 'ben', permission: 'moderator' },
      ],
      error: null,
    };
    const bundle = await fetchConvoyBundle('c1');
    expect(bundle!.permissions).toEqual({ anna: ['invite', 'startEnd'], ben: ['tagVehicles'] });
    expect(mockFilters.convoy_permissions).toEqual([['convoy_id', 'c1']]);
  });

  test('ohne Einträge ist das Objekt leer', async () => {
    mockTables.convoys = { data: convoy('c1'), error: null };
    mockTables.convoy_permissions = { data: [], error: null };
    const bundle = await fetchConvoyBundle('c1');
    expect(bundle!.permissions).toEqual({});
  });

  test('Fehler beim Lesen der Rechte wird gemeldet', async () => {
    mockTables.convoys = { data: convoy('c1'), error: null };
    mockTables.convoy_permissions = { data: null, error: new Error('relation "convoy_permissions" does not exist') };
    await expect(fetchConvoyBundle('c1')).rejects.toThrow('convoy_permissions');
  });
});

describe('fetchMyConvoys', () => {
  test('liefert je Kolonne die eigenen Rechte mit, nur für die eigene Person abgefragt', async () => {
    mockTables.convoy_members = {
      data: [
        { role: 'member', convoy: convoy('c1') },
        { role: 'member', convoy: convoy('c2') },
        { role: 'owner', convoy: convoy('c3') },
        { role: 'member', convoy: null },
      ],
      error: null,
    };
    mockTables.convoy_permissions = {
      data: [
        { convoy_id: 'c1', user_id: 'me', permission: 'invite' },
        { convoy_id: 'c1', user_id: 'me', permission: 'editRoute' },
        { convoy_id: 'c9', user_id: 'me', permission: 'invite' },
      ],
      error: null,
    };
    const list = await fetchMyConvoys('me');
    const byId = Object.fromEntries(list.map((c) => [c.convoy.id, c]));
    expect(list).toHaveLength(3);
    expect(byId.c1.permissions).toEqual(['invite', 'editRoute']);
    expect(byId.c2.permissions).toEqual([]);
    expect(byId.c3).toMatchObject({ role: 'owner', permissions: [] });
    expect(mockFilters.convoy_permissions).toEqual([['user_id', 'me']]);
  });
});

describe('convoyApi.setPermission', () => {
  test('ruft set_permission mit allen Parametern auf', async () => {
    await convoyApi.setPermission('c1', 'anna', 'startEnd', false);
    expect(mockRpc).toHaveBeenCalledWith('set_permission', {
      p_convoy: 'c1',
      p_user: 'anna',
      p_permission: 'startEnd',
      p_granted: false,
    });
  });

  test('Serverfehler wird weitergereicht (für Rücksprung und Alert)', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'Dafür fehlt dir die Berechtigung.', code: '42501' } });
    await expect(convoyApi.setPermission('c1', 'anna', 'invite', true)).rejects.toMatchObject({ code: '42501' });
  });

  test('setRole gibt es nicht mehr', () => {
    expect((convoyApi as Record<string, unknown>).setRole).toBeUndefined();
  });
});

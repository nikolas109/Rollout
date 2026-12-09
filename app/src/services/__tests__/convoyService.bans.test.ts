// D1: Sperrliste im Bundle und RPC unban_member
import { convoyApi, fetchConvoyBundle } from '../convoyService';

type Result = { data: unknown; error: unknown };
const mockTables: Record<string, Result> = {};
const mockFilters: Record<string, [string, unknown][]> = {};
const mockRpc = jest.fn(async (..._args: unknown[]): Promise<Result> => ({ data: null, error: null }));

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
  supabase: { from: (table: string) => mockBuilder(table), rpc: (...args: unknown[]) => mockRpc(...args) },
}));

beforeEach(() => {
  for (const key of Object.keys(mockTables)) delete mockTables[key];
  for (const key of Object.keys(mockFilters)) delete mockFilters[key];
  mockRpc.mockClear();
  mockTables.convoys = { data: { id: 'c1', name: 'c1', status: 'planned' }, error: null };
});

test('Bundle enthält die Sperrliste der Kolonne', async () => {
  const bans = [{ user_id: 'ben', display_name: 'Ben', banned_at: '2026-12-08T10:00:00Z' }];
  mockTables.convoy_bans = { data: bans, error: null };
  const bundle = await fetchConvoyBundle('c1');
  expect(bundle!.bans).toEqual(bans);
  expect(mockFilters.convoy_bans).toEqual([['convoy_id', 'c1']]);
});

test('Fehler beim Lesen der Sperrliste lässt die Kolonne nutzbar (leere Liste)', async () => {
  mockTables.convoy_bans = { data: null, error: { message: 'relation does not exist' } };
  const bundle = await fetchConvoyBundle('c1');
  expect(bundle!.bans).toEqual([]);
});

test('unbanMember ruft unban_member auf und meldet Fehler', async () => {
  await convoyApi.unbanMember('c1', 'ben');
  expect(mockRpc).toHaveBeenCalledWith('unban_member', { p_convoy: 'c1', p_user: 'ben' });
  mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'Diese Person ist nicht gesperrt.' } });
  await expect(convoyApi.unbanMember('c1', 'ben')).rejects.toEqual({ message: 'Diese Person ist nicht gesperrt.' });
});

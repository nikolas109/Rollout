// N-1, N-2: Berechtigungen-Bildschirm – nach erfolgreichem Neuladen gilt der Serverstand; ein scheiterndes
// Neuladen wirft nicht und lässt den Schalter nicht ohne Hinweis zurückspringen.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import PermissionsScreen from '@/app/convoy/[id]/permissions';
import { PERMISSION_LABEL, type Permission } from '@/domain/permissions';
import type { useConvoy } from '@/hooks/useConvoy';
import type { Member } from '@/lib/types';
import { convoyApi } from '@/services/convoyService';

jest.mock('expo-router', () => {
  const { Text } = jest.requireActual('react-native');
  return { Redirect: ({ href }: { href: string }) => <Text>{`Umleitung ${href}`}</Text> };
});
jest.mock('@/hooks/useConvoy', () => ({ useConvoy: () => mockConvoy }));
jest.mock('@/lib/supabase', () => ({
  supabase: {},
  isSupabaseConfigured: true,
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
jest.mock('@/services/convoyService', () => ({ convoyApi: { setPermission: jest.fn(async () => undefined) } }));

type ConvoyValue = ReturnType<typeof useConvoy>;
let mockConvoy: ConvoyValue;

const member = (userId: string, role: 'owner' | 'member', name: string): Member => ({
  convoy_id: 'c1',
  user_id: userId,
  role,
  vehicle_tag: null,
  sharing_paused: false,
  quick_status: null,
  quick_status_at: null,
  joined_at: '2026-12-08T10:00:00Z',
  profile: { id: userId, display_name: name, vehicle_model: null, vehicle_color: '#2563EB' },
});
const members = [member('me', 'owner', 'Jonas'), member('anna', 'member', 'Anna')];

/** Jeder Aufruf erzeugt – wie ein neu geladenes Bundle – eine neue permissionsOf-Funktion */
function setServer(permissions: Record<string, Permission[]>, reload: ConvoyValue['reload']) {
  mockConvoy = {
    convoyId: 'c1',
    bundle: { convoy: { id: 'c1', name: 'Eifeltour', status: 'planned' }, members, permissions } as unknown as ConvoyValue['bundle'],
    myContext: { role: 'owner', permissions: [] },
    permissionsOf: (id: string) => permissions[id] ?? [],
    reload,
  } as unknown as ConvoyValue;
}

const api = convoyApi as jest.Mocked<typeof convoyApi>;
const row = (p: Permission) => screen.getByLabelText(`${PERMISSION_LABEL[p]} für Anna`);
const checked = (p: Permission) => (row(p).props.accessibilityState as { checked: boolean }).checked;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

test('N-1: Nach Erfolg und gelungenem Neuladen gilt der Serverstand, auch wenn ein zweites Gerät zurückgeschaltet hat', async () => {
  // Neuladen gelingt; der Server meldet (zweites Gerät hat zurückgeschaltet) weiterhin kein Recht
  const reload = jest.fn(async () => {
    setServer({}, reload);
    return true;
  });
  setServer({}, reload);
  const view = await render(<PermissionsScreen />);
  await fireEvent.press(row('editRoute'));
  await act(async () => undefined);
  await view.rerender(<PermissionsScreen />);

  for (let i = 0; i < 3; i++) {
    setServer({}, reload);
    await view.rerender(<PermissionsScreen />);
  }
  expect(reload).toHaveBeenCalledTimes(1);
  expect(checked('editRoute')).toBe(false);
});

test('N-1: Nach gelungenem Neuladen mit dem neuen Wert folgen spätere Bundles dem Server', async () => {
  const reload = jest.fn(async () => {
    setServer({ anna: ['invite'] }, reload);
    return true;
  });
  setServer({}, reload);
  const view = await render(<PermissionsScreen />);
  await fireEvent.press(row('invite'));
  await act(async () => undefined);
  await view.rerender(<PermissionsScreen />);
  expect(checked('invite')).toBe(true);

  // Person verlässt die Kolonne und tritt neu bei: keine Rechte mehr
  setServer({}, reload);
  await view.rerender(<PermissionsScreen />);
  expect(checked('invite')).toBe(false);
});

test('N-1: Ein Neuladen, das nicht bestätigt (false), lässt den Schalter nicht zurückspringen', async () => {
  const reload = jest.fn(async () => false);
  setServer({}, reload);
  const view = await render(<PermissionsScreen />);
  await fireEvent.press(row('startEnd'));
  await act(async () => undefined);
  setServer({}, reload);
  await view.rerender(<PermissionsScreen />);
  expect(checked('startEnd')).toBe(true);
});

test('N-2: Ein werfendes Neuladen erzeugt keine unbehandelte Ablehnung; der Wert bleibt stehen', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    const reload = jest.fn(async (): Promise<boolean> => {
      throw new Error('Netz weg');
    });
    setServer({}, reload);
    const view = await render(<PermissionsScreen />);
    await fireEvent.press(row('tagVehicles'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    await view.rerender(<PermissionsScreen />);
    expect(api.setPermission).toHaveBeenCalledWith('c1', 'anna', 'tagVehicles', true);
    expect(checked('tagVehicles')).toBe(true);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(unhandled).toEqual([]);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('N-1: Ein neuerer Tipp auf denselben Schalter wird vom älteren Neuladen nicht verworfen', async () => {
  let finishFirstReload: (ok: boolean) => void = () => undefined;
  const reload = jest
    .fn<Promise<boolean>, []>()
    .mockImplementationOnce(() => new Promise<boolean>((r) => (finishFirstReload = r)))
    .mockImplementation(() => new Promise<boolean>(() => undefined));
  setServer({}, reload);
  const view = await render(<PermissionsScreen />);
  await fireEvent.press(row('planTrip')); // an
  await act(async () => undefined);
  await fireEvent.press(row('planTrip')); // wieder aus, während das erste Neuladen noch läuft
  await act(async () => undefined);
  expect(checked('planTrip')).toBe(false);
  // Server meldet noch "an" (Stand nach dem ersten Tipp)
  setServer({ anna: ['planTrip'] }, reload);
  await act(async () => finishFirstReload(true));
  await view.rerender(<PermissionsScreen />);
  expect(checked('planTrip')).toBe(false);
});

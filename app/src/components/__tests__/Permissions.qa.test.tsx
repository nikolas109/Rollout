// QA: Korrektur im Berechtigungen-Bildschirm (Sperre während offener Anfrage, optimistischer Wert bis zur Bestätigung)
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
function setServer(permissions: Record<string, Permission[]>, reload: ConvoyValue['reload'] = jest.fn(async () => undefined)) {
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
const state = (p: Permission) => row(p).props.accessibilityState as { checked: boolean; disabled: boolean; busy: boolean };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

test('ein veraltetes Bundle ohne den neuen Wert hebt den optimistischen Wert nicht auf; das bestätigende schon', async () => {
  setServer({});
  const view = await render(<PermissionsScreen />);
  await fireEvent.press(row('editRoute'));
  await act(async () => undefined);
  expect(state('editRoute').checked).toBe(true);

  // Neu geladen, aber noch ohne den Eintrag (z. B. Antwort einer älteren Anfrage)
  setServer({});
  await view.rerender(<PermissionsScreen />);
  expect(state('editRoute').checked).toBe(true);

  setServer({ anna: ['editRoute'] });
  await view.rerender(<PermissionsScreen />);
  expect(state('editRoute').checked).toBe(true);

  // Danach gilt wieder allein der Serverstand
  setServer({});
  await view.rerender(<PermissionsScreen />);
  expect(state('editRoute').checked).toBe(false);
});

test('Abgleich im Rendern läuft nicht in eine Schleife, auch bei vielen neuen Bundles ohne offene Werte', async () => {
  setServer({ anna: ['invite'] });
  const view = await render(<PermissionsScreen />);
  for (let i = 0; i < 20; i++) {
    setServer(i % 2 ? { anna: ['invite'] } : {});
    await view.rerender(<PermissionsScreen />);
    expect(state('invite').checked).toBe(i % 2 === 1);
  }
});

test('nach einem Fehler ist der Schalter wieder frei und ein zweiter Versuch geht durch', async () => {
  setServer({});
  api.setPermission.mockRejectedValueOnce(new Error('offline'));
  await render(<PermissionsScreen />);
  await fireEvent.press(row('startEnd'));
  await act(async () => undefined);
  expect(state('startEnd')).toMatchObject({ checked: false, disabled: false, busy: false });
  expect(Alert.alert).toHaveBeenCalledWith('Berechtigung nicht geändert', 'offline');
  expect(mockConvoy.reload).not.toHaveBeenCalled();

  await fireEvent.press(row('startEnd'));
  await act(async () => undefined);
  expect(api.setPermission).toHaveBeenCalledTimes(2);
  expect(api.setPermission).toHaveBeenLastCalledWith('c1', 'anna', 'startEnd', true);
  expect(state('startEnd').checked).toBe(true);
});

test('Verlassen des Bildschirms während einer offenen Anfrage wirft keinen Fehler', async () => {
  setServer({});
  let resolve: () => void = () => undefined;
  api.setPermission.mockImplementationOnce(() => new Promise<void>((r) => (resolve = r)));
  const view = await render(<PermissionsScreen />);
  await fireEvent.press(row('invite'));
  await view.unmount();
  await act(async () => resolve());
  expect(mockConvoy.reload).toHaveBeenCalledTimes(1);
});

test('Sperre gilt je Schalter und je Person: parallele Anfragen für verschiedene Schalter', async () => {
  setServer({});
  const resolvers: (() => void)[] = [];
  api.setPermission.mockImplementation(() => new Promise<void>((r) => resolvers.push(r)));
  await render(<PermissionsScreen />);
  await fireEvent.press(row('invite'));
  await fireEvent.press(row('editRoute'));
  expect(api.setPermission).toHaveBeenCalledTimes(2);
  expect(state('invite').busy).toBe(true);
  expect(state('editRoute').busy).toBe(true);
  await act(async () => resolvers.forEach((r) => r()));
  expect(state('invite').busy).toBe(false);
  expect(state('editRoute').busy).toBe(false);
  api.setPermission.mockImplementation(async () => undefined);
});

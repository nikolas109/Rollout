import * as Location from 'expo-location';
import { watchOwnPosition } from '../locationService';

jest.mock('expo-location', () => ({
  Accuracy: { High: 4, Balanced: 3 },
  requestForegroundPermissionsAsync: jest.fn(),
  watchPositionAsync: jest.fn(),
}));

const mocked = Location as jest.Mocked<typeof Location>;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

test('abgelehnte Standortgenauigkeit: ohne erneuten Dialog weiter teilen statt gar nicht', async () => {
  mocked.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
  mocked.watchPositionAsync
    .mockRejectedValueOnce(new Error('Location request failed due to unsatisfied device settings'))
    .mockResolvedValueOnce({ remove: jest.fn() } as never);

  const result = await watchOwnPosition(() => undefined);

  expect(result.watch).toBeDefined();
  expect(mocked.watchPositionAsync.mock.calls.map(([options]) => options.mayShowUserSettingsDialog)).toEqual([true, false]);
});

test('verweigerte Berechtigung und fehlender Standort werden unterschieden', async () => {
  mocked.requestForegroundPermissionsAsync.mockResolvedValueOnce({ status: 'denied' } as never);
  expect(await watchOwnPosition(() => undefined)).toEqual({ problem: 'permission' });

  mocked.requestForegroundPermissionsAsync.mockResolvedValueOnce({ status: 'granted' } as never);
  mocked.watchPositionAsync.mockRejectedValue(new Error('GPS aus'));
  expect(await watchOwnPosition(() => undefined)).toEqual({ problem: 'unavailable' });
});

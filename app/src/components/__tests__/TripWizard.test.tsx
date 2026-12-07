import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { searchPlaces } from '@/services/routingService';
import { TripWizard } from '../TripWizard';

jest.mock('@/services/routingService', () => ({
  searchPlaces: jest.fn(),
  calculateRoute: jest.fn(async (points: { lat: number; lng: number }[]) => ({
    geometry: { type: 'LineString', coordinates: points.map((p) => [p.lng, p.lat]) },
    distance_m: 52_000,
    duration_s: 3100,
    steps: [],
    approximate: true,
  })),
}));
jest.mock('@/services/locationService', () => ({ getCurrentPosition: jest.fn(async () => null) }));
jest.mock('@/services/convoyService', () => ({ fetchInviteCode: jest.fn(async () => 'K7X2QP') }));
jest.mock('react-native-qrcode-svg', () => () => null);
jest.mock('expo-linking', () => ({ createURL: (path: string) => `exp://test/--/${path}` }));
jest.mock('react-native-maps', () => {
  const { forwardRef, useImperativeHandle } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const MapView = forwardRef(({ children }: { children?: unknown }, ref: unknown) => {
    useImperativeHandle(ref, () => ({ animateToRegion: jest.fn(), fitToCoordinates: jest.fn() }));
    return <View>{children}</View>;
  });
  const Child = ({ children }: { children?: unknown }) => <View>{children}</View>;
  return { __esModule: true, default: MapView, Marker: Child, Polyline: Child };
});

const mockedSearch = searchPlaces as jest.MockedFunction<typeof searchPlaces>;
const bonn = { label: 'Bonn Hbf, Bonn', name: 'Bonn Hbf', lat: 50.732, lng: 7.097 };
const ring = { label: 'Nürburgring, Nürburg, RP', name: 'Nürburgring', lat: 50.335, lng: 6.947 };
const pause = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const isDisabled = (label: RegExp) => screen.getByRole('button', { name: label }).props.accessibilityState?.disabled;

async function pick(placeholder: string, place: typeof bonn) {
  mockedSearch.mockResolvedValueOnce([place]);
  await fireEvent.changeText(screen.getByLabelText(placeholder), place.name);
  await fireEvent.press(await screen.findByLabelText(place.label));
}

test('Kolonne Schritt für Schritt anlegen: Weiter erst bei gültigem Schritt, Zurück behält Eingaben', async () => {
  const onSubmit = jest.fn(async () => 'c1');
  const onFinish = jest.fn();
  await render(<TripWizard mode="convoy" submitLabel="Kolonne erstellen" onSubmit={onSubmit} onFinish={onFinish} />);

  expect(screen.getByText('Schritt 1 von 6')).toBeTruthy();
  expect(isDisabled(/Weiter/)).toBe(true);
  await pick('Treffpunkt: Adresse oder Ort suchen', bonn);
  expect(isDisabled(/Weiter/)).toBe(false);
  await fireEvent.press(screen.getByRole('button', { name: /Weiter/ }));

  expect(screen.getByText('Schritt 2 von 6')).toBeTruthy();
  await pick('Ziel: Adresse oder Ort suchen', ring);
  await pause(700); // Routenvorschau (entprellt)
  expect(screen.getByText(/52 km/)).toBeTruthy();

  // Zurück und wieder vor: Treffpunkt und Ziel bleiben erhalten
  await fireEvent.press(screen.getByRole('button', { name: /Zurück/ }));
  expect(screen.getByDisplayValue('Bonn Hbf')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: /Weiter/ }));
  expect(screen.getByDisplayValue('Nürburgring')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: /Weiter/ }));

  // Zwischenstopps sind optional
  expect(screen.getByText('Schritt 3 von 6')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: /Überspringen/ }));

  // Name ist aus dem Ziel vorgeschlagen
  expect(screen.getByDisplayValue('Ausfahrt Nürburgring')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: /Weiter/ }));

  expect(screen.getByText('Schritt 5 von 6')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: /Kolonne erstellen/ }));
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({
      name: 'Ausfahrt Nürburgring',
      waypoints: [
        { type: 'meetup', label: 'Bonn Hbf', lat: bonn.lat, lng: bonn.lng },
        { type: 'destination', label: 'Nürburgring', lat: ring.lat, lng: ring.lng },
      ],
    }),
  );

  // Einladen direkt nach dem Erstellen
  expect(await screen.findByText('K7X2QP')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: /Zur Lobby/ }));
  expect(onFinish).toHaveBeenCalledWith('c1');
});

test('neue Fahrt: vorausgefüllt mit der letzten Route, ohne Name und Einladen', async () => {
  const onSubmit = jest.fn(async () => 'c1');
  const onFinish = jest.fn();
  await render(
    <TripWizard
      mode="trip"
      initial={[
        { type: 'meetup', label: 'Bonn Hbf', lat: bonn.lat, lng: bonn.lng },
        { type: 'destination', label: 'Nürburgring', lat: ring.lat, lng: ring.lng },
      ]}
      submitLabel="Fahrt planen"
      onSubmit={onSubmit}
      onFinish={onFinish}
    />,
  );
  for (let i = 0; i < 3; i++) await fireEvent.press(screen.getByRole('button', { name: /Weiter|Überspringen/ }));
  expect(screen.getByText('Schritt 4 von 4')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: /Fahrt planen/ }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(onFinish).toHaveBeenCalledWith('c1');
});

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { searchPlaces } from '@/services/routingService';
import { PlaceSearch, SEARCH_DEBOUNCE_MS } from '../PlaceSearch';

jest.mock('@/services/routingService', () => ({ searchPlaces: jest.fn() }));

const mockedSearch = searchPlaces as jest.MockedFunction<typeof searchPlaces>;
const nuerburgring = { label: 'Nürburgring, Nürburg, RP, Deutschland', name: 'Nürburgring', lat: 50.33, lng: 6.94 };
const pause = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

beforeEach(() => {
  mockedSearch.mockReset();
});

test('sucht erst nach einer Tipppause und übernimmt den gewählten Vorschlag', async () => {
  mockedSearch.mockResolvedValue([nuerburgring]);
  const onSelect = jest.fn();
  await render(<PlaceSearch placeholder="Ziel suchen" onSelect={onSelect} getFocus={() => ({ lat: 50.7, lng: 7.1 })} />);

  const input = screen.getByLabelText('Ziel suchen');
  await fireEvent.changeText(input, 'Nü');
  await fireEvent.changeText(input, 'Nürb');
  await fireEvent.changeText(input, 'Nürburgring');
  expect(mockedSearch).not.toHaveBeenCalled();

  const suggestion = await screen.findByLabelText(nuerburgring.label);
  expect(mockedSearch).toHaveBeenCalledTimes(1);
  expect(mockedSearch).toHaveBeenCalledWith('Nürburgring', { lat: 50.7, lng: 7.1 });

  await fireEvent.press(suggestion);
  expect(onSelect).toHaveBeenCalledWith(nuerburgring);
});

test('verwirft veraltete Antworten, wenn inzwischen weitergetippt wurde', async () => {
  let resolveFirst: (value: (typeof nuerburgring)[]) => void = () => undefined;
  mockedSearch
    .mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
    .mockResolvedValueOnce([]);
  await render(<PlaceSearch placeholder="Ziel suchen" onSelect={jest.fn()} />);
  const input = screen.getByLabelText('Ziel suchen');

  await fireEvent.changeText(input, 'Bonn');
  await pause(SEARCH_DEBOUNCE_MS + 50);
  await fireEvent.changeText(input, 'Bonn Hbf');
  await waitFor(() => expect(screen.getByText(/Keine Treffer/)).toBeTruthy());

  await act(async () => {
    resolveFirst([nuerburgring]);
  });
  expect(mockedSearch).toHaveBeenCalledTimes(2);
  expect(screen.queryByLabelText(nuerburgring.label)).toBeNull();
});

// QA-Tests für useMapOrientation (F2: AsyncStorage rollout.mapOrientation, ungültige Werte, Wettlauf, Fehlerfälle)
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { ORIENTATION_STORAGE_KEY, ORIENTATION_TIMEOUT_MS, useMapOrientation } from '@/hooks/useMapOrientation';

function Probe() {
  const [orientation, setOrientation] = useMapOrientation();
  return (
    <>
      <Text testID="value">{orientation}</Text>
      <Text testID="set-north" onPress={() => setOrientation('north')}>
        north
      </Text>
      <Text testID="set-heading" onPress={() => setOrientation('heading')}>
        heading
      </Text>
    </>
  );
}

const current = () => screen.getByTestId('value').props.children;
const settle = () => act(async () => {});

beforeEach(async () => {
  jest.restoreAllMocks();
  await AsyncStorage.clear();
});

describe('useMapOrientation (F2: rollout.mapOrientation)', () => {
  it('verwendet den Schlüssel rollout.mapOrientation und startet ohne gespeicherten Wert in Fahrtrichtung', async () => {
    expect(ORIENTATION_STORAGE_KEY).toBe('rollout.mapOrientation');
    await render(<Probe />);
    await settle();
    expect(current()).toBe('heading');
  });

  it('lädt gespeichertes „north“ und gespeichertes „heading“ aus AsyncStorage', async () => {
    await AsyncStorage.setItem('rollout.mapOrientation', 'north');
    const view = await render(<Probe />);
    await settle();
    expect(current()).toBe('north');
    await view.unmount();

    await AsyncStorage.setItem('rollout.mapOrientation', 'heading');
    await render(<Probe />);
    await settle();
    expect(current()).toBe('heading');
  });

  it('speichert Nutzerwahlen unter rollout.mapOrientation', async () => {
    await render(<Probe />);
    await settle();

    await fireEvent.press(screen.getByTestId('set-north'));
    await settle();
    expect(current()).toBe('north');
    expect(await AsyncStorage.getItem('rollout.mapOrientation')).toBe('north');

    await fireEvent.press(screen.getByTestId('set-heading'));
    await settle();
    expect(current()).toBe('heading');
    expect(await AsyncStorage.getItem('rollout.mapOrientation')).toBe('heading');
  });

  it.each(['south', '', 'NORTH', 'Heading', 'null', '123', '{"v":"north"}'])(
    'ignoriert ungültigen gespeicherten Wert %p und bleibt bei „heading“',
    async (invalid) => {
      await AsyncStorage.setItem('rollout.mapOrientation', invalid);
      await render(<Probe />);
      await settle();
      expect(current()).toBe('heading');
    },
  );

  it('Wettlauf: Nutzerwahl „heading“ vor Abschluss des Ladens gewinnt gegen gespeichertes „north“', async () => {
    let resolveLoad!: (value: string | null) => void;
    jest.spyOn(AsyncStorage, 'getItem').mockReturnValueOnce(
      new Promise<string | null>((resolve) => {
        resolveLoad = resolve;
      }),
    );

    await render(<Probe />);
    expect(current()).toBe('heading');

    // Nutzer wählt aktiv, bevor AsyncStorage antwortet
    await fireEvent.press(screen.getByTestId('set-heading'));
    await act(async () => {
      resolveLoad('north');
    });
    await settle();

    expect(current()).toBe('heading');
    expect(await AsyncStorage.getItem('rollout.mapOrientation')).toBe('heading');
  });

  it('Wettlauf: Nutzerwahl „north“ vor Abschluss des Ladens gewinnt gegen gespeichertes „heading“', async () => {
    let resolveLoad!: (value: string | null) => void;
    jest.spyOn(AsyncStorage, 'getItem').mockReturnValueOnce(
      new Promise<string | null>((resolve) => {
        resolveLoad = resolve;
      }),
    );

    await render(<Probe />);
    await fireEvent.press(screen.getByTestId('set-north'));
    await act(async () => {
      resolveLoad('heading');
    });
    await settle();

    expect(current()).toBe('north');
    expect(await AsyncStorage.getItem('rollout.mapOrientation')).toBe('north');
  });

  it('fällt bei Lesefehler von AsyncStorage still auf „heading“ zurück', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValue(new Error('storage broken'));
    await render(<Probe />);
    await settle();
    expect(current()).toBe('heading');
  });

  it('übernimmt die Nutzerwahl im Zustand auch dann, wenn AsyncStorage.setItem fehlschlägt', async () => {
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValue(new Error('disk full'));
    await render(<Probe />);
    await settle();
    await fireEvent.press(screen.getByTestId('set-north'));
    await settle();
    expect(current()).toBe('north');
  });

  it('verursacht keinen Fehler, wenn die Komponente vor Abschluss des Ladens ausgehängt wird', async () => {
    let resolveLoad!: (value: string | null) => void;
    jest.spyOn(AsyncStorage, 'getItem').mockReturnValueOnce(
      new Promise<string | null>((resolve) => {
        resolveLoad = resolve;
      }),
    );

    const view = await render(<Probe />);
    await view.unmount();
    await act(async () => {
      resolveLoad('north');
    });
  });
});

describe('Runde 2: ready und Frist (F2, wie themeContext)', () => {
  function ReadyProbe() {
    const [orientation, setOrientation, ready] = useMapOrientation();
    return (
      <>
        <Text testID="r-value">{orientation}</Text>
        <Text testID="r-ready">{ready ? 'ready' : 'waiting'}</Text>
        <Text testID="r-north" onPress={() => setOrientation('north')}>
          north
        </Text>
      </>
    );
  }
  const ready = () => screen.getByTestId('r-ready').props.children;
  const value = () => screen.getByTestId('r-value').props.children;

  function holdRead() {
    let release: (v: string | null) => void = () => {};
    let fail: (e: Error) => void = () => {};
    const pending = new Promise<string | null>((resolve, reject) => {
      release = resolve;
      fail = reject;
    });
    jest.spyOn(AsyncStorage, 'getItem').mockReturnValue(pending);
    return { release, fail };
  }

  afterEach(() => {
    jest.useRealTimers();
  });

  it('ist bis zur Antwort nicht bereit und danach sofort bereit', async () => {
    const { release } = holdRead();
    await render(<ReadyProbe />);
    expect(ready()).toBe('waiting');
    await act(async () => release('north'));
    expect(ready()).toBe('ready');
    expect(value()).toBe('north');
  });

  it('wird bei Lesefehler bereit und bleibt bei „heading“', async () => {
    const { fail } = holdRead();
    await render(<ReadyProbe />);
    await act(async () => fail(new Error('kaputt')));
    expect(ready()).toBe('ready');
    expect(value()).toBe('heading');
  });

  it('wird ohne Antwort genau nach ORIENTATION_TIMEOUT_MS bereit; ein späterer Wert gilt noch', async () => {
    jest.useFakeTimers();
    const { release } = holdRead();
    await render(<ReadyProbe />);
    await act(async () => jest.advanceTimersByTime(ORIENTATION_TIMEOUT_MS - 1));
    expect(ready()).toBe('waiting');
    await act(async () => jest.advanceTimersByTime(1));
    expect(ready()).toBe('ready');
    expect(value()).toBe('heading');
    await act(async () => release('north'));
    expect(value()).toBe('north');
  });

  it('eine Nutzerwahl macht sofort bereit und gewinnt gegen den später geladenen Wert', async () => {
    const { release } = holdRead();
    await render(<ReadyProbe />);
    await fireEvent.press(screen.getByTestId('r-north'));
    expect(ready()).toBe('ready');
    await act(async () => release('heading'));
    expect(value()).toBe('north');
  });

  it('räumt den Frist-Timer beim Unmount auf', async () => {
    holdRead();
    const setSpy = jest.spyOn(globalThis, 'setTimeout');
    const clearSpy = jest.spyOn(globalThis, 'clearTimeout');
    const view = await render(<ReadyProbe />);
    const call = setSpy.mock.calls.findIndex((args) => args[1] === ORIENTATION_TIMEOUT_MS);
    expect(call).toBeGreaterThanOrEqual(0);
    const id = setSpy.mock.results[call].value;
    expect(clearSpy).not.toHaveBeenCalledWith(id);
    await view.unmount();
    expect(clearSpy).toHaveBeenCalledWith(id);
  });
});

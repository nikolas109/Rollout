import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen as rendered } from 'expo-router/testing-library';
import { Pressable, Text } from 'react-native';
import { goToOverview, useGoToLobby } from '../navigation';

// Gleiche Struktur wie src/app: Root-Stack mit verschachteltem Stack je Kolonne
function screen(name: string) {
  return function Screen() {
    return <Text>{name}</Text>;
  };
}
function LiveMap() {
  const goToLobby = useGoToLobby();
  return (
    <Pressable onPress={goToLobby}>
      <Text>Live-Karte</Text>
    </Pressable>
  );
}

const routes = {
  _layout: () => <Stack />,
  index: screen('Übersicht'),
  join: screen('Beitreten'),
  'convoy/[id]/_layout': () => <Stack />,
  'convoy/[id]/index': screen('Lobby'),
  'convoy/[id]/map': LiveMap,
  'convoy/[id]/members': screen('Teilnehmende'),
};

const go = (action: () => void) => act(async () => action());
const goToLobby = () => go(() => fireEvent.press(rendered.getByText('Live-Karte')));

describe('Zurück von der Live-Karte (Issue #7)', () => {
  test('Übersicht → Lobby → Karte: zurück in die Lobby, dann zur Übersicht', async () => {
    const app = await renderRouter(routes, { initialUrl: '/' });
    await go(() => router.push('/convoy/c1'));
    await go(() => router.push('/convoy/c1/map'));

    await goToLobby();
    expect(app.getPathname()).toBe('/convoy/c1');
    expect(rendered.getByText('Lobby')).toBeTruthy();

    await go(goToOverview);
    expect(app.getPathname()).toBe('/');
    expect(router.canGoBack()).toBe(false);
  });

  test('nach Beitritt (Lobby per replace geöffnet)', async () => {
    const app = await renderRouter(routes, { initialUrl: '/' });
    await go(() => router.push('/join'));
    await go(() => router.replace('/convoy/c1'));
    await go(() => router.push('/convoy/c1/map'));

    await goToLobby();
    expect(app.getPathname()).toBe('/convoy/c1');
  });

  test('Live-Karte ist erster Screen: router.back() bleibt hängen, goToLobby nicht', async () => {
    const app = await renderRouter(routes, { initialUrl: '/convoy/c1/map' });

    await go(() => router.back());
    expect(app.getPathname()).toBe('/convoy/c1/map'); // der ursprüngliche Bug

    await goToLobby();
    expect(app.getPathname()).toBe('/convoy/c1');

    await go(goToOverview);
    expect(app.getPathname()).toBe('/');
  });

  test('nach Teilnehmenden-Modal: Lobby statt zweiter Karte', async () => {
    const app = await renderRouter(routes, { initialUrl: '/' });
    await go(() => router.push('/convoy/c1'));
    await go(() => router.push('/convoy/c1/map'));
    await go(() => router.push('/convoy/c1/members'));
    await go(() => router.back());

    await goToLobby();
    expect(app.getPathname()).toBe('/convoy/c1');
    expect(router.canGoBack()).toBe(true);
  });

  test('von der Übersicht lässt sich die laufende Fahrt wieder öffnen', async () => {
    const app = await renderRouter(routes, { initialUrl: '/convoy/c1/map' });
    await go(goToOverview);
    await go(() => router.push('/convoy/c1'));
    await go(() => router.push('/convoy/c1/map'));
    expect(app.getPathname()).toBe('/convoy/c1/map');
  });
});

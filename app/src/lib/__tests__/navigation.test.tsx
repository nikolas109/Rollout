import { router, Stack } from 'expo-router';
import { act, renderRouter } from 'expo-router/testing-library';
import { Text } from 'react-native';
import { goToLobby, goToOverview } from '../navigation';

// Gleiche Struktur wie src/app: Root-Stack mit verschachteltem Stack je Kolonne
function screen(name: string) {
  return function Screen() {
    return <Text>{name}</Text>;
  };
}
const routes = {
  _layout: () => <Stack />,
  index: screen('Übersicht'),
  join: screen('Beitreten'),
  'convoy/[id]/_layout': () => <Stack />,
  'convoy/[id]/index': screen('Lobby'),
  'convoy/[id]/map': screen('Live-Karte'),
};

const go = (action: () => void) => act(async () => action());

describe('Zurück von der Live-Karte (Issue #7)', () => {
  test('Übersicht → Lobby → Karte: zurück in die Lobby, dann zur Übersicht', async () => {
    const app = await renderRouter(routes, { initialUrl: '/' });
    await go(() => router.push('/convoy/c1'));
    await go(() => router.push('/convoy/c1/map'));

    await go(() => goToLobby('c1'));
    expect(app.getPathname()).toBe('/convoy/c1');

    await go(goToOverview);
    expect(app.getPathname()).toBe('/');
    expect(router.canGoBack()).toBe(false);
  });

  test('nach Beitritt (Lobby per replace geöffnet)', async () => {
    const app = await renderRouter(routes, { initialUrl: '/' });
    await go(() => router.push('/join'));
    await go(() => router.replace('/convoy/c1'));
    await go(() => router.push('/convoy/c1/map'));

    await go(() => goToLobby('c1'));
    expect(app.getPathname()).toBe('/convoy/c1');
  });

  test('Live-Karte ist erster Screen: router.back() bleibt hängen, goToLobby nicht', async () => {
    const app = await renderRouter(routes, { initialUrl: '/convoy/c1/map' });

    await go(() => router.back());
    expect(app.getPathname()).toBe('/convoy/c1/map'); // der ursprüngliche Bug

    await go(() => goToLobby('c1'));
    expect(app.getPathname()).toBe('/convoy/c1');

    await go(goToOverview);
    expect(app.getPathname()).toBe('/');
  });

  test('von der Übersicht lässt sich die laufende Fahrt wieder öffnen', async () => {
    const app = await renderRouter(routes, { initialUrl: '/convoy/c1/map' });
    await go(goToOverview);
    await go(() => router.push('/convoy/c1'));
    await go(() => router.push('/convoy/c1/map'));
    expect(app.getPathname()).toBe('/convoy/c1/map');
  });
});

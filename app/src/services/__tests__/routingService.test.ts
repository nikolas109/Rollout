import { Linking, Platform } from 'react-native';
import { openInMapsApp } from '@/services/routingService';

jest.mock('@/lib/supabase', () => ({
  supabase: { functions: { invoke: jest.fn() } },
}));

afterEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
});

describe('routingService.openInMapsApp (AK 5: iOS öffnet Apple Karten)', () => {
  const TARGET = { lat: 50.9413, lng: 6.9583 };

  test('öffnet auf iOS Apple Karten mit Zielkoordinaten und URL-kodiertem Label', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(undefined);

    await openInMapsApp(TARGET, 'Kölner Dom & Bahnhof');

    expect(openURL).toHaveBeenCalledTimes(1);
    expect(openURL).toHaveBeenCalledWith(
      `http://maps.apple.com/?daddr=50.9413,6.9583&dirflg=d&q=${encodeURIComponent('Kölner Dom & Bahnhof')}`,
    );
  });

  test('öffnet auf Android Google-Navigation-Deeplink', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(undefined);

    await openInMapsApp(TARGET, 'Kölner Dom');

    expect(openURL).toHaveBeenCalledTimes(1);
    expect(openURL).toHaveBeenCalledWith('google.navigation:q=50.9413,6.9583');
  });

  test('fällt auf iOS auf Google-Maps-Web-URL zurück, falls Apple Karten nicht geöffnet werden kann', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const openURL = jest
      .spyOn(Linking, 'openURL')
      .mockRejectedValueOnce(new Error('Cannot open URL'))
      .mockResolvedValueOnce(undefined);

    await openInMapsApp(TARGET, 'Ziel');

    expect(openURL).toHaveBeenCalledTimes(2);
    expect(openURL).toHaveBeenNthCalledWith(1, 'http://maps.apple.com/?daddr=50.9413,6.9583&dirflg=d&q=Ziel');
    expect(openURL).toHaveBeenNthCalledWith(
      2,
      'https://www.google.com/maps/dir/?api=1&destination=50.9413,6.9583&travelmode=driving',
    );
  });
});

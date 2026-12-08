import { Platform } from 'react-native';
import type { MapStyleElement } from 'react-native-maps';
import type { Scheme } from '@/domain/sun';

/**
 * Dunkles Kartendesign für Google Maps (Android) in neutralem Graphit, passend zum dunklen Hintergrund #141414;
 * iOS nutzt userInterfaceStyle="dark" (8.3). Land, Straßen und POI sind neutral grau (R, G, B höchstens 8 auseinander).
 */
export const DARK_MAP_STYLE: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#1e1e1e' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#9a9a94' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#141414' }] },
  { featureType: 'administrative.country', elementType: 'geometry.stroke', stylers: [{ color: '#3a3a3a' }] },
  { featureType: 'landscape.natural', elementType: 'geometry', stylers: [{ color: '#1a1a1a' }] },
  { featureType: 'poi', elementType: 'geometry', stylers: [{ color: '#242424' }] },
  { featureType: 'poi', elementType: 'labels.text.fill', stylers: [{ color: '#8a8a84' }] },
  { featureType: 'poi.park', elementType: 'geometry.fill', stylers: [{ color: '#1d201d' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#2e2e2e' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#a6a6a0' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#3a3a3a' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#333333' }] },
  { featureType: 'transit', elementType: 'labels.text.fill', stylers: [{ color: '#a6a6a0' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#141618' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#6b6b66' }] },
];

/**
 * Heller Kartenmodus auf Android: kein eigener Stil (Google-Standard). Leere Liste statt undefined, weil
 * react-native-maps einen fehlenden Stil ignoriert und sonst nach einem Wechsel der dunkle Stil stehen bliebe.
 */
export const LIGHT_MAP_STYLE: MapStyleElement[] = [];

/** Props für MapView je Kartenmodus: iOS über userInterfaceStyle, Android über customMapStyle (3.4) */
export function mapSchemeProps(scheme: Scheme): { userInterfaceStyle: Scheme; customMapStyle: MapStyleElement[] | undefined } {
  return {
    userInterfaceStyle: scheme,
    customMapStyle: Platform.OS === 'android' ? (scheme === 'dark' ? DARK_MAP_STYLE : LIGHT_MAP_STYLE) : undefined,
  };
}

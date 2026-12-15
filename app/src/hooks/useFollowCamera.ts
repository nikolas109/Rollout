// Folge-Kamera der Live-Karte: führt die Kamera dem eigenen Fahrzeug nach (Anforderung „Folge-Kamera“, F1–F4).
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import type MapView from 'react-native-maps';
import {
  followCamera,
  followDuration,
  shortestRotation,
  travelHeading,
  vehicleOffsetPt,
  type MapOrientation,
} from '@/domain/followCamera';
import { haversineMeters } from '@/domain/geo';
import { useMapOrientation } from '@/hooks/useMapOrientation';
import type { OwnPosition } from '@/services/locationService';

/** Dauer für Wechsel ohne neue Position (Ausrichtung, Lage des Fahrzeugs, Kompass) */
export const TOGGLE_MS = 600;
/** Messstrecke auf dem Bildschirm für den Maßstab */
const SCALE_PROBE_PT = 100;

export type FollowCamera = {
  following: boolean;
  orientation: MapOrientation;
  /** Aktuelle Kamera-Ausrichtung in Grad (für die Kompassnadel) */
  cameraHeading: number;
  toggleFollowing: () => void;
  stopFollowing: () => void;
  pressCompass: () => void;
  onMapLayout: (e: LayoutChangeEvent) => void;
  /** Höhe des unteren Stapels ohne die Kamera-Buttons */
  setBottomHeight: (height: number) => void;
  onMapReady: () => void;
  onRegionChangeComplete: () => void;
};

/**
 * Folge-Modus startet beim Öffnen (F1). `own === null` pausiert ihn nur; beenden können ihn nur 📍, Gesten und
 * „Alle Fahrzeuge zeigen“ (stopFollowing). Kamerabefehle gehen nur über animateCamera ohne Zoom, der Zoom bleibt.
 */
export function useFollowCamera(mapRef: RefObject<MapView | null>, own: OwnPosition | null, demo: boolean): FollowCamera {
  const [orientation, setOrientation, orientationReady] = useMapOrientation();
  const [following, setFollowing] = useState(true);
  const [cameraHeading, setCameraHeading] = useState(0);
  const [mapSize, setMapSize] = useState({ width: 0, height: 0 });
  const [bottomHeight, setBottomHeight] = useState(0);
  const [metersPerPt, setMetersPerPt] = useState<number | null>(null);
  const followingRef = useRef(following);
  const travel = useRef<number | null>(null);
  const cameraHeadingRef = useRef(0);
  const lastUpdate = useRef<{ at: number; lat: number; lng: number } | null>(null);

  useEffect(() => {
    followingRef.current = following;
    if (!following) lastUpdate.current = null;
  }, [following]);

  const offsetPt = vehicleOffsetPt(mapSize.height, bottomHeight);

  useEffect(() => {
    if (!own) return;
    travel.current = travelHeading(travel.current, own, demo);
    const map = mapRef.current;
    // Erst nach dem Laden der gemerkten Ausrichtung bewegen, sonst dreht die Kamera zuerst falsch (F2)
    if (!following || !map || !orientationReady) return;
    const now = Date.now();
    const last = lastUpdate.current;
    const moved = !last || last.lat !== own.lat || last.lng !== own.lng;
    // Neue Position: so lang wie der Abstand der Updates, damit die Kamera ohne Halt weitergleitet
    const duration = !moved ? TOGGLE_MS : followDuration(last ? now - last.at : null);
    if (moved) lastUpdate.current = { at: now, lat: own.lat, lng: own.lng };
    const camera = followCamera({
      me: own,
      orientation,
      travelHeading: travel.current,
      currentHeading: cameraHeadingRef.current,
      offsetPt,
      metersPerPt,
    });
    // Nur bei geänderter Ausrichtung neu rendern (sonst zweiter Render der Karte je Position)
    if (camera.heading !== cameraHeadingRef.current) {
      cameraHeadingRef.current = camera.heading;
      setCameraHeading(camera.heading);
    }
    map.animateCamera?.(
      { center: { latitude: camera.center.lat, longitude: camera.center.lng }, heading: camera.heading },
      { duration },
    );
  }, [own, demo, following, orientation, orientationReady, offsetPt, metersPerPt, mapRef]);

  const toggleFollowing = useCallback(() => setFollowing((on) => !on), []);
  const stopFollowing = useCallback(() => setFollowing(false), []);

  const pressCompass = () => {
    if (followingRef.current) {
      setOrientation(orientation === 'heading' ? 'north' : 'heading');
      return;
    }
    // Ohne Folge-Modus: nur nach Norden drehen, gespeicherte Ausrichtung bleibt
    const heading = shortestRotation(cameraHeadingRef.current, 0);
    cameraHeadingRef.current = heading;
    setCameraHeading(heading);
    mapRef.current?.animateCamera?.({ heading }, { duration: TOGGLE_MS });
  };

  // Maßstab (Meter je Punkt) über zwei Bildschirmpunkte: unabhängig von Plattform, Zoom-Einheit und Drehung
  const measureScale = () => {
    const map = mapRef.current;
    const { width, height } = mapSize;
    if (!map || typeof map.coordinateForPoint !== 'function' || height <= 0) return;
    const x = width / 2;
    Promise.all([map.coordinateForPoint({ x, y: height / 2 }), map.coordinateForPoint({ x, y: height / 2 + SCALE_PROBE_PT })])
      .then(([a, b]) => {
        const scale = haversineMeters({ lat: a.latitude, lng: a.longitude }, { lat: b.latitude, lng: b.longitude }) / SCALE_PROBE_PT;
        if (!(scale > 0)) return;
        // Kleine Abweichungen ignorieren, sonst stieße jede Kamerabewegung eine neue an
        setMetersPerPt((prev) => (prev !== null && Math.abs(scale - prev) / prev < 0.05 ? prev : scale));
      })
      .catch(() => {});
  };

  const onRegionChangeComplete = () => {
    measureScale();
    // Nach Gesten die tatsächliche Drehung für die Kompassnadel übernehmen
    if (followingRef.current) return;
    mapRef.current
      ?.getCamera?.()
      .then((camera) => {
        if (followingRef.current || !Number.isFinite(camera.heading)) return;
        cameraHeadingRef.current = camera.heading;
        setCameraHeading(camera.heading);
      })
      .catch(() => {});
  };

  const onMapLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setMapSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  };

  return {
    following,
    orientation,
    cameraHeading,
    toggleFollowing,
    stopFollowing,
    pressCompass,
    onMapLayout,
    setBottomHeight,
    onMapReady: measureScale,
    onRegionChangeComplete,
  };
}

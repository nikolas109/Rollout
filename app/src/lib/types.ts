import type { StoredRole } from '@/domain/permissions';
import type { QuickStatus } from '@/domain/quickStatus';
import type { RouteStep } from '@/domain/navigation';

export type Profile = {
  id: string;
  display_name: string;
  vehicle_model: string | null;
  vehicle_color: string;
};

export type ConvoyStatus = 'planned' | 'active' | 'ended';

export type LineString = { type: 'LineString'; coordinates: [number, number][] };

export type Convoy = {
  id: string;
  name: string;
  status: ConvoyStatus;
  route_geometry: LineString | null;
  route_distance_m: number | null;
  route_duration_s: number | null;
  route_updated_at: string | null;
  created_by: string;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
};

/** Beendete Fahrt einer Kolonne (Verlauf, Issue #6) – nur Zusammenfassung, keine Positionen */
export type Trip = {
  id: string;
  destination_label: string | null;
  distance_m: number | null;
  duration_s: number | null;
  participants: number;
  started_at: string | null;
  ended_at: string;
};

export type Member = {
  convoy_id: string;
  user_id: string;
  role: StoredRole;
  vehicle_tag: 'lead' | 'sweep' | null;
  sharing_paused: boolean;
  quick_status: QuickStatus | null;
  quick_status_at: string | null;
  joined_at: string;
  profile: Profile | null;
};

/** Eintrag der Sperrliste (nur für den Ersteller lesbar); display_name ist ein Schnappschuss beim Entfernen */
export type ConvoyBan = {
  user_id: string;
  display_name: string;
  banned_at: string;
};

export type WaypointType = 'meetup' | 'stop' | 'destination';

export type Waypoint = {
  type: WaypointType;
  label: string;
  lat: number;
  lng: number;
};

export type ConvoyEventType =
  | 'route_changed'
  | 'status'
  | 'member_joined'
  | 'member_left'
  | 'member_removed'
  | 'role_changed'
  | 'quick_status'
  | 'owner_transferred'
  | 'vehicle_tag'
  | 'permission_changed'
  | 'member_unbanned';

export type ConvoyEvent = {
  id: string;
  convoy_id: string;
  created_by: string | null;
  type: ConvoyEventType;
  payload: Record<string, unknown>;
  created_at: string;
};

export type LivePosition = {
  userId: string;
  lat: number;
  lng: number;
  heading: number | null;
  speed: number | null;
  /** Lokaler Empfangszeitpunkt (ms) – unabhängig von abweichenden Geräteuhren */
  lastSeen: number;
};

export type RouteResult = {
  geometry: LineString;
  distance_m: number;
  duration_s: number;
  steps: RouteStep[];
  /** true = Luftlinien-Fallback, weil der Routing-Dienst nicht erreichbar war */
  approximate: boolean;
};

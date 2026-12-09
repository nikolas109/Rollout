import type { ConvoyStatus } from './types';

export const STATUS_LABEL: Record<ConvoyStatus, string> = {
  planned: '🗓 Geplant',
  active: '🟢 Fahrt läuft',
  ended: '🏁 Fahrt beendet',
};

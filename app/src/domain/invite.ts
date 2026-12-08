export const INVITE_LINK_PREFIX = 'convoyconnect://join?code=';

/** Code-Eingabe tolerant gegenüber Groß-/Kleinschreibung, Leer- und Trennzeichen (ISO 9241-110). */
export function normalizeInviteCode(input: string): string {
  return input.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

export function isPlausibleInviteCode(code: string): boolean {
  return /^[A-Z0-9]{6,12}$/.test(code);
}

export function buildInviteLink(code: string): string {
  return `${INVITE_LINK_PREFIX}${encodeURIComponent(code)}`;
}

/** Liest einen Code aus einem QR-Inhalt: entweder der Code selbst oder ein Link mit ?code=… */
export function parseInvitePayload(data: string): string | null {
  const trimmed = data.trim();
  const match = trimmed.match(/[?&]code=([^&#]+)/i);
  let raw = trimmed;
  if (match) {
    try {
      raw = decodeURIComponent(match[1]);
    } catch {
      // Kaputte %-Kodierung (z. B. fremder QR-Code): kein Code, der Scan wird ignoriert
      return null;
    }
  }
  const candidate = normalizeInviteCode(raw);
  return isPlausibleInviteCode(candidate) ? candidate : null;
}

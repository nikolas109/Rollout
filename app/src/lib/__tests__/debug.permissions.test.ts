// QA: Bildschirmnamen der neuen Screens im Debug-Modus
import { screenName } from '../debug';

test('Berechtigungen und Moderator-Dashboard sind benannt', () => {
  expect(screenName('/convoy/abc/permissions')).toBe('Berechtigungen');
  expect(screenName('/convoy/abc/moderation')).toBe('Moderator-Dashboard');
});

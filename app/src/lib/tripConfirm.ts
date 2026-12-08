import { Alert } from 'react-native';

/** Bestätigung vor dem Fahrtstart – gleich in Lobby und Moderator-Dashboard */
export function confirmStartTrip(memberCount: number, onConfirm: () => void) {
  Alert.alert('Fahrt starten?', `Alle ${memberCount} Teilnehmenden teilen ab jetzt ihren Standort mit der Kolonne.`, [
    { text: 'Abbrechen', style: 'cancel' },
    { text: 'Starten', style: 'destructive', onPress: onConfirm },
  ]);
}

/** Bestätigung vor dem Fahrtende – gleich in Lobby und Moderator-Dashboard */
export function confirmEndTrip(memberCount: number, onConfirm: () => void) {
  Alert.alert('Fahrt beenden?', `Die Standortfreigabe endet für alle ${memberCount} Teilnehmenden.`, [
    { text: 'Abbrechen', style: 'cancel' },
    { text: 'Beenden', style: 'destructive', onPress: onConfirm },
  ]);
}

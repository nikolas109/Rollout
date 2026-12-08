import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import { exitMessage } from '@/domain/convoyExit';
import { useConvoy, useConvoyExit } from '@/hooks/useConvoy';
import { watchExitNotices } from '@/services/exitNoticeService';

/**
 * Einheitlich für alle Screens der Kolonne: Hat man keinen Zugriff mehr (entfernt, Kolonne gelöscht, auf einem anderen
 * Gerät verlassen oder beim Neuladen nicht mehr gefunden), erscheint ein passender Hinweis und es geht zur Startseite.
 */
export function ExitWatcher({ userId }: { userId: string }) {
  const { bundle, convoyId } = useConvoy();
  const { exitReason, reportExit } = useConvoyExit();
  // Letzter bekannter Name für den Hinweistext (das Bundle kann beim Austritt schon fehlen)
  const convoyName = useRef<string | null>(null);
  useEffect(() => {
    if (bundle?.convoy.name) convoyName.current = bundle.convoy.name;
  }, [bundle?.convoy.name]);

  useEffect(
    () =>
      watchExitNotices(userId, (notice) => {
        if (notice.convoyId === convoyId) reportExit(notice.reason);
      }),
    [userId, convoyId, reportExit],
  );

  // Nur einmal pro Austritt: Abhängig allein vom Grund, nicht vom Namen
  useEffect(() => {
    if (!exitReason) return;
    const { title, message } = exitMessage(exitReason, convoyName.current);
    Alert.alert(title, message);
    router.dismissTo('/');
  }, [exitReason]);
  return null;
}

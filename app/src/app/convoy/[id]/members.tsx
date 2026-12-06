import { Heading, Muted, Screen } from '@/components/ui';
import { MemberList } from '@/components/MemberList';
import { ROLE_DESCRIPTION } from '@/domain/permissions';
import { useConvoy } from '@/hooks/useConvoy';
import { useConvoyAnalysis } from '@/hooks/useConvoyAnalysis';
import { useSession } from '@/lib/session';

/** Teilnehmerliste im Fahrmodus mit Verbindungsstatus, Entfernung und Abriss-Markierung (FA-13, US-E-07) */
export default function Members() {
  const { userId } = useSession();
  const { bundle, myRole, convoyId, positions } = useConvoy();
  const { now, gapStates } = useConvoyAnalysis();
  if (!bundle || !userId) return null;

  return (
    <Screen>
      <Heading>{bundle.convoy.name}</Heading>
      {myRole ? <Muted>Deine Rolle: {ROLE_DESCRIPTION[myRole]}</Muted> : null}
      <MemberList
        convoyId={convoyId}
        members={bundle.members}
        myId={userId}
        myRole={myRole}
        positions={positions}
        gapStates={gapStates}
        now={now}
        showLiveStatus={bundle.convoy.status === 'active'}
      />
    </Screen>
  );
}

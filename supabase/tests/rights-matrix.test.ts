// Rechte (Ersteller und Einzelrechte statt fester Rechtematrix) und Akzeptanzkriterien US-R-01, US-E-01..05, US-MI-01/07, US-MO-01..03.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, createDatabase, createUser, rpc, sampleRoute, sampleWaypoints } from './harness.ts';

let db: PGlite;
let owner: string;
let helper: string;
let member: string;
let outsider: string;
let convoyId: string;
let inviteCode: string;

const rejects = (promise: Promise<unknown>, pattern: RegExp) => assert.rejects(promise, pattern);

async function count(userId: string | null, sql: string, params: unknown[] = [], topic?: string) {
  return asUser(
    db,
    userId,
    async (tx) => Number((await tx.query<{ n: number }>(`select count(*)::int as n from (${sql}) q`, params)).rows[0].n),
    { realtimeTopic: topic },
  );
}

before(async () => {
  db = await createDatabase();
  owner = await createUser(db, 'Jonas');
  helper = await createUser(db, 'Sarah');
  member = await createUser(db, 'Lea');
  outsider = await createUser(db, 'Fremd');
});

after(async () => {
  await db?.close();
});

describe('Kolonne erstellen (FA-02, US-E-01)', () => {
  test('ohne Ziel wird abgelehnt', async () => {
    await rejects(
      rpc(db, owner, 'create_convoy', { p_name: 'Ohne Ziel', p_waypoints: [sampleWaypoints[0]] }),
      /genau ein Ziel/,
    );
  });

  test('ohne Name wird abgelehnt', async () => {
    await rejects(rpc(db, owner, 'create_convoy', { p_name: '  ', p_waypoints: sampleWaypoints }), /Namen/);
  });

  test('ungültige Routengeometrie wird abgelehnt', async () => {
    await rejects(
      rpc(db, owner, 'create_convoy', {
        p_name: 'Kaputt',
        p_waypoints: sampleWaypoints,
        p_route: { geometry: { type: 'Point', coordinates: [1, 2] } },
      }),
      /Routengeometrie/,
    );
  });

  test('legt Kolonne, Ersteller-Rolle, Wegpunkte, Route und Einladungscode an', async () => {
    convoyId = await rpc<string>(db, owner, 'create_convoy', {
      p_name: 'Ausfahrt Eifel',
      p_waypoints: sampleWaypoints,
      p_route: sampleRoute,
    });

    const result = await asUser(db, owner, async (tx) => ({
      convoy: (await tx.query<any>('select * from convoys where id = $1', [convoyId])).rows[0],
      role: (await tx.query<any>('select role from convoy_members where convoy_id = $1', [convoyId])).rows[0].role,
      waypoints: (await tx.query<any>('select * from waypoints where convoy_id = $1 order by sequence', [convoyId])).rows,
      code: (await tx.query<any>('select code from convoy_invites where convoy_id = $1', [convoyId])).rows[0].code,
    }));

    assert.equal(result.convoy.status, 'planned');
    assert.equal(result.convoy.route_geometry.type, 'LineString');
    assert.equal(result.role, 'owner');
    assert.deepEqual(result.waypoints.map((w: any) => w.type), ['meetup', 'stop', 'destination']);
    assert.match(result.code, /^[A-HJ-NP-Z2-9]{6}$/);
    inviteCode = result.code;
  });
});

describe('Beitreten per Code (FA-03, US-MI-01)', () => {
  test('ungültiger Code liefert verständliche Fehlermeldung', async () => {
    await rejects(rpc(db, member, 'join_convoy', { p_code: 'ZZZZZZ' }), /Code ist ungültig/);
  });

  test('Code ist tolerant gegenüber Kleinschreibung und Leerzeichen; Rolle ist "member"', async () => {
    const messyCode = ` ${inviteCode.slice(0, 3).toLowerCase()} ${inviteCode.slice(3)} `;
    assert.equal(await rpc(db, member, 'join_convoy', { p_code: messyCode }), convoyId);
    assert.equal(await rpc(db, helper, 'join_convoy', { p_code: inviteCode }), convoyId);
    // doppelter Beitritt ist unschädlich
    assert.equal(await rpc(db, member, 'join_convoy', { p_code: inviteCode }), convoyId);

    const roles = await asUser(db, member, async (tx) =>
      (await tx.query<any>('select user_id, role from convoy_members where convoy_id = $1', [convoyId])).rows,
    );
    assert.equal(roles.length, 3);
    assert.equal(roles.find((r: any) => r.user_id === member).role, 'member');
  });
});

describe('Lesezugriff (RLS)', () => {
  test('Nicht-Mitglieder sehen weder Kolonne noch Mitglieder, Wegpunkte oder Profile', async () => {
    assert.equal(await count(outsider, 'select * from convoys'), 0);
    assert.equal(await count(outsider, 'select * from convoy_members'), 0);
    assert.equal(await count(outsider, 'select * from waypoints'), 0);
    assert.equal(await count(outsider, 'select * from profiles where id = $1', [owner]), 0);
  });

  test('anonyme Aufrufe haben keinen Tabellenzugriff', async () => {
    await rejects(count(null, 'select * from convoys'), /permission denied/);
  });

  test('Mitglieder sehen Kolonne und Profile der Mitfahrenden', async () => {
    assert.equal(await count(member, 'select * from convoys'), 1);
    assert.equal(await count(member, 'select * from profiles'), 3);
  });

  test('Einladungscode ist für Mitglieder unsichtbar (Rechtematrix: Einladen)', async () => {
    assert.equal(await count(member, 'select * from convoy_invites'), 0);
    assert.equal(await count(owner, 'select * from convoy_invites'), 1);
  });
});

describe('Berechtigungen vergeben (FA-06, US-E-02)', () => {
  const grant = (actor: string, user: string, permission: string) =>
    rpc(db, actor, 'set_permission', { p_convoy: convoyId, p_user: user, p_permission: permission, p_granted: true });

  test('Mitglieder dürfen keine Berechtigungen vergeben', async () => {
    await rejects(grant(member, member, 'invite'), /Berechtigung/);
  });

  test('Ersteller vergibt Einzelrechte; Events werden protokolliert', async () => {
    await grant(owner, helper, 'invite');
    await grant(owner, helper, 'editRoute');
    assert.equal(await count(member, 'select * from convoy_permissions where user_id = $1', [helper]), 2);
    assert.equal(await count(member, `select * from convoy_events where type = 'permission_changed'`), 2);
    // Auch mit Rechten vergibt man selbst keine
    await rejects(grant(helper, member, 'invite'), /Berechtigung/);
  });

  test('dem Ersteller selbst werden keine Rechte vergeben', async () => {
    await rejects(grant(owner, owner, 'invite'), /Ersteller/);
  });

  test('wer das Recht "invite" hat, sieht den Einladungscode (US-MO-01)', async () => {
    assert.equal(await count(helper, 'select * from convoy_invites'), 1);
  });
});

describe('Direkte Schreibzugriffe werden abgewiesen (US-R-01)', () => {
  test('Mitglied kann Kolonne/Route nicht direkt ändern', async () => {
    await rejects(
      asUser(db, member, (tx) => tx.query(`update convoys set name = 'gehackt' where id = $1`, [convoyId])),
      /permission denied/,
    );
    await rejects(
      asUser(db, member, (tx) => tx.query(`update convoy_members set role = 'owner' where user_id = $1`, [member])),
      /permission denied/,
    );
    await rejects(
      asUser(db, member, (tx) => tx.query('delete from waypoints where convoy_id = $1', [convoyId])),
      /permission denied/,
    );
  });

  test('fremde Profile können nicht geändert werden', async () => {
    const changed = await asUser(db, member, async (tx) =>
      (await tx.query(`update profiles set display_name = 'x' where id = $1`, [owner])).affectedRows,
    );
    assert.equal(changed, 0);
  });

  test('interne Hilfsfunktionen sind nicht aufrufbar', async () => {
    await rejects(
      asUser(db, member, (tx) => tx.query('select public._new_invite_code()')),
      /permission denied/,
    );
  });
});

describe('Route ändern (FA-07, FA-10, US-MO-02)', () => {
  const newWaypoints = [{ type: 'destination', label: 'Raststätte X', lat: 50.6, lng: 7.05 }];

  test('Mitglied darf die Route nicht ändern', async () => {
    await rejects(
      rpc(db, member, 'update_route', { p_convoy: convoyId, p_waypoints: newWaypoints, p_route: null }),
      /Berechtigung/,
    );
  });

  test('mit dem Recht "editRoute" ändert man die Route; alle sehen Event mit Namen', async () => {
    await rpc(db, helper, 'update_route', { p_convoy: convoyId, p_waypoints: newWaypoints, p_route: sampleRoute });
    const event = await asUser(db, member, async (tx) =>
      (await tx.query<any>(`select payload from convoy_events where type = 'route_changed'`)).rows[0],
    );
    assert.equal(event.payload.display_name, 'Sarah');
    assert.equal(await count(member, 'select * from waypoints'), 1);
  });
});

describe('Fahrt starten, Positionen teilen, beenden (FA-08, NFA-04, NFA-06)', () => {
  const position = (user: string) =>
    asUser(db, user, (tx) =>
      tx.query(
        `insert into positions (convoy_id, user_id, lat, lng, heading, speed) values ($1, $2, 50.5, 7.0, 90, 20)
         on conflict (convoy_id, user_id) do update set lat = excluded.lat, updated_at = now()`,
        [convoyId, user],
      ),
    );
  const topic = () => `convoy:${convoyId}`;
  const broadcast = (user: string) =>
    asUser(
      db,
      user,
      (tx) =>
        tx.query(`insert into realtime.messages (topic, extension, event, payload) values ($1, 'broadcast', 'pos', '{}')`, [
          topic(),
        ]),
      { realtimeTopic: topic() },
    );

  test('vor dem Start darf niemand Positionen teilen', async () => {
    await rejects(position(member), /row-level security/);
    await rejects(broadcast(member), /row-level security/);
  });

  test('ohne Recht "startEnd" darf niemand starten, der Ersteller schon', async () => {
    await rejects(rpc(db, helper, 'start_convoy', { p_convoy: convoyId }), /Berechtigung/);
    await rejects(rpc(db, member, 'start_convoy', { p_convoy: convoyId }), /Berechtigung/);
    await rpc(db, owner, 'start_convoy', { p_convoy: convoyId });
  });

  test('während der Fahrt teilen Mitglieder ihre eigene Position', async () => {
    await position(member);
    await position(member); // Upsert
    await position(owner);
    await broadcast(member);
    assert.equal(await count(helper, 'select * from positions'), 2);
  });

  test('niemand darf die Position anderer schreiben', async () => {
    await rejects(
      asUser(db, member, (tx) =>
        tx.query('insert into positions (convoy_id, user_id, lat, lng) values ($1, $2, 1, 1)', [convoyId, helper]),
      ),
      /row-level security/,
    );
    const changed = await asUser(db, member, async (tx) =>
      (await tx.query('update positions set lat = 1 where user_id = $1', [owner])).affectedRows,
    );
    assert.equal(changed, 0);
  });

  test('Nicht-Mitglieder sehen Positionen und Broadcasts nicht', async () => {
    await db.query(`insert into realtime.messages (topic, extension, event, payload) values ($1, 'broadcast', 'pos', '{}')`, [
      topic(),
    ]);
    assert.equal(await count(outsider, 'select * from positions'), 0);
    assert.equal(await count(outsider, 'select * from realtime.messages', [], topic()), 0);
    await rejects(broadcast(outsider), /row-level security/);
    assert.ok((await count(member, 'select * from realtime.messages', [], topic())) > 0);
  });

  test('fremde Kanalnamen geben keinen Zugriff', async () => {
    assert.equal(await count(member, 'select * from realtime.messages', [], 'convoy:kein-uuid'), 0);
  });

  test('ohne Recht "startEnd" darf niemand beenden; löschen darf nur der Ersteller', async () => {
    await rejects(rpc(db, helper, 'end_convoy', { p_convoy: convoyId }), /Berechtigung/);
    await rejects(rpc(db, helper, 'delete_convoy', { p_convoy: convoyId }), /Berechtigung/);
  });

  test('laufende Fahrt kann nicht gelöscht werden', async () => {
    await rejects(rpc(db, owner, 'delete_convoy', { p_convoy: convoyId }), /zuerst beendet/);
  });

  test('Beenden löscht Positionen, Mitglieder und Code bleiben (Issue #6)', async () => {
    await rpc(db, owner, 'end_convoy', { p_convoy: convoyId });
    assert.equal(await count(owner, 'select * from positions'), 0);
    assert.equal(await count(owner, 'select * from convoy_invites where convoy_id = $1', [convoyId]), 1);
    assert.equal(await count(owner, 'select * from convoy_members where convoy_id = $1', [convoyId]), 3);
    await rejects(position(member), /row-level security/);
  });

  test('beendete Kolonne kann gelöscht werden', async () => {
    await rpc(db, owner, 'delete_convoy', { p_convoy: convoyId });
    assert.equal(await count(owner, 'select * from convoys where id = $1', [convoyId]), 0);
  });
});

describe('Mitglieder entfernen und verlassen (FA-09, US-MO-03, US-MI-07)', () => {
  let convoy: string;
  let secondMember: string;

  before(async () => {
    secondMember = await createUser(db, 'Tim');
    convoy = await rpc<string>(db, owner, 'create_convoy', { p_name: 'Zweite Fahrt', p_waypoints: sampleWaypoints });
    const code = await asUser(db, owner, async (tx) =>
      (await tx.query<any>('select code from convoy_invites where convoy_id = $1', [convoy])).rows[0].code,
    );
    for (const user of [helper, member, secondMember]) {
      await rpc(db, user, 'join_convoy', { p_code: code });
    }
    await rpc(db, owner, 'set_permission', { p_convoy: convoy, p_user: helper, p_permission: 'removeMembers', p_granted: true });
  });

  const setInvite = (granted: boolean) =>
    rpc(db, owner, 'set_permission', { p_convoy: convoy, p_user: secondMember, p_permission: 'invite', p_granted: granted });

  test('Mitglied ohne Recht darf niemanden entfernen', async () => {
    await rejects(rpc(db, member, 'remove_member', { p_convoy: convoy, p_user: secondMember }), /Berechtigung/);
  });

  test('mit "removeMembers" weder den Ersteller noch Personen mit Berechtigungen entfernen', async () => {
    await rejects(rpc(db, helper, 'remove_member', { p_convoy: convoy, p_user: owner }), /Ersteller/);
    await setInvite(true);
    await rejects(
      rpc(db, helper, 'remove_member', { p_convoy: convoy, p_user: secondMember }),
      /nur der Ersteller/,
    );
    await setInvite(false);
  });

  test('mit "removeMembers" ein Mitglied ohne Rechte entfernen; es sieht die Kolonne danach nicht mehr', async () => {
    await rpc(db, helper, 'remove_member', { p_convoy: convoy, p_user: secondMember });
    assert.equal(await count(secondMember, 'select * from convoys where id = $1', [convoy]), 0);
  });

  test('Ersteller kann die Kolonne nicht verlassen, Mitglieder schon', async () => {
    await rejects(rpc(db, owner, 'leave_convoy', { p_convoy: convoy }), /nicht verlassen/);
    await rpc(db, member, 'leave_convoy', { p_convoy: convoy });
    assert.equal(await count(member, 'select * from convoy_members where convoy_id = $1', [convoy]), 0);
  });
});

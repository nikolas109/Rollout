// Issue #6: Kolonne als dauerhafte Gruppe, darin beliebig viele Fahrten nacheinander.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { applyMigration, asUser, createDatabase, createUser, rpc, sampleRoute, sampleWaypoints } from './harness.ts';

let db: PGlite;
let owner: string;
let planner: string;
let member: string;
let latecomer: string;
let outsider: string;
let convoyId: string;
let code: string;

const rejects = (promise: Promise<unknown>, pattern: RegExp) => assert.rejects(promise, pattern);
const secondTrip = [
  { type: 'meetup', label: 'Bonn Hbf', lat: 50.732, lng: 7.097 },
  { type: 'destination', label: 'Drachenfels', lat: 50.666, lng: 7.21 },
];

async function rows<T>(userId: string, sql: string, params: unknown[] = []): Promise<T[]> {
  return asUser(db, userId, async (tx) => (await tx.query<T>(sql, params)).rows);
}
const status = async () => (await rows<{ status: string }>(owner, 'select status from convoys where id = $1', [convoyId]))[0].status;
const position = (userId: string) =>
  asUser(db, userId, (tx) =>
    tx.query('insert into positions (convoy_id, user_id, lat, lng) values ($1, $2, 50.7, 7.1)', [convoyId, userId]),
  );

before(async () => {
  db = await createDatabase();
  owner = await createUser(db, 'Jonas');
  planner = await createUser(db, 'Sarah');
  member = await createUser(db, 'Lea');
  latecomer = await createUser(db, 'Tim');
  outsider = await createUser(db, 'Fremd');

  convoyId = await rpc<string>(db, owner, 'create_convoy', { p_name: 'Stammtisch', p_waypoints: sampleWaypoints, p_route: sampleRoute });
  code = (await rows<{ code: string }>(owner, 'select code from convoy_invites where convoy_id = $1', [convoyId]))[0].code;
  await rpc(db, planner, 'join_convoy', { p_code: code });
  await rpc(db, member, 'join_convoy', { p_code: code });
  await rpc(db, owner, 'set_permission', { p_convoy: convoyId, p_user: planner, p_permission: 'planTrip', p_granted: true });
});

after(async () => {
  await db?.close();
});

describe('Mehrere Fahrten pro Kolonne (Issue #6)', () => {
  test('neue Fahrt planen geht nicht, solange eine geplant ist oder läuft', async () => {
    await rejects(rpc(db, owner, 'plan_trip', { p_convoy: convoyId, p_waypoints: secondTrip }), /bereits eine Fahrt geplant/);
    await rpc(db, owner, 'start_convoy', { p_convoy: convoyId });
    await rejects(rpc(db, owner, 'plan_trip', { p_convoy: convoyId, p_waypoints: secondTrip }), /läuft bereits/);
  });

  test('erste Fahrt beenden: Positionen weg, Mitglieder, Rollen, Rechte und Code bleiben, Fahrt im Verlauf', async () => {
    await position(member);
    await rpc(db, owner, 'end_convoy', { p_convoy: convoyId });

    assert.equal((await rows(owner, 'select * from positions where convoy_id = $1', [convoyId])).length, 0);
    const roles = await rows<{ role: string }>(owner, 'select role from convoy_members where convoy_id = $1 order by role', [convoyId]);
    assert.deepEqual(roles.map((r) => r.role), ['member', 'member', 'owner']);
    const permissions = await rows<{ user_id: string; permission: string }>(
      owner,
      'select user_id, permission from convoy_permissions where convoy_id = $1',
      [convoyId],
    );
    assert.deepEqual(permissions, [{ user_id: planner, permission: 'planTrip' }]);
    assert.equal((await rows<{ code: string }>(owner, 'select code from convoy_invites where convoy_id = $1', [convoyId]))[0].code, code);

    const trips = await rows<{ destination_label: string; participants: number; distance_m: number }>(
      member,
      'select destination_label, participants, distance_m from trips where convoy_id = $1',
      [convoyId],
    );
    assert.deepEqual(trips, [{ destination_label: 'Nürburgring', participants: 3, distance_m: 52000 }]);
  });

  test('Verlauf sehen nur Mitglieder', async () => {
    assert.equal((await rows(outsider, 'select * from trips')).length, 0);
  });

  test('Beitritt per Code funktioniert auch zwischen zwei Fahrten', async () => {
    assert.equal(await rpc(db, latecomer, 'join_convoy', { p_code: code }), convoyId);
  });

  test('Mitglied ohne Recht darf keine neue Fahrt planen, Nicht-Mitglied erst recht nicht', async () => {
    await rejects(rpc(db, member, 'plan_trip', { p_convoy: convoyId, p_waypoints: secondTrip }), /Berechtigung/);
    await rejects(rpc(db, outsider, 'plan_trip', { p_convoy: convoyId, p_waypoints: secondTrip }), /kein Mitglied/);
  });

  test('neue Fahrt braucht ein Ziel', async () => {
    await rejects(rpc(db, planner, 'plan_trip', { p_convoy: convoyId, p_waypoints: [secondTrip[0]] }), /genau ein Ziel/);
    assert.equal(await status(), 'ended');
  });

  test('mit dem Recht "planTrip" plant man die zweite Fahrt mit neuem Treffpunkt und Ziel', async () => {
    // Ohne Sortierung nach created_at (in PGlite nicht eindeutig): Status-Events vorher/nachher vergleichen.
    const statusEvents = () =>
      rows<{ id: string; payload: { status: string; display_name: string } }>(
        member,
        `select id, payload from convoy_events where convoy_id = $1 and type = 'status'`,
        [convoyId],
      );
    const known = new Set((await statusEvents()).map((e) => e.id));
    await rpc(db, planner, 'plan_trip', { p_convoy: convoyId, p_waypoints: secondTrip });
    const convoy = (
      await rows<{ status: string; started_at: string | null; ended_at: string | null; route_geometry: unknown }>(
        member,
        'select status, started_at, ended_at, route_geometry from convoys where id = $1',
        [convoyId],
      )
    )[0];
    assert.deepEqual(convoy, { status: 'planned', started_at: null, ended_at: null, route_geometry: null });
    const labels = await rows<{ label: string }>(member, 'select label from waypoints where convoy_id = $1 order by sequence', [convoyId]);
    assert.deepEqual(labels.map((w) => w.label), ['Bonn Hbf', 'Drachenfels']);

    const added = (await statusEvents()).filter((e) => !known.has(e.id));
    assert.equal(added.length, 1);
    assert.deepEqual(added[0].payload, { status: 'planned', display_name: 'Sarah' });
  });

  test('zweite Fahrt starten und beenden; alle vier fahren mit, zwei Fahrten im Verlauf', async () => {
    await rpc(db, owner, 'start_convoy', { p_convoy: convoyId });
    await position(latecomer);
    await rpc(db, owner, 'end_convoy', { p_convoy: convoyId });

    assert.equal((await rows(owner, 'select * from positions where convoy_id = $1', [convoyId])).length, 0);
    // ended_at kann in PGlite für beide Fahrten gleich sein (Millisekunden): Inhalt reihenfolgeunabhängig
    // vergleichen, Chronologie nur als "nicht später" prüfen.
    const trips = await rows<{ destination_label: string; participants: number; ended_at: Date }>(
      owner,
      'select destination_label, participants, ended_at from trips where convoy_id = $1',
      [convoyId],
    );
    const byLabel = new Map(trips.map((t) => [t.destination_label, t]));
    assert.equal(trips.length, 2);
    assert.deepEqual(
      ['Nürburgring', 'Drachenfels'].map((label) => ({ destination_label: label, participants: byLabel.get(label)?.participants })),
      [
        { destination_label: 'Nürburgring', participants: 3 },
        { destination_label: 'Drachenfels', participants: 4 },
      ],
    );
    assert.ok(byLabel.get('Nürburgring')!.ended_at.getTime() <= byLabel.get('Drachenfels')!.ended_at.getTime());
  });

  test('Verlauf ist nur lesbar, nicht direkt schreibbar', async () => {
    await rejects(
      asUser(db, owner, (tx) => tx.query('insert into trips (convoy_id) values ($1)', [convoyId])),
      /permission denied/,
    );
  });

  test('Löschen der Kolonne entfernt auch den Verlauf', async () => {
    await rpc(db, owner, 'delete_convoy', { p_convoy: convoyId });
    assert.equal((await db.query('select * from trips where convoy_id = $1', [convoyId])).rows.length, 0);
  });
});

describe('Datenübernahme der Migration (Issue #6)', () => {
  test('bisher beendete Kolonnen landen im Verlauf und bekommen wieder einen Code', async () => {
    const old = await createDatabase({ before: '20261207' });
    try {
      const jonas = await createUser(old, 'Jonas');
      const id = await rpc<string>(old, jonas, 'create_convoy', { p_name: 'Alt', p_waypoints: sampleWaypoints, p_route: sampleRoute });
      await rpc(old, jonas, 'start_convoy', { p_convoy: id });
      await rpc(old, jonas, 'end_convoy', { p_convoy: id });
      assert.equal((await old.query('select * from convoy_invites where convoy_id = $1', [id])).rows.length, 0);

      await applyMigration(old, '20261207');

      const trips = await old.query<{ destination_label: string; participants: number }>(
        'select destination_label, participants from trips where convoy_id = $1',
        [id],
      );
      assert.deepEqual(trips.rows, [{ destination_label: 'Nürburgring', participants: 1 }]);
      assert.equal((await old.query('select * from convoy_invites where convoy_id = $1', [id])).rows.length, 1);
    } finally {
      await old.close();
    }
  });
});

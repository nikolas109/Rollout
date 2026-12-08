// Schnellstatus (FA-14), Freigabe pausieren (FA-16), Führungs-/Schlussfahrzeug (FA-15), Ersteller übertragen (US-E-06)
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, createDatabase, createUser, rpc, sampleWaypoints } from './harness.ts';

let db: PGlite;
let owner: string;
let tagger: string;
let member: string;
let other: string;
let convoyId: string;

const memberRow = (viewer: string, user: string) =>
  asUser(db, viewer, async (tx) =>
    (await tx.query<any>('select * from convoy_members where convoy_id = $1 and user_id = $2', [convoyId, user])).rows[0],
  );

before(async () => {
  db = await createDatabase();
  owner = await createUser(db, 'Jonas');
  tagger = await createUser(db, 'Sarah');
  member = await createUser(db, 'Lea');
  other = await createUser(db, 'Tim');
  convoyId = await rpc<string>(db, owner, 'create_convoy', { p_name: 'Feinschliff', p_waypoints: sampleWaypoints });
  const code = await asUser(db, owner, async (tx) =>
    (await tx.query<any>('select code from convoy_invites where convoy_id = $1', [convoyId])).rows[0].code,
  );
  for (const user of [tagger, member, other]) await rpc(db, user, 'join_convoy', { p_code: code });
  await rpc(db, owner, 'set_permission', { p_convoy: convoyId, p_user: tagger, p_permission: 'tagVehicles', p_granted: true });
});

after(async () => {
  await db?.close();
});

describe('Schnellstatus (FA-14)', () => {
  test('nur während der Fahrt', async () => {
    await assert.rejects(rpc(db, member, 'set_quick_status', { p_convoy: convoyId, p_status: 'fuel' }), /während der Fahrt/);
    await rpc(db, owner, 'start_convoy', { p_convoy: convoyId });
  });

  test('Mitglied sendet Status; alle sehen ihn samt Event', async () => {
    await rpc(db, member, 'set_quick_status', { p_convoy: convoyId, p_status: 'breakdown' });
    const row = await memberRow(other, member);
    assert.equal(row.quick_status, 'breakdown');
    assert.ok(row.quick_status_at);
    const events = await asUser(db, other, async (tx) =>
      (await tx.query<any>(`select payload from convoy_events where type = 'quick_status'`)).rows,
    );
    assert.equal(events[0].payload.display_name, 'Lea');
  });

  test('ungültiger Status wird abgelehnt, null hebt ihn auf', async () => {
    await assert.rejects(rpc(db, member, 'set_quick_status', { p_convoy: convoyId, p_status: 'party' }), /Unbekannter Status/);
    await rpc(db, member, 'set_quick_status', { p_convoy: convoyId, p_status: null });
    assert.equal((await memberRow(other, member)).quick_status, null);
  });

  test('Nicht-Mitglieder können keinen Status setzen', async () => {
    const outsider = await createUser(db, 'Fremd');
    await assert.rejects(rpc(db, outsider, 'set_quick_status', { p_convoy: convoyId, p_status: 'fuel' }), /kein Mitglied/);
  });
});

describe('Freigabe pausieren (FA-16)', () => {
  const writePosition = (user: string) =>
    asUser(db, user, (tx) =>
      tx.query(
        `insert into positions (convoy_id, user_id, lat, lng) values ($1, $2, 50.5, 7.0)
         on conflict (convoy_id, user_id) do update set lat = excluded.lat`,
        [convoyId, user],
      ),
    );

  test('Pausieren löscht die gespeicherte Position und blockiert neue', async () => {
    await writePosition(member);
    await rpc(db, member, 'set_sharing_paused', { p_convoy: convoyId, p_paused: true });
    const positions = await asUser(db, owner, async (tx) =>
      (await tx.query('select * from positions where user_id = $1', [member])).rows,
    );
    assert.equal(positions.length, 0);
    await assert.rejects(writePosition(member), /row-level security/);
  });

  test('Fortsetzen erlaubt wieder das Teilen', async () => {
    await rpc(db, member, 'set_sharing_paused', { p_convoy: convoyId, p_paused: false });
    await writePosition(member);
  });

  test('man kann nur die eigene Freigabe pausieren', async () => {
    await rpc(db, owner, 'set_sharing_paused', { p_convoy: convoyId, p_paused: true });
    assert.equal((await memberRow(owner, member)).sharing_paused, false);
    await rpc(db, owner, 'set_sharing_paused', { p_convoy: convoyId, p_paused: false });
  });
});

describe('Führungs-/Schlussfahrzeug (FA-15)', () => {
  test('Mitglieder ohne Recht "tagVehicles" dürfen keine Markierung setzen', async () => {
    await assert.rejects(
      rpc(db, member, 'set_vehicle_tag', { p_convoy: convoyId, p_user: member, p_tag: 'lead' }),
      /Berechtigung/,
    );
  });

  test('pro Kolonne genau ein Führungsfahrzeug – neue Markierung verschiebt die alte', async () => {
    await rpc(db, tagger, 'set_vehicle_tag', { p_convoy: convoyId, p_user: member, p_tag: 'lead' });
    await rpc(db, owner, 'set_vehicle_tag', { p_convoy: convoyId, p_user: other, p_tag: 'lead' });
    await rpc(db, owner, 'set_vehicle_tag', { p_convoy: convoyId, p_user: member, p_tag: 'sweep' });
    assert.equal((await memberRow(owner, other)).vehicle_tag, 'lead');
    assert.equal((await memberRow(owner, member)).vehicle_tag, 'sweep');
    await rpc(db, owner, 'set_vehicle_tag', { p_convoy: convoyId, p_user: member, p_tag: null });
    assert.equal((await memberRow(owner, member)).vehicle_tag, null);
  });
});

describe('Ersteller-Rolle übertragen (US-E-06)', () => {
  test('nur der Ersteller darf übertragen', async () => {
    await assert.rejects(
      rpc(db, tagger, 'transfer_ownership', { p_convoy: convoyId, p_user: tagger }),
      /Berechtigung/,
    );
  });

  test('neue Person wird Ersteller, bisherige Mitglied mit allen Rechten – genau ein Ersteller', async () => {
    await rpc(db, owner, 'transfer_ownership', { p_convoy: convoyId, p_user: member });
    assert.equal((await memberRow(owner, member)).role, 'owner');
    assert.equal((await memberRow(owner, owner)).role, 'member');
    const owners = await asUser(db, owner, async (tx) =>
      (await tx.query(`select * from convoy_members where convoy_id = $1 and role = 'owner'`, [convoyId])).rows,
    );
    assert.equal(owners.length, 1);
  });

  test('die bisherige Person darf nicht mehr übertragen; ohne "startEnd" darf niemand beenden; die neue Erstellerin beendet', async () => {
    await assert.rejects(rpc(db, owner, 'transfer_ownership', { p_convoy: convoyId, p_user: owner }), /Berechtigung/);
    await assert.rejects(rpc(db, tagger, 'end_convoy', { p_convoy: convoyId }), /Berechtigung/);
    await rpc(db, member, 'set_quick_status', { p_convoy: convoyId, p_status: 'fuel' });
    await rpc(db, member, 'end_convoy', { p_convoy: convoyId });
    assert.equal((await memberRow(member, member)).quick_status, null);
  });

  test('an Nicht-Mitglieder kann nicht übertragen werden', async () => {
    const outsider = await createUser(db, 'Fremd2');
    await assert.rejects(
      rpc(db, member, 'transfer_ownership', { p_convoy: convoyId, p_user: outsider }),
      /nur an eine Person in der Kolonne/,
    );
  });
});

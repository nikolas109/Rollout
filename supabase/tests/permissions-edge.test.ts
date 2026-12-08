// Ergänzende Randfälle zu den granularen Berechtigungen (QA): Funktionsattribute, Realtime-Publication,
// anon-Zugriff, Rechte je Kolonne, Rückübertragung und Selbst-Entfernen.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, createDatabase, createUser, rpc, sampleRoute, sampleWaypoints } from './harness.ts';

const PERMISSIONS = ['invite', 'editRoute', 'planTrip', 'removeMembers', 'tagVehicles', 'startEnd'];

let db: PGlite;
let owner: string;

const rejectsCode = (promise: Promise<unknown>, code: string) =>
  assert.rejects(promise, (e: { code?: string; message?: string }) => {
    assert.equal(e.code, code, `erwartet ${code}, erhalten ${e.code}: ${e.message}`);
    return true;
  });

const inviteCode = async (convoy: string) =>
  (await db.query<{ code: string }>('select code from convoy_invites where convoy_id = $1', [convoy])).rows[0].code;

async function newConvoy(creator: string, name: string, joiners: string[]): Promise<string> {
  const id = await rpc<string>(db, creator, 'create_convoy', { p_name: name, p_waypoints: sampleWaypoints, p_route: sampleRoute });
  const code = await inviteCode(id);
  for (const user of joiners) await rpc(db, user, 'join_convoy', { p_code: code });
  return id;
}

const grant = (convoy: string, user: string, permission: string, granted = true, actor = owner) =>
  rpc(db, actor, 'set_permission', { p_convoy: convoy, p_user: user, p_permission: permission, p_granted: granted });

const permissionsOf = async (convoy: string, user: string) =>
  (
    await db.query<{ permission: string }>(
      'select permission from convoy_permissions where convoy_id = $1 and user_id = $2 order by permission',
      [convoy, user],
    )
  ).rows.map((r) => r.permission);

const hasPermission = async (user: string, convoy: string, permission: string) =>
  (await asUser(db, user, (tx) => tx.query<{ ok: boolean }>('select public.has_permission($1, $2) as ok', [convoy, permission]))).rows[0]
    .ok;

before(async () => {
  db = await createDatabase();
  owner = await createUser(db, 'Jonas');
});

after(async () => {
  await db?.close();
});

describe('Schema und Funktionsattribute', () => {
  test('has_permission und _require_permission: security definer, search_path leer; has_permission stable', async () => {
    const rows = (
      await db.query<{ proname: string; prosecdef: boolean; provolatile: string; proconfig: string[] | null }>(
        `select proname, prosecdef, provolatile, proconfig from pg_proc
         where proname in ('has_permission', '_require_permission', 'set_permission') and pronamespace = 'public'::regnamespace`,
      )
    ).rows;
    assert.equal(rows.length, 3);
    for (const row of rows) {
      assert.equal(row.prosecdef, true, `${row.proname} ist nicht security definer`);
      assert.ok(row.proconfig?.some((c) => c.startsWith('search_path=')), `${row.proname} ohne search_path`);
    }
    assert.equal(rows.find((r) => r.proname === 'has_permission')!.provolatile, 's');
  });

  test('convoy_permissions ist nicht in der Realtime-Publication', async () => {
    const rows = (
      await db.query<{ tablename: string }>(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)
    ).rows.map((r) => r.tablename);
    assert.ok(rows.includes('convoy_events'), 'convoy_events sollte weiterhin veröffentlicht sein');
    assert.ok(!rows.includes('convoy_permissions'));
  });

  test('anon liest convoy_permissions nicht', async () => {
    await rejectsCode(asUser(db, null, (tx) => tx.query('select * from convoy_permissions')), '42501');
  });

  test('alte Invite-Policy ist entfernt, nur die neue existiert', async () => {
    const policies = (
      await db.query<{ policyname: string }>(`select policyname from pg_policies where tablename = 'convoy_invites' and cmd = 'SELECT'`)
    ).rows.map((r) => r.policyname);
    assert.deepEqual(policies, ['Einladungscode: Ersteller und Personen mit Einladerecht']);
  });
});

describe('Rechte gelten nur in der eigenen Kolonne', () => {
  test('Owner von A ist in B nur Mitglied; Recht aus A wirkt nicht in B', async () => {
    const anna = await createUser(db, 'Anna');
    const a = await newConvoy(owner, 'A', [anna]);
    const b = await newConvoy(anna, 'B', [owner]);
    await grant(a, anna, 'startEnd');

    assert.equal(await hasPermission(owner, a, 'startEnd'), true);
    assert.equal(await hasPermission(owner, b, 'startEnd'), false);
    assert.equal(await hasPermission(anna, a, 'startEnd'), true);
    assert.equal(await hasPermission(anna, a, 'invite'), false);

    // Recht in A erlaubt nichts in B, wo der Owner von A nur Mitglied ist
    await rejectsCode(rpc(db, owner, 'start_convoy', { p_convoy: b }), '42501');
    // Owner von A darf in B keine Rechte vergeben
    await rejectsCode(grant(b, anna, 'invite', true, owner), '42501');
    // Nicht-Mitglied: has_permission false, keine Ausnahme
    const outsider = await createUser(db, 'Fremd');
    assert.equal(await hasPermission(outsider, a, 'invite'), false);
  });

  test('Einträge einer Kolonne sind für Mitglieder anderer Kolonnen unsichtbar', async () => {
    const carl = await createUser(db, 'Carl');
    const dina = await createUser(db, 'Dina');
    const c = await newConvoy(owner, 'C', [carl]);
    await newConvoy(owner, 'D', [dina]);
    await grant(c, carl, 'invite');
    const visible = await asUser(db, dina, (tx) => tx.query('select * from convoy_permissions where convoy_id = $1', [c]));
    assert.equal(visible.rows.length, 0);
  });
});

describe('Randfälle der RPCs', () => {
  test('mit removeMembers kann man sich nicht selbst entfernen (eigene Rechte), verlassen geht', async () => {
    const emil = await createUser(db, 'Emil');
    const convoy = await newConvoy(owner, 'Selbst', [emil]);
    await grant(convoy, emil, 'removeMembers');
    await rejectsCode(rpc(db, emil, 'remove_member', { p_convoy: convoy, p_user: emil }), '42501');
    await rpc(db, emil, 'leave_convoy', { p_convoy: convoy });
    assert.deepEqual(await permissionsOf(convoy, emil), []);
  });

  test('remove_member erzeugt weiterhin das Event member_removed', async () => {
    const fritz = await createUser(db, 'Fritz');
    const gabi = await createUser(db, 'Gabi');
    const convoy = await newConvoy(owner, 'Event', [fritz, gabi]);
    await grant(convoy, fritz, 'removeMembers');
    await rpc(db, fritz, 'remove_member', { p_convoy: convoy, p_user: gabi });
    const events = (
      await db.query<{ created_by: string; payload: { user_id: string } }>(
        `select created_by, payload from convoy_events where convoy_id = $1 and type = 'member_removed'`,
        [convoy],
      )
    ).rows;
    assert.equal(events.length, 1);
    assert.equal(events[0].created_by, fritz);
    assert.equal(events[0].payload.user_id, gabi);
  });

  test('Rückübertragung: wieder genau ein Owner, die Gegenseite hat 6 Rechte, der Owner keine', async () => {
    const hans = await createUser(db, 'Hans');
    const convoy = await newConvoy(owner, 'Hin und zurück', [hans]);
    await rpc(db, owner, 'transfer_ownership', { p_convoy: convoy, p_user: hans });
    assert.equal((await permissionsOf(convoy, owner)).length, 6);
    await rpc(db, hans, 'transfer_ownership', { p_convoy: convoy, p_user: owner });

    const roles = (
      await db.query<{ user_id: string; role: string }>('select user_id, role from convoy_members where convoy_id = $1', [convoy])
    ).rows;
    assert.equal(roles.filter((r) => r.role === 'owner').length, 1);
    assert.equal(roles.find((r) => r.role === 'owner')!.user_id, owner);
    assert.deepEqual(await permissionsOf(convoy, owner), []);
    assert.deepEqual(await permissionsOf(convoy, hans), [...PERMISSIONS].sort());
  });

  test('set_permission erzeugt keine role_changed-Events', async () => {
    const ida = await createUser(db, 'Ida');
    const convoy = await newConvoy(owner, 'Keine Rollen', [ida]);
    for (const p of PERMISSIONS) await grant(convoy, ida, p);
    await rpc(db, owner, 'transfer_ownership', { p_convoy: convoy, p_user: ida });
    const roleEvents = await db.query(`select 1 from convoy_events where convoy_id = $1 and type = 'role_changed'`, [convoy]);
    assert.equal(roleEvents.rows.length, 0);
  });

  test('Ziel null in set_permission: P0002 statt Absturz', async () => {
    const convoy = await newConvoy(owner, 'Null', []);
    await rejectsCode(grant(convoy, null as unknown as string, 'invite'), 'P0002');
  });
});

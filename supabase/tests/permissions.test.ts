// Granulare Berechtigungen (Migration 20261208120000_berechtigungen): Tabelle convoy_permissions, set_permission,
// Prüfung je Einzelrecht in den RPCs, Entfernen, Übergabe und Übernahme der bisherigen Moderatoren.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { applyMigration, asUser, createDatabase, createUser, rpc, sampleRoute, sampleWaypoints } from './harness.ts';

const PERMISSIONS = ['invite', 'editRoute', 'planTrip', 'removeMembers', 'tagVehicles', 'startEnd'] as const;
type Permission = (typeof PERMISSIONS)[number];

let db: PGlite;
let owner: string;

/** Erwartet einen Postgres-Fehler mit genau diesem SQLSTATE */
const rejectsCode = (promise: Promise<unknown>, code: string) =>
  assert.rejects(promise, (e: { code?: string; message?: string }) => {
    assert.equal(e.code, code, `erwartet ${code}, erhalten ${e.code}: ${e.message}`);
    return true;
  });

async function rows<T>(userId: string, sql: string, params: unknown[] = []): Promise<T[]> {
  return asUser(db, userId, async (tx) => (await tx.query<T>(sql, params)).rows);
}

const inviteCode = async (convoy: string) =>
  (await db.query<{ code: string }>('select code from convoy_invites where convoy_id = $1', [convoy])).rows[0].code;

/** Neue Kolonne des Owners mit frisch beigetretenen Personen */
async function newConvoy(name: string, joiners: string[]): Promise<string> {
  const id = await rpc<string>(db, owner, 'create_convoy', { p_name: name, p_waypoints: sampleWaypoints, p_route: sampleRoute });
  const code = await inviteCode(id);
  for (const user of joiners) await rpc(db, user, 'join_convoy', { p_code: code });
  return id;
}

const setPermission = (convoy: string, user: string, permission: string, granted: boolean, actor = owner) =>
  rpc(db, actor, 'set_permission', { p_convoy: convoy, p_user: user, p_permission: permission, p_granted: granted });

/** Setzt die Rechte einer Person exakt auf die übergebene Liste */
async function setExactly(convoy: string, user: string, permissions: readonly Permission[]) {
  for (const p of PERMISSIONS) await setPermission(convoy, user, p, permissions.includes(p));
}

const permissionsOf = async (convoy: string, user: string) =>
  (
    await db.query<{ permission: string }>(
      'select permission from convoy_permissions where convoy_id = $1 and user_id = $2 order by permission',
      [convoy, user],
    )
  ).rows.map((r) => r.permission);

const statusOf = async (convoy: string) =>
  (await db.query<{ status: string }>('select status from convoys where id = $1', [convoy])).rows[0].status;

/** Bringt die Fahrt (als Owner) in den gewünschten Status */
async function ensureStatus(convoy: string, wanted: 'planned' | 'active' | 'ended') {
  for (let i = 0; i < 3 && (await statusOf(convoy)) !== wanted; i++) {
    const current = await statusOf(convoy);
    if (current === 'planned') await rpc(db, owner, 'start_convoy', { p_convoy: convoy });
    else if (current === 'active') await rpc(db, owner, 'end_convoy', { p_convoy: convoy });
    else await rpc(db, owner, 'plan_trip', { p_convoy: convoy, p_waypoints: sampleWaypoints });
  }
  assert.equal(await statusOf(convoy), wanted);
}

before(async () => {
  db = await createDatabase();
  owner = await createUser(db, 'Jonas');
});

after(async () => {
  await db?.close();
});

describe('Tabelle convoy_permissions', () => {
  let convoy: string;
  let anna: string;
  let outsider: string;

  before(async () => {
    anna = await createUser(db, 'Anna');
    outsider = await createUser(db, 'Fremd');
    convoy = await newConvoy('Tabelle', [anna]);
    await setPermission(convoy, anna, 'invite', true);
  });

  test('unbekannte Schlüssel werden abgelehnt', async () => {
    await rejectsCode(
      db.query(`insert into convoy_permissions (convoy_id, user_id, permission) values ($1, $2, 'deleteConvoy')`, [convoy, anna]),
      '23514',
    );
  });

  test('Einträge gibt es nur für Mitglieder der Kolonne', async () => {
    await rejectsCode(
      db.query(`insert into convoy_permissions (convoy_id, user_id, permission) values ($1, $2, 'invite')`, [convoy, outsider]),
      '23503',
    );
  });

  test('direktes INSERT, UPDATE und DELETE als authenticated scheitert, auch für den Owner', async () => {
    for (const user of [owner, anna]) {
      await rejectsCode(
        asUser(db, user, (tx) =>
          tx.query(`insert into convoy_permissions (convoy_id, user_id, permission) values ($1, $2, 'startEnd')`, [convoy, anna]),
        ),
        '42501',
      );
      await rejectsCode(
        asUser(db, user, (tx) => tx.query(`update convoy_permissions set permission = 'startEnd' where convoy_id = $1`, [convoy])),
        '42501',
      );
      await rejectsCode(asUser(db, user, (tx) => tx.query('delete from convoy_permissions where convoy_id = $1', [convoy])), '42501');
    }
    assert.deepEqual(await permissionsOf(convoy, anna), ['invite']);
  });

  test('Mitglieder lesen die Einträge ihrer Kolonne, Nicht-Mitglieder sehen 0 Zeilen', async () => {
    assert.equal((await rows(anna, 'select * from convoy_permissions where convoy_id = $1', [convoy])).length, 1);
    assert.equal((await rows(owner, 'select * from convoy_permissions where convoy_id = $1', [convoy])).length, 1);
    assert.equal((await rows(outsider, 'select * from convoy_permissions')).length, 0);
  });

  test('has_permission ist für anon nicht aufrufbar, _require_permission für niemanden', async () => {
    await rejectsCode(asUser(db, null, (tx) => tx.query(`select public.has_permission($1, 'invite')`, [convoy])), '42501');
    await rejectsCode(asUser(db, anna, (tx) => tx.query(`select public._require_permission($1, 'invite')`, [convoy])), '42501');
    const result = await rows<{ ok: boolean }>(anna, `select public.has_permission($1, 'invite') as ok`, [convoy]);
    assert.equal(result[0].ok, true);
  });
});

describe('set_permission', () => {
  let convoy: string;
  let anna: string;
  let ben: string;
  let outsider: string;

  // Ohne Sortierung: created_at ist in PGlite nicht eindeutig (gleiche Millisekunde, zufällige id).
  const events = async () =>
    (
      await db.query<{ id: string; created_by: string; payload: Record<string, unknown> }>(
        `select id, created_by, payload from convoy_events where convoy_id = $1 and type = 'permission_changed'`,
        [convoy],
      )
    ).rows;

  /** Führt change aus und liefert genau das eine dabei neu entstandene Event (sonst schlägt der Test fehl). */
  const singleNewEvent = async (change: () => Promise<unknown>) => {
    const known = new Set((await events()).map((e) => e.id));
    await change();
    const added = (await events()).filter((e) => !known.has(e.id));
    assert.equal(added.length, 1);
    return added[0];
  };

  before(async () => {
    anna = await createUser(db, 'Anna');
    ben = await createUser(db, 'Ben');
    outsider = await createUser(db, 'Fremd');
    convoy = await newConvoy('Rechte', [anna, ben]);
  });

  test('Owner erteilt und entzieht alle 6 Rechte; jede Änderung erzeugt genau ein Event mit vollständiger Payload', async () => {
    for (const [i, permission] of PERMISSIONS.entries()) {
      const event = await singleNewEvent(() => setPermission(convoy, anna, permission, true));
      assert.deepEqual(event.payload, {
        user_id: anna,
        permission,
        granted: true,
        display_name: 'Anna',
        remaining: i + 1,
      });
      assert.equal(event.created_by, owner);
    }
    assert.equal((await permissionsOf(convoy, anna)).length, 6);

    for (const [i, permission] of PERMISSIONS.entries()) {
      const event = await singleNewEvent(() => setPermission(convoy, anna, permission, false));
      assert.deepEqual(event.payload, {
        user_id: anna,
        permission,
        granted: false,
        display_name: 'Anna',
        remaining: 5 - i,
      });
      assert.equal(event.created_by, owner);
    }
    assert.equal((await events()).length, 12);
    assert.deepEqual(await permissionsOf(convoy, anna), []);
  });

  test('doppeltes Erteilen und Entziehen ist kein Fehler und erzeugt kein weiteres Event', async () => {
    const before = (await events()).length;
    await setPermission(convoy, anna, 'invite', true);
    await setPermission(convoy, anna, 'invite', true);
    assert.equal((await events()).length, before + 1);
    await setPermission(convoy, anna, 'invite', false);
    await setPermission(convoy, anna, 'invite', false);
    assert.equal((await events()).length, before + 2);
  });

  test('Nicht-Owner erhalten 42501, auch mit allen Rechten', async () => {
    await rejectsCode(setPermission(convoy, ben, 'invite', true, ben), '42501');
    await setExactly(convoy, anna, PERMISSIONS);
    await rejectsCode(setPermission(convoy, ben, 'invite', true, anna), '42501');
    await rejectsCode(setPermission(convoy, anna, 'invite', false, anna), '42501');
    await setExactly(convoy, anna, []);
  });

  test('Ziel Owner bzw. Aufrufer selbst ergibt 42501', async () => {
    await rejectsCode(setPermission(convoy, owner, 'invite', true), '42501');
  });

  test('Ziel nicht in der Kolonne ergibt P0002', async () => {
    await rejectsCode(setPermission(convoy, outsider, 'invite', true), 'P0002');
  });

  test('unbekannter Schlüssel ergibt 22023', async () => {
    await rejectsCode(setPermission(convoy, anna, 'deleteConvoy', true), '22023');
    await rejectsCode(setPermission(convoy, anna, 'transferOwnership', true), '22023');
  });

  test('Nicht-Mitglieder und Anonyme erhalten keinen Zugriff', async () => {
    await rejectsCode(setPermission(convoy, anna, 'invite', true, outsider), '42501');
    await rejectsCode(
      asUser(db, null, (tx) =>
        tx.query(`select public.set_permission($1, $2, 'invite', true)`, [convoy, anna]),
      ),
      '42501',
    );
  });
});

describe('Jedes Recht schaltet genau seine RPC frei', () => {
  let convoy: string;
  let anna: string;
  let ben: string;
  const secondTrip = [{ type: 'destination', label: 'Drachenfels', lat: 50.666, lng: 7.21 }];

  before(async () => {
    anna = await createUser(db, 'Anna');
    ben = await createUser(db, 'Ben');
    convoy = await newConvoy('Matrix', [anna, ben]);
  });

  /**
   * Prüft: ohne Recht (Ben) → 42501; mit allen anderen Rechten (Anna) → 42501;
   * mit genau diesem Recht (Anna) → Erfolg; Owner ohne Einträge → Erfolg.
   */
  async function checkRight(permission: Permission, prepare: () => Promise<void>, op: (user: string) => Promise<unknown>) {
    await prepare();
    await rejectsCode(op(ben), '42501');
    await setExactly(convoy, anna, PERMISSIONS.filter((p) => p !== permission));
    await prepare();
    await rejectsCode(op(anna), '42501');
    await setExactly(convoy, anna, [permission]);
    await prepare();
    await op(anna);
    await setExactly(convoy, anna, []);
    assert.deepEqual(await permissionsOf(convoy, owner), []);
    await prepare();
    await op(owner);
  }

  test('editRoute → update_route', async () => {
    await checkRight(
      'editRoute',
      () => ensureStatus(convoy, 'planned'),
      (user) => rpc(db, user, 'update_route', { p_convoy: convoy, p_waypoints: sampleWaypoints, p_route: null }),
    );
  });

  test('planTrip → plan_trip', async () => {
    await checkRight(
      'planTrip',
      () => ensureStatus(convoy, 'ended'),
      (user) => rpc(db, user, 'plan_trip', { p_convoy: convoy, p_waypoints: secondTrip }),
    );
  });

  test('tagVehicles → set_vehicle_tag', async () => {
    await checkRight(
      'tagVehicles',
      async () => undefined,
      (user) => rpc(db, user, 'set_vehicle_tag', { p_convoy: convoy, p_user: ben, p_tag: 'lead' }),
    );
  });

  test('startEnd → start_convoy', async () => {
    await checkRight(
      'startEnd',
      () => ensureStatus(convoy, 'planned'),
      (user) => rpc(db, user, 'start_convoy', { p_convoy: convoy }),
    );
  });

  test('startEnd → end_convoy', async () => {
    await checkRight(
      'startEnd',
      () => ensureStatus(convoy, 'active'),
      (user) => rpc(db, user, 'end_convoy', { p_convoy: convoy }),
    );
  });

  test('removeMembers → remove_member', async () => {
    let victim = '';
    let n = 0;
    await checkRight(
      'removeMembers',
      async () => {
        victim = await createUser(db, `Opfer ${++n}`);
        await rpc(db, victim, 'join_convoy', { p_code: await inviteCode(convoy) });
      },
      (user) => rpc(db, user, 'remove_member', { p_convoy: convoy, p_user: victim }),
    );
  });

  test('invite → Lesen von convoy_invites', async () => {
    const visible = async (user: string) =>
      (await rows(user, 'select code from convoy_invites where convoy_id = $1', [convoy])).length;
    assert.equal(await visible(ben), 0);
    await setExactly(convoy, anna, PERMISSIONS.filter((p) => p !== 'invite'));
    assert.equal(await visible(anna), 0);
    await setExactly(convoy, anna, ['invite']);
    assert.equal(await visible(anna), 1);
    await setExactly(convoy, anna, []);
    assert.equal(await visible(anna), 0);
    assert.equal(await visible(owner), 1);
  });
});

describe('remove_member mit Berechtigungen', () => {
  let convoy: string;
  let anna: string;
  let ben: string;
  let carla: string;

  before(async () => {
    anna = await createUser(db, 'Anna');
    ben = await createUser(db, 'Ben');
    carla = await createUser(db, 'Carla');
    convoy = await newConvoy('Entfernen', [anna, ben, carla]);
    await setPermission(convoy, anna, 'removeMembers', true);
    await setPermission(convoy, carla, 'invite', true);
  });

  test('mit "removeMembers": Ersteller und Personen mit Rechten nicht entfernbar', async () => {
    await rejectsCode(rpc(db, anna, 'remove_member', { p_convoy: convoy, p_user: owner }), '42501');
    await rejectsCode(rpc(db, anna, 'remove_member', { p_convoy: convoy, p_user: carla }), '42501');
    await assert.rejects(rpc(db, anna, 'remove_member', { p_convoy: convoy, p_user: carla }), /nur der Ersteller/);
  });

  test('mit "removeMembers": Mitglied ohne Rechte wird entfernt', async () => {
    await rpc(db, anna, 'remove_member', { p_convoy: convoy, p_user: ben });
    assert.equal((await db.query('select * from convoy_members where convoy_id = $1 and user_id = $2', [convoy, ben])).rows.length, 0);
  });

  test('Ziel nicht in der Kolonne ergibt P0002', async () => {
    await rejectsCode(rpc(db, anna, 'remove_member', { p_convoy: convoy, p_user: ben }), 'P0002');
  });

  test('Owner entfernt auch Personen mit Rechten; deren Einträge verschwinden (Cascade)', async () => {
    await rpc(db, owner, 'remove_member', { p_convoy: convoy, p_user: carla });
    assert.deepEqual(await permissionsOf(convoy, carla), []);
    await rpc(db, owner, 'remove_member', { p_convoy: convoy, p_user: anna });
    assert.deepEqual(await permissionsOf(convoy, anna), []);
  });
});

describe('Verlassen, Löschen und Übergabe', () => {
  test('nach leave_convoy und erneutem Beitritt hat die Person keine Rechte', async () => {
    const dora = await createUser(db, 'Dora');
    const convoy = await newConvoy('Wiederkehr', [dora]);
    await setExactly(convoy, dora, PERMISSIONS);
    await rpc(db, dora, 'leave_convoy', { p_convoy: convoy });
    assert.deepEqual(await permissionsOf(convoy, dora), []);
    await rpc(db, dora, 'join_convoy', { p_code: await inviteCode(convoy) });
    assert.deepEqual(await permissionsOf(convoy, dora), []);
  });

  test('delete_convoy und transfer_ownership bleiben für Nicht-Owner mit allen 6 Rechten verboten', async () => {
    const emil = await createUser(db, 'Emil');
    const convoy = await newConvoy('Nicht delegierbar', [emil]);
    await setExactly(convoy, emil, PERMISSIONS);
    await rejectsCode(rpc(db, emil, 'delete_convoy', { p_convoy: convoy }), '42501');
    await rejectsCode(rpc(db, emil, 'transfer_ownership', { p_convoy: convoy, p_user: emil }), '42501');
  });

  test('Löschen der Kolonne entfernt alle Rechte-Einträge', async () => {
    const fritz = await createUser(db, 'Fritz');
    const convoy = await newConvoy('Weg damit', [fritz]);
    await setPermission(convoy, fritz, 'invite', true);
    await rpc(db, owner, 'delete_convoy', { p_convoy: convoy });
    assert.equal((await db.query('select * from convoy_permissions where convoy_id = $1', [convoy])).rows.length, 0);
  });

  test('transfer_ownership: neuer Owner ohne Einträge, alter Owner Mitglied mit genau 6 Rechten, genau ein Owner', async () => {
    const gina = await createUser(db, 'Gina');
    const convoy = await newConvoy('Übergabe', [gina]);
    await setPermission(convoy, gina, 'invite', true);
    await setPermission(convoy, gina, 'startEnd', true);

    await rpc(db, owner, 'transfer_ownership', { p_convoy: convoy, p_user: gina });

    const roles = (
      await db.query<{ user_id: string; role: string }>('select user_id, role from convoy_members where convoy_id = $1', [convoy])
    ).rows;
    assert.equal(roles.find((r) => r.user_id === gina)!.role, 'owner');
    assert.equal(roles.find((r) => r.user_id === owner)!.role, 'member');
    assert.equal(roles.filter((r) => r.role === 'owner').length, 1);
    assert.deepEqual(await permissionsOf(convoy, gina), []);
    assert.deepEqual(await permissionsOf(convoy, owner), [...PERMISSIONS].sort());

    // Event bleibt; die bisherige Person kann nun nur noch, was ihre Rechte erlauben
    const events = (await db.query(`select * from convoy_events where convoy_id = $1 and type = 'owner_transferred'`, [convoy])).rows;
    assert.equal(events.length, 1);
    await rejectsCode(rpc(db, owner, 'delete_convoy', { p_convoy: convoy }), '42501');
    await rejectsCode(setPermission(convoy, gina, 'invite', true, owner), '42501');
    await setPermission(convoy, owner, 'invite', false, gina);
    assert.equal((await permissionsOf(convoy, owner)).length, 5);
  });

  test('set_member_role existiert nicht mehr', async () => {
    const found = await db.query(`select 1 from pg_proc where proname = 'set_member_role'`);
    assert.equal(found.rows.length, 0);
  });
});

describe('Unveränderte Mitgliedsfunktionen für owner und member', () => {
  test('set_quick_status, set_sharing_paused und leave_convoy', async () => {
    const hanna = await createUser(db, 'Hanna');
    const convoy = await newConvoy('Alltag', [hanna]);
    await rpc(db, owner, 'start_convoy', { p_convoy: convoy });
    for (const user of [owner, hanna]) {
      await rpc(db, user, 'set_quick_status', { p_convoy: convoy, p_status: 'fuel' });
      await rpc(db, user, 'set_sharing_paused', { p_convoy: convoy, p_paused: true });
      await rpc(db, user, 'set_sharing_paused', { p_convoy: convoy, p_paused: false });
    }
    const quick = (await db.query<{ quick_status: string }>('select quick_status from convoy_members where convoy_id = $1', [convoy])).rows;
    assert.deepEqual(quick.map((r) => r.quick_status), ['fuel', 'fuel']);
    await assert.rejects(rpc(db, owner, 'leave_convoy', { p_convoy: convoy }), /nicht verlassen/);
    await rpc(db, hanna, 'leave_convoy', { p_convoy: convoy });
    assert.equal((await db.query('select * from convoy_members where convoy_id = $1', [convoy])).rows.length, 1);
  });
});

describe('Datenübernahme der Migration (bisherige Moderatoren)', () => {
  test('Moderatoren werden Mitglieder ohne Rechte; die Rolle "moderator" ist danach unzulässig', async () => {
    const old = await createDatabase({ before: '20261208' });
    try {
      const jonas = await createUser(old, 'Jonas');
      const sarah = await createUser(old, 'Sarah');
      const id = await rpc<string>(old, jonas, 'create_convoy', { p_name: 'Alt', p_waypoints: sampleWaypoints });
      const code = (await old.query<{ code: string }>('select code from convoy_invites where convoy_id = $1', [id])).rows[0].code;
      await rpc(old, sarah, 'join_convoy', { p_code: code });
      // Altbestand: Rollenvergabe über die bis dahin gültige RPC
      await rpc(old, jonas, 'set_member_role', { p_convoy: id, p_user: sarah, p_role: 'moderator' });

      await applyMigration(old, '20261208');

      const row = (await old.query<{ role: string }>('select role from convoy_members where convoy_id = $1 and user_id = $2', [id, sarah]))
        .rows[0];
      assert.equal(row.role, 'member');
      assert.equal((await old.query('select * from convoy_permissions where user_id = $1', [sarah])).rows.length, 0);
      await rejectsCode(old.query(`update convoy_members set role = 'moderator' where user_id = $1`, [sarah]), '23514');
      // Alte Events vom Typ role_changed bleiben gültig
      assert.equal((await old.query(`select * from convoy_events where type = 'role_changed'`)).rows.length, 1);
    } finally {
      await old.close();
    }
  });
});

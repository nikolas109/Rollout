// Sperrliste (B-1, Produktentscheidung D1) und persönlicher Austrittskanal "user:<id>" (B-5, B-7)
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, createDatabase, createUser, rpc, sampleRoute, sampleWaypoints } from './harness.ts';

let db: PGlite;
let owner: string;

const rejectsCode = (promise: Promise<unknown>, code: string, message?: RegExp) =>
  assert.rejects(promise, (e: { code?: string; message?: string }) => {
    assert.equal(e.code, code, `erwartet ${code}, erhalten ${e.code}: ${e.message}`);
    if (message) assert.match(e.message ?? '', message);
    return true;
  });

const inviteCode = async (convoy: string) =>
  (await db.query<{ code: string }>('select code from convoy_invites where convoy_id = $1', [convoy])).rows[0].code;

async function newConvoy(name: string, joiners: string[]): Promise<string> {
  const id = await rpc<string>(db, owner, 'create_convoy', { p_name: name, p_waypoints: sampleWaypoints, p_route: sampleRoute });
  const code = await inviteCode(id);
  for (const user of joiners) await rpc(db, user, 'join_convoy', { p_code: code });
  return id;
}

const join = async (user: string, convoy: string) => rpc<string>(db, user, 'join_convoy', { p_code: await inviteCode(convoy) });
const remove = (actor: string, convoy: string, user: string) => rpc(db, actor, 'remove_member', { p_convoy: convoy, p_user: user });
const unban = (actor: string, convoy: string, user: string) => rpc(db, actor, 'unban_member', { p_convoy: convoy, p_user: user });
const grant = (convoy: string, user: string, permission: string) =>
  rpc(db, owner, 'set_permission', { p_convoy: convoy, p_user: user, p_permission: permission, p_granted: true });

const isMember = async (convoy: string, user: string) =>
  (await db.query('select 1 from convoy_members where convoy_id = $1 and user_id = $2', [convoy, user])).rows.length === 1;

/** Sperrliste aus Sicht einer Person (RLS) */
const visibleBans = async (user: string, convoy: string) =>
  (
    await asUser(db, user, (tx) =>
      tx.query<{ user_id: string; display_name: string }>('select user_id, display_name from convoy_bans where convoy_id = $1', [convoy]),
    )
  ).rows;

/** Nachrichten im persönlichen Kanal (ohne RLS, wie vom Server gesendet) */
const exitNotices = async (user: string) =>
  (
    await db.query<{ event: string; payload: { convoy_id: string; reason: string } }>(
      `select event, payload from realtime.messages where topic = $1 order by id`,
      [`user:${user}`],
    )
  ).rows;

before(async () => {
  db = await createDatabase();
  owner = await createUser(db, 'Jonas');
});

after(async () => {
  await db?.close();
});

describe('Sperrliste: Entfernen sperrt, Verlassen nicht', () => {
  test('entfernte Person kann mit demselben Code nicht wieder beitreten (verständliche Meldung)', async () => {
    const anna = await createUser(db, 'Anna');
    const convoy = await newConvoy('Rejoin', [anna]);
    await remove(owner, convoy, anna);
    await rejectsCode(join(anna, convoy), '42501', /entfernt.*Sperre aufzuheben/);
    assert.equal(await isMember(convoy, anna), false);
  });

  test('auch nach Entfernen durch eine Person mit "removeMembers" gilt die Sperre', async () => {
    const mod = await createUser(db, 'Mod');
    const ben = await createUser(db, 'Ben');
    const convoy = await newConvoy('Moderiert', [mod, ben]);
    await grant(convoy, mod, 'removeMembers');
    await remove(mod, convoy, ben);
    await rejectsCode(join(ben, convoy), '42501');
  });

  test('wer freiwillig verlässt, wird nicht gesperrt und kann wieder beitreten', async () => {
    const carl = await createUser(db, 'Carl');
    const convoy = await newConvoy('Freiwillig', [carl]);
    await rpc(db, carl, 'leave_convoy', { p_convoy: convoy });
    assert.deepEqual(await visibleBans(owner, convoy), []);
    await join(carl, convoy);
    assert.equal(await isMember(convoy, carl), true);
  });

  test('die Sperre gilt nur für diese Kolonne', async () => {
    const dora = await createUser(db, 'Dora');
    const a = await newConvoy('A', [dora]);
    const b = await newConvoy('B', []);
    await remove(owner, a, dora);
    await join(dora, b);
    assert.equal(await isMember(b, dora), true);
  });
});

describe('Sperrliste: Sichtbarkeit und Schreibschutz', () => {
  let convoy: string;
  let mod: string;
  let member: string;
  let banned: string;

  before(async () => {
    mod = await createUser(db, 'Moderatorin');
    member = await createUser(db, 'Mitglied');
    banned = await createUser(db, 'Gesperrt Gustav');
    convoy = await newConvoy('Sichtbarkeit', [mod, member, banned]);
    await grant(convoy, mod, 'removeMembers');
    await remove(mod, convoy, banned);
  });

  test('der Ersteller sieht die Sperre mit Namens-Schnappschuss', async () => {
    assert.deepEqual(await visibleBans(owner, convoy), [{ user_id: banned, display_name: 'Gesperrt Gustav' }]);
  });

  test('der Schnappschuss bleibt, auch wenn das Profil später umbenannt wird', async () => {
    await asUser(db, banned, (tx) => tx.query(`update profiles set display_name = 'Neuer Name' where id = $1`, [banned]));
    assert.equal((await visibleBans(owner, convoy))[0].display_name, 'Gesperrt Gustav');
  });

  test('Moderatoren (auch mit "removeMembers"), Mitglieder, Gesperrte und Fremde sehen nichts', async () => {
    const outsider = await createUser(db, 'Fremd');
    for (const user of [mod, member, banned, outsider]) assert.deepEqual(await visibleBans(user, convoy), []);
  });

  test('anon liest die Sperrliste nicht', async () => {
    await rejectsCode(asUser(db, null, (tx) => tx.query('select * from convoy_bans')), '42501');
  });

  test('kein direktes Schreiben, auch nicht durch den Ersteller', async () => {
    await rejectsCode(
      asUser(db, owner, (tx) =>
        tx.query('insert into convoy_bans (convoy_id, user_id, display_name) values ($1, $2, $3)', [convoy, member, 'x']),
      ),
      '42501',
    );
    await rejectsCode(asUser(db, owner, (tx) => tx.query('delete from convoy_bans where convoy_id = $1', [convoy])), '42501');
  });

  test('convoy_bans ist nicht in der Realtime-Publication', async () => {
    const tables = (
      await db.query<{ tablename: string }>(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)
    ).rows.map((r) => r.tablename);
    assert.ok(!tables.includes('convoy_bans'));
  });
});

describe('unban_member', () => {
  test('nur der Ersteller hebt auf; danach ist der Beitritt wieder möglich, mit Event member_unbanned', async () => {
    const mod = await createUser(db, 'Mod2');
    const emil = await createUser(db, 'Emil');
    const convoy = await newConvoy('Aufheben', [mod, emil]);
    for (const p of ['invite', 'editRoute', 'planTrip', 'removeMembers', 'tagVehicles', 'startEnd']) await grant(convoy, mod, p);
    await remove(owner, convoy, emil);

    await rejectsCode(unban(mod, convoy, emil), '42501');
    await rejectsCode(unban(emil, convoy, emil), '42501');
    await unban(owner, convoy, emil);
    assert.deepEqual(await visibleBans(owner, convoy), []);

    const events = (
      await db.query<{ created_by: string; payload: { user_id: string; display_name: string } }>(
        `select created_by, payload from convoy_events where convoy_id = $1 and type = 'member_unbanned'`,
        [convoy],
      )
    ).rows;
    assert.equal(events.length, 1);
    assert.equal(events[0].created_by, owner);
    assert.deepEqual(events[0].payload, { user_id: emil });

    await join(emil, convoy);
    assert.equal(await isMember(convoy, emil), true);
  });

  test('member_unbanned verrät Mitgliedern keinen Namen aus der (nur für den Ersteller sichtbaren) Sperrliste', async () => {
    const paula = await createUser(db, 'Paula');
    const geheim = await createUser(db, 'Geheimer Gerd');
    const convoy = await newConvoy('Ohne Namen', [paula, geheim]);
    await remove(owner, convoy, geheim);
    await unban(owner, convoy, geheim);
    assert.deepEqual(await visibleBans(paula, convoy), []);

    const seen = (
      await asUser(db, paula, (tx) =>
        tx.query<{ payload: Record<string, unknown> }>(
          `select payload from convoy_events where convoy_id = $1 and type = 'member_unbanned'`,
          [convoy],
        ),
      )
    ).rows;
    assert.equal(seen.length, 1, 'das Event ist für Mitglieder lesbar');
    assert.deepEqual(seen[0].payload, { user_id: geheim });
    assert.ok(!JSON.stringify(seen[0].payload).includes('Geheimer Gerd'));
  });

  test('nicht gesperrte Person: P0002', async () => {
    const fritz = await createUser(db, 'Fritz');
    const convoy = await newConvoy('Nicht gesperrt', [fritz]);
    await rejectsCode(unban(owner, convoy, fritz), 'P0002', /nicht gesperrt/);
  });

  test('erneutes Entfernen nach Aufheben und Wiederbeitritt sperrt wieder', async () => {
    const gabi = await createUser(db, 'Gabi');
    const convoy = await newConvoy('Zweimal', [gabi]);
    await remove(owner, convoy, gabi);
    await unban(owner, convoy, gabi);
    await join(gabi, convoy);
    await remove(owner, convoy, gabi);
    await rejectsCode(join(gabi, convoy), '42501');
    assert.equal((await visibleBans(owner, convoy)).length, 1);
  });

  test('nach Übertragung sieht und verwaltet der neue Ersteller die Sperrliste', async () => {
    const hans = await createUser(db, 'Hans');
    const ida = await createUser(db, 'Ida');
    const convoy = await newConvoy('Übergabe', [hans, ida]);
    await remove(owner, convoy, ida);
    await rpc(db, owner, 'transfer_ownership', { p_convoy: convoy, p_user: hans });
    assert.equal((await visibleBans(hans, convoy)).length, 1);
    assert.deepEqual(await visibleBans(owner, convoy), []);
    await unban(hans, convoy, ida);
  });

  test('Löschen der Kolonne entfernt auch die Sperren', async () => {
    const jan = await createUser(db, 'Jan');
    const convoy = await newConvoy('Weg', [jan]);
    await remove(owner, convoy, jan);
    await rpc(db, owner, 'delete_convoy', { p_convoy: convoy });
    assert.equal((await db.query('select 1 from convoy_bans where convoy_id = $1', [convoy])).rows.length, 0);
  });
});

describe('Persönlicher Kanal "user:<id>" (statt ungefiltertem DELETE-Abo)', () => {
  test('Entfernen meldet nur der entfernten Person "removed"', async () => {
    const kai = await createUser(db, 'Kai');
    const lea = await createUser(db, 'Lea');
    const convoy = await newConvoy('Hinweis entfernt', [kai, lea]);
    await remove(owner, convoy, kai);
    assert.deepEqual(await exitNotices(kai), [{ event: 'convoy_exit', payload: { convoy_id: convoy, reason: 'removed' } }]);
    assert.deepEqual(await exitNotices(lea), []);
    // Nur Hinweise zu dieser Kolonne: Der Ersteller bekommt beim Löschen anderer Kolonnen selbst "deleted"
    assert.deepEqual((await exitNotices(owner)).filter((n) => n.payload.convoy_id === convoy), []);
  });

  test('Löschen meldet allen Mitgliedern "deleted", auch dem Ersteller (für seine anderen Geräte)', async () => {
    const mia = await createUser(db, 'Mia');
    const nils = await createUser(db, 'Nils');
    const convoy = await newConvoy('Hinweis gelöscht', [mia, nils]);
    const ownerBefore = (await exitNotices(owner)).length;
    await rpc(db, owner, 'delete_convoy', { p_convoy: convoy });
    for (const user of [mia, nils]) {
      assert.deepEqual(await exitNotices(user), [{ event: 'convoy_exit', payload: { convoy_id: convoy, reason: 'deleted' } }]);
    }
    const ownerNotices = await exitNotices(owner);
    assert.equal(ownerNotices.length, ownerBefore + 1);
    assert.deepEqual(ownerNotices.at(-1), { event: 'convoy_exit', payload: { convoy_id: convoy, reason: 'deleted' } });
  });

  test('Verlassen meldet den eigenen (anderen) Geräten "left"', async () => {
    const olga = await createUser(db, 'Olga');
    const convoy = await newConvoy('Hinweis verlassen', [olga]);
    await rpc(db, olga, 'leave_convoy', { p_convoy: convoy });
    assert.deepEqual(await exitNotices(olga), [{ event: 'convoy_exit', payload: { convoy_id: convoy, reason: 'left' } }]);
  });

  test('gescheitertes Entfernen sendet nichts', async () => {
    const paul = await createUser(db, 'Paul');
    const convoy = await newConvoy('Kein Hinweis', [paul]);
    const ownerBefore = (await exitNotices(owner)).length;
    await rejectsCode(remove(paul, convoy, owner), '42501');
    await grant(convoy, paul, 'removeMembers');
    await rejectsCode(remove(paul, convoy, owner), '42501');
    assert.equal((await exitNotices(owner)).length, ownerBefore);
    assert.deepEqual(await exitNotices(paul), []);
  });

  test('RLS: nur die Person selbst liest ihren Kanal; Clients können dort nicht senden', async () => {
    const quinn = await createUser(db, 'Quinn');
    const rosa = await createUser(db, 'Rosa');
    const convoy = await newConvoy('Kanal', [quinn, rosa]);
    await remove(owner, convoy, quinn);
    const topic = `user:${quinn}`;
    const read = (user: string) =>
      asUser(db, user, (tx) => tx.query('select * from realtime.messages where topic = $1', [topic]), { realtimeTopic: topic });

    assert.equal((await read(quinn)).rows.length, 1);
    assert.equal((await read(rosa)).rows.length, 0);
    assert.equal((await read(owner)).rows.length, 0);

    await rejectsCode(
      asUser(
        db,
        quinn,
        (tx) => tx.query(`insert into realtime.messages (topic, extension, event, payload) values ($1, 'broadcast', 'x', '{}')`, [topic]),
        { realtimeTopic: topic },
      ),
      '42501',
    );
  });

  test('_notify_exit ist für Clients nicht aufrufbar', async () => {
    const sara = await createUser(db, 'Sara');
    await rejectsCode(rpc(db, sara, '_notify_exit', { p_user: owner, p_convoy: owner, p_reason: 'removed' }), '42501');
  });

  test('user_id_from_topic erkennt nur "user:<uuid>"', async () => {
    const value = async (topic: string) =>
      (await db.query<{ id: string | null }>('select public.user_id_from_topic($1) as id', [topic])).rows[0].id;
    assert.equal(await value(`user:${owner}`), owner);
    assert.equal(await value(`convoy:${owner}`), null);
    assert.equal(await value('user:kein-uuid'), null);
  });
});

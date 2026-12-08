// QA (Ringo): Randfälle zur Sperrliste (D1) und zum persönlichen Kanal "user:<id>" (B-7)
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, createDatabase, createUser, rpc, sampleRoute, sampleWaypoints } from './harness.ts';

let db: PGlite;
let owner: string;

const rejectsCode = (promise: Promise<unknown>, code: string) =>
  assert.rejects(promise, (e: { code?: string; message?: string }) => {
    assert.equal(e.code, code, `erwartet ${code}, erhalten ${e.code}: ${e.message}`);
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

const remove = (actor: string, convoy: string, user: string) => rpc(db, actor, 'remove_member', { p_convoy: convoy, p_user: user });
const unban = (actor: string, convoy: string, user: string) => rpc(db, actor, 'unban_member', { p_convoy: convoy, p_user: user });
const banCount = async (convoy: string) =>
  (await db.query('select 1 from convoy_bans where convoy_id = $1', [convoy])).rows.length;
const permissionsOf = async (convoy: string, user: string) =>
  (await db.query<{ permission: string }>('select permission from convoy_permissions where convoy_id = $1 and user_id = $2', [convoy, user]))
    .rows.map((r) => r.permission);

before(async () => {
  db = await createDatabase();
  owner = await createUser(db, 'Owner');
});

after(async () => {
  await db?.close();
});

describe('QA Sperrliste: Ban-Check nicht umgehbar', () => {
  test('auch mit anders geschriebenem Code (klein, Leerzeichen, Bindestrich) bleibt die Sperre', async () => {
    const tom = await createUser(db, 'Tom');
    const convoy = await newConvoy('Schreibweisen', [tom]);
    await remove(owner, convoy, tom);
    const code = await inviteCode(convoy);
    const variants = [code.toLowerCase(), ` ${code} `, `${code.slice(0, 3)}-${code.slice(3)}`];
    for (const variant of variants) {
      await rejectsCode(rpc(db, tom, 'join_convoy', { p_code: variant }), '42501');
    }
    const member = await db.query('select 1 from convoy_members where convoy_id = $1 and user_id = $2', [convoy, tom]);
    assert.equal(member.rows.length, 0);
  });

  test('gesperrte Person kann die Sperrliste nicht direkt löschen', async () => {
    const uwe = await createUser(db, 'Uwe');
    const convoy = await newConvoy('Selbsthilfe', [uwe]);
    await remove(owner, convoy, uwe);
    await rejectsCode(
      asUser(db, uwe, (tx) => tx.query('delete from convoy_bans where convoy_id = $1 and user_id = $2', [convoy, uwe])),
      '42501',
    );
    assert.equal(await banCount(convoy), 1);
  });

  test('gescheitertes Entfernen (Ziel mit Berechtigungen, Akteur ohne Ersteller-Rolle) schreibt keine Sperre', async () => {
    const mod = await createUser(db, 'ModA');
    const vera = await createUser(db, 'Vera');
    const convoy = await newConvoy('Atomar', [mod, vera]);
    await rpc(db, owner, 'set_permission', { p_convoy: convoy, p_user: mod, p_permission: 'removeMembers', p_granted: true });
    await rpc(db, owner, 'set_permission', { p_convoy: convoy, p_user: vera, p_permission: 'invite', p_granted: true });
    await rejectsCode(remove(mod, convoy, vera), '42501');
    assert.equal(await banCount(convoy), 0);
  });

  test('nach Entfernen, Aufheben und Wiederbeitritt sind frühere Berechtigungen weg', async () => {
    const walt = await createUser(db, 'Walt');
    const convoy = await newConvoy('Rechte verfallen', [walt]);
    await rpc(db, owner, 'set_permission', { p_convoy: convoy, p_user: walt, p_permission: 'startEnd', p_granted: true });
    await remove(owner, convoy, walt);
    await unban(owner, convoy, walt);
    await rpc(db, walt, 'join_convoy', { p_code: await inviteCode(convoy) });
    assert.deepEqual(await permissionsOf(convoy, walt), []);
  });
});

describe('QA Sperrliste: Owner-Transfer', () => {
  test('der frühere Ersteller (jetzt mit allen Einzelrechten) kann nicht aufheben, aber weiter entfernen und sperren', async () => {
    const neu = await createUser(db, 'NeuOwner');
    const xaver = await createUser(db, 'Xaver');
    const yara = await createUser(db, 'Yara');
    const convoy = await newConvoy('Transfer', [neu, xaver, yara]);
    await remove(owner, convoy, xaver);
    await rpc(db, owner, 'transfer_ownership', { p_convoy: convoy, p_user: neu });

    await rejectsCode(unban(owner, convoy, xaver), '42501');
    // removeMembers als Einzelrecht: Entfernen sperrt auch dann
    await remove(owner, convoy, yara);
    await rejectsCode(rpc(db, yara, 'join_convoy', { p_code: await inviteCode(convoy) }), '42501');
    assert.equal(await banCount(convoy), 2);
    await unban(neu, convoy, yara);
  });
});

describe('QA Personenkanal: keine fremden Kanäle', () => {
  test('Großschreibung der fremden ID im Topic hilft nicht beim Mitlesen', async () => {
    const zoe = await createUser(db, 'Zoe');
    const ada = await createUser(db, 'Ada');
    const convoy = await newConvoy('Topic-Varianten', [zoe, ada]);
    await remove(owner, convoy, zoe);
    const upper = `user:${zoe.toUpperCase()}`;
    const rows = await asUser(db, ada, (tx) => tx.query('select * from realtime.messages'), { realtimeTopic: upper });
    assert.equal(rows.rows.length, 0);
  });

  test('Mitglied einer aktiven Fahrt kann nicht in den Personenkanal eines anderen senden', async () => {
    const bea = await createUser(db, 'Bea');
    const carl = await createUser(db, 'Carl');
    const convoy = await newConvoy('Senden', [bea, carl]);
    await rpc(db, owner, 'start_convoy', { p_convoy: convoy });
    const topic = `user:${carl}`;
    await rejectsCode(
      asUser(
        db,
        bea,
        (tx) => tx.query(`insert into realtime.messages (topic, extension, event, payload) values ($1, 'broadcast', 'convoy_exit', $2)`, [
          topic,
          JSON.stringify({ convoy_id: convoy, reason: 'removed' }),
        ]),
        { realtimeTopic: topic },
      ),
      '42501',
    );
  });

  test('der Kolonnenkanal bleibt für Entfernte gesperrt (keine Lücke durch die neue Policy)', async () => {
    const dora = await createUser(db, 'Dora');
    const convoy = await newConvoy('Kolonnenkanal', [dora]);
    await rpc(db, owner, 'start_convoy', { p_convoy: convoy });
    await remove(owner, convoy, dora);
    const topic = `convoy:${convoy}`;
    await db.query(`insert into realtime.messages (topic, extension, event, payload) values ($1, 'broadcast', 'pos', '{}')`, [topic]);
    const read = await asUser(db, dora, (tx) => tx.query('select * from realtime.messages where topic = $1', [topic]), {
      realtimeTopic: topic,
    });
    assert.equal(read.rows.length, 0);
    await rejectsCode(
      asUser(
        db,
        dora,
        (tx) => tx.query(`insert into realtime.messages (topic, extension, event, payload) values ($1, 'broadcast', 'pos', '{}')`, [topic]),
        { realtimeTopic: topic },
      ),
      '42501',
    );
  });
});

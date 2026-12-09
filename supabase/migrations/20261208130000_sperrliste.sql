-- ConvoyConnect – Sperrliste und persönliche Austrittshinweise
--
-- 1. Sperrliste (B-1): Wer entfernt wird, landet auf der Sperrliste der Kolonne und kann nicht mit demselben
--    (dauerhaft gültigen) Einladungscode wieder beitreten. Wer freiwillig verlässt, wird nicht gesperrt.
--    Nur der Ersteller sieht die Sperrliste und hebt Sperren auf (unban_member).
--    display_name ist ein Schnappschuss: Das Profil einer entfernten Person ist per RLS nicht mehr lesbar.
--
-- 2. Persönlicher Kanal "user:<id>" (B-7): Entfernen, Löschen der Kolonne und Verlassen (auf einem anderen Gerät)
--    werden nur der betroffenen Person per privatem Broadcast (realtime.send) gemeldet. Damit entfällt das
--    ungefilterte Postgres-Changes-Abo auf DELETE in convoy_members, über das jede App alle Austritte sah.

-- ---------------------------------------------------------------------------------------------------
-- Sperrliste
-- ---------------------------------------------------------------------------------------------------

create table public.convoy_bans (
  convoy_id    uuid not null references public.convoys (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  display_name text not null,
  banned_at    timestamptz not null default now(),
  banned_by    uuid references public.profiles (id) on delete set null,
  primary key (convoy_id, user_id)
);

alter table public.convoy_bans enable row level security;

-- Nur der Ersteller: Er allein hebt Sperren auf. Moderatoren mit "removeMembers" brauchen die Liste nicht,
-- und die gesperrte Person soll nicht sehen, wer sie entfernt hat (Datensparsamkeit).
create policy "Sperrliste: nur Ersteller lesen" on public.convoy_bans
  for select to authenticated
  using (public.my_convoy_role(convoy_id) = 'owner');

-- Schreiben nur über remove_member und unban_member
revoke all on public.convoy_bans from anon, authenticated;
grant select on public.convoy_bans to authenticated;
grant all on public.convoy_bans to service_role;

alter table public.convoy_events drop constraint convoy_events_type_check;
alter table public.convoy_events add constraint convoy_events_type_check
  check (type in ('route_changed', 'status', 'member_joined', 'member_left', 'member_removed', 'role_changed',
                  'quick_status', 'owner_transferred', 'vehicle_tag', 'permission_changed', 'member_unbanned'));

-- ---------------------------------------------------------------------------------------------------
-- Persönlicher Kanal "user:<id>"
-- ---------------------------------------------------------------------------------------------------

create function public.user_id_from_topic(p_topic text)
returns uuid
language plpgsql immutable set search_path = ''
as $$
begin
  if p_topic ~* '^user:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return substring(p_topic from 6)::uuid;
  end if;
  return null;
end;
$$;

-- Empfangen nur die Person selbst. Senden darf kein Client (keine Insert-Policy für diese Topics);
-- Nachrichten kommen ausschließlich aus den RPCs per realtime.send.
create policy "Personenkanal: nur die Person selbst empfängt" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and public.user_id_from_topic((select realtime.topic())) = (select auth.uid())
  );

-- Hinweis an genau eine Person: reason = removed | deleted | left
create function public._notify_exit(p_user uuid, p_convoy uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object('convoy_id', p_convoy, 'reason', p_reason),
    'convoy_exit',
    'user:' || p_user::text,
    true
  );
end;
$$;

-- ---------------------------------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------------------------------

-- Beitritt per Code auch zwischen zwei Fahrten; der Code bleibt dauerhaft gültig. Gesperrte Personen werden abgewiesen.
create or replace function public.join_convoy(p_code text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := public._require_uid();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_convoy uuid;
  v_inserted int;
begin
  if not exists (select 1 from public.profiles where id = v_uid) then
    raise exception 'Bitte zuerst ein Profil anlegen.' using errcode = 'P0001';
  end if;

  select i.convoy_id into v_convoy from public.convoy_invites i where i.code = v_code;

  if v_convoy is null then
    raise exception 'Der Code ist ungültig. Prüfe den Code oder frage nach einem neuen.' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.convoy_bans b where b.convoy_id = v_convoy and b.user_id = v_uid) then
    raise exception 'Du wurdest aus dieser Kolonne entfernt und kannst nicht erneut beitreten. Bitte den Ersteller, die Sperre aufzuheben.'
      using errcode = '42501';
  end if;

  insert into public.convoy_members (convoy_id, user_id, role)
  values (v_convoy, v_uid, 'member')
  on conflict (convoy_id, user_id) do nothing;
  get diagnostics v_inserted = row_count;

  if v_inserted > 0 then
    insert into public.convoy_events (convoy_id, created_by, type, payload)
    values (v_convoy, v_uid, 'member_joined',
            jsonb_build_object('user_id', v_uid, 'display_name', public._display_name(v_uid)));
  end if;
  return v_convoy;
end;
$$;

-- FA-09, US-MO-03: wie bisher (Recht "removeMembers"), zusätzlich Sperre und persönlicher Hinweis
create or replace function public.remove_member(p_convoy uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_my_role text := public._require_permission(p_convoy, 'removeMembers');
  v_target_role text;
begin
  select role into v_target_role from public.convoy_members where convoy_id = p_convoy and user_id = p_user;
  if v_target_role is null then
    raise exception 'Diese Person ist nicht in der Kolonne.' using errcode = 'P0002';
  end if;
  if v_target_role = 'owner' then
    raise exception 'Der Ersteller kann nicht entfernt werden.' using errcode = '42501';
  end if;
  if v_my_role <> 'owner'
     and exists (select 1 from public.convoy_permissions where convoy_id = p_convoy and user_id = p_user) then
    raise exception 'Personen mit Berechtigungen kann nur der Ersteller entfernen.' using errcode = '42501';
  end if;

  insert into public.convoy_bans (convoy_id, user_id, display_name, banned_by)
  values (p_convoy, p_user, coalesce(public._display_name(p_user), 'Unbekannt'), auth.uid())
  on conflict (convoy_id, user_id) do update
    set display_name = excluded.display_name, banned_at = now(), banned_by = excluded.banned_by;

  delete from public.convoy_members where convoy_id = p_convoy and user_id = p_user;
  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, auth.uid(), 'member_removed',
          jsonb_build_object('user_id', p_user, 'display_name', public._display_name(p_user)));
  perform public._notify_exit(p_user, p_convoy, 'removed');
end;
$$;

-- Sperre aufheben – nur der Ersteller. Danach kann die Person mit dem Code wieder beitreten.
-- Das Event ist für alle Mitglieder lesbar, die Sperrliste nur für den Ersteller: daher ohne Namen. Der Ersteller
-- kennt den Namen aus seiner Sperrliste; die übrigen Mitglieder bekommen zu diesem Event keinen Hinweis.
create function public.unban_member(p_convoy uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := public._require_uid();
begin
  perform public._require_role(p_convoy, array['owner']);
  delete from public.convoy_bans where convoy_id = p_convoy and user_id = p_user;
  if not found then
    raise exception 'Diese Person ist nicht gesperrt.' using errcode = 'P0002';
  end if;

  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, v_uid, 'member_unbanned', jsonb_build_object('user_id', p_user));
end;
$$;

-- US-MI-07: wie bisher; zusätzlich Hinweis an die eigenen anderen Geräte
create or replace function public.leave_convoy(p_convoy uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := public._require_uid();
  v_role text := public._require_role(p_convoy, array['owner', 'member']);
begin
  if v_role = 'owner' then
    raise exception 'Als Ersteller kannst du die Kolonne nicht verlassen. Beende oder lösche sie stattdessen.'
      using errcode = 'P0001';
  end if;
  delete from public.convoy_members where convoy_id = p_convoy and user_id = v_uid;
  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, v_uid, 'member_left',
          jsonb_build_object('user_id', v_uid, 'display_name', public._display_name(v_uid)));
  perform public._notify_exit(v_uid, p_convoy, 'left');
end;
$$;

-- US-E-05: wie bisher; alle Mitglieder erfahren, dass die Kolonne gelöscht wurde – auch der Ersteller selbst, damit
-- seine anderen Geräte "gelöscht" statt "nicht mehr verfügbar" zeigen. Das löschende Gerät ignoriert den Hinweis
-- (expectExit in der App).
create or replace function public.delete_convoy(p_convoy uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_role(p_convoy, array['owner']);
  if exists (select 1 from public.convoys where id = p_convoy and status = 'active') then
    raise exception 'Eine laufende Fahrt muss zuerst beendet werden.' using errcode = 'P0001';
  end if;
  perform public._notify_exit(m.user_id, p_convoy, 'deleted')
  from public.convoy_members m
  where m.convoy_id = p_convoy;
  delete from public.convoys where id = p_convoy;
end;
$$;

-- ---------------------------------------------------------------------------------------------------
-- Ausführungsrechte
-- ---------------------------------------------------------------------------------------------------

revoke all on function public._notify_exit(uuid, uuid, text) from public, anon, authenticated;

revoke all on function public.unban_member(uuid, uuid), public.user_id_from_topic(text) from public, anon;
grant execute on function public.unban_member(uuid, uuid), public.user_id_from_topic(text) to authenticated;

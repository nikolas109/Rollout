-- ConvoyConnect – Granulare Berechtigungen statt fester Rechtematrix
--
-- Gespeicherte Rollen sind nur noch "owner" und "member". Der Ersteller (owner) vergibt jedes steuerbare
-- Kolonnen-Feature einzeln pro Person (public.convoy_permissions). Wer mindestens ein Recht hat, wird in der App
-- als "Moderator" angezeigt. Der Ersteller hat alle Rechte implizit (keine Einträge in der Tabelle).
-- Nicht vergebbar und nur beim Ersteller: Kolonne löschen, Ersteller-Rolle übertragen, Berechtigungen vergeben.
--
-- Schlüssel:
--   invite        Einladungscode sehen und teilen
--   editRoute     Ziel und Wegpunkte ändern
--   planTrip      neue Fahrt nach einer beendeten planen
--   removeMembers Mitglieder (ohne eigene Berechtigungen) entfernen
--   tagVehicles   Führungs- und Schlussfahrzeug markieren
--   startEnd      Fahrt starten und beenden

-- ---------------------------------------------------------------------------------------------------
-- Tabelle der Einzelrechte
-- ---------------------------------------------------------------------------------------------------

create table public.convoy_permissions (
  convoy_id  uuid not null,
  user_id    uuid not null,
  permission text not null
    check (permission in ('invite', 'editRoute', 'planTrip', 'removeMembers', 'tagVehicles', 'startEnd')),
  primary key (convoy_id, user_id, permission),
  -- Rechte verfallen beim Verlassen, Entfernen und Löschen der Kolonne
  foreign key (convoy_id, user_id) references public.convoy_members (convoy_id, user_id) on delete cascade
);

alter table public.convoy_permissions enable row level security;

create policy "Berechtigungen: Mitglieder derselben Kolonne lesen" on public.convoy_permissions
  for select to authenticated
  using (public.is_convoy_member(convoy_id));

-- Schreiben nur über die RPC set_permission (und intern über transfer_ownership)
revoke all on public.convoy_permissions from anon, authenticated;
grant select on public.convoy_permissions to authenticated;
grant all on public.convoy_permissions to service_role;

-- ---------------------------------------------------------------------------------------------------
-- Bestandsmigration: bisherige Moderatoren werden Mitglieder ohne Rechte
-- ---------------------------------------------------------------------------------------------------

alter table public.convoy_members drop constraint convoy_members_role_check;
update public.convoy_members set role = 'member' where role = 'moderator';
alter table public.convoy_members add constraint convoy_members_role_check check (role in ('owner', 'member'));

-- "role_changed" bleibt wegen der Altdaten erlaubt, wird aber nicht mehr erzeugt
alter table public.convoy_events drop constraint convoy_events_type_check;
alter table public.convoy_events add constraint convoy_events_type_check
  check (type in ('route_changed', 'status', 'member_joined', 'member_left', 'member_removed', 'role_changed',
                  'quick_status', 'owner_transferred', 'vehicle_tag', 'permission_changed'));

-- ---------------------------------------------------------------------------------------------------
-- Prüffunktionen
-- ---------------------------------------------------------------------------------------------------

-- Für RLS-Policies (analog zu is_convoy_member): Ersteller oder passender Eintrag
create function public.has_permission(p_convoy uuid, p_permission text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
      select 1 from public.convoy_members m
      where m.convoy_id = p_convoy and m.user_id = (select auth.uid()) and m.role = 'owner'
    )
    or exists (
      select 1 from public.convoy_permissions p
      where p.convoy_id = p_convoy and p.user_id = (select auth.uid()) and p.permission = p_permission
    );
$$;

-- Für RPCs: 28000 ohne Anmeldung, 42501 ohne Mitgliedschaft oder ohne Recht. Liefert die gespeicherte Rolle.
create function public._require_permission(p_convoy uuid, p_permission text)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_role text := public._require_role(p_convoy, array['owner', 'member']);
begin
  if v_role = 'owner' then
    return v_role;
  end if;
  if not exists (
    select 1 from public.convoy_permissions p
    where p.convoy_id = p_convoy and p.user_id = (select auth.uid()) and p.permission = p_permission
  ) then
    raise exception 'Dafür fehlt dir die Berechtigung.' using errcode = '42501';
  end if;
  return v_role;
end;
$$;

-- ---------------------------------------------------------------------------------------------------
-- Einladungscode: nur Ersteller und Personen mit dem Recht "invite"
-- ---------------------------------------------------------------------------------------------------

drop policy "Einladungscode: nur Ersteller und Moderatoren" on public.convoy_invites;

create policy "Einladungscode: Ersteller und Personen mit Einladerecht" on public.convoy_invites
  for select to authenticated
  using (public.has_permission(convoy_id, 'invite'));

-- ---------------------------------------------------------------------------------------------------
-- RPCs mit Einzelrechten statt Rollen (übrige Logik unverändert; Rechte bleiben bei "create or replace")
-- ---------------------------------------------------------------------------------------------------

-- FA-08, US-E-03
create or replace function public.start_convoy(p_convoy uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_permission(p_convoy, 'startEnd');
  update public.convoys set status = 'active', started_at = now()
  where id = p_convoy and status = 'planned';
  if not found then
    raise exception 'Die Fahrt kann nur aus dem Status „geplant“ gestartet werden.' using errcode = 'P0001';
  end if;
  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, auth.uid(), 'status', '{"status": "active"}');
end;
$$;

-- FA-08, US-E-04, NFA-04: Positionen löschen, Fahrt archivieren; Mitglieder, Rollen, Rechte und Code bleiben
create or replace function public.end_convoy(p_convoy uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_permission(p_convoy, 'startEnd');
  update public.convoys set status = 'ended', ended_at = now()
  where id = p_convoy and status = 'active';
  if not found then
    raise exception 'Nur eine laufende Fahrt kann beendet werden.' using errcode = 'P0001';
  end if;
  delete from public.positions where convoy_id = p_convoy;
  update public.convoy_members set sharing_paused = false, quick_status = null, quick_status_at = null
  where convoy_id = p_convoy;

  insert into public.trips (convoy_id, destination_label, distance_m, duration_s, participants, started_at, ended_at)
  select c.id,
         (select w.label from public.waypoints w where w.convoy_id = c.id and w.type = 'destination'),
         c.route_distance_m,
         c.route_duration_s,
         (select count(*) from public.convoy_members m where m.convoy_id = c.id),
         c.started_at,
         c.ended_at
  from public.convoys c
  where c.id = p_convoy;

  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, auth.uid(), 'status', '{"status": "ended"}');
end;
$$;

-- FA-07, FA-10, US-MO-02: Route ändern (Recht "editRoute"), Hinweis an alle über convoy_events
create or replace function public.update_route(p_convoy uuid, p_waypoints jsonb, p_route jsonb default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := public._require_uid();
begin
  perform public._require_permission(p_convoy, 'editRoute');
  if exists (select 1 from public.convoys where id = p_convoy and status = 'ended') then
    raise exception 'Die Fahrt ist bereits beendet.' using errcode = 'P0001';
  end if;

  perform public._replace_waypoints(p_convoy, p_waypoints);
  perform public._apply_route(p_convoy, p_route);
  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, v_uid, 'route_changed', jsonb_build_object('display_name', public._display_name(v_uid)));
end;
$$;

-- Neue Fahrt in derselben Kolonne planen (Recht "planTrip"), nur nach einer beendeten Fahrt
create or replace function public.plan_trip(p_convoy uuid, p_waypoints jsonb, p_route jsonb default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := public._require_uid();
  v_status text;
begin
  perform public._require_permission(p_convoy, 'planTrip');
  select status into v_status from public.convoys where id = p_convoy for update;
  if v_status = 'active' then
    raise exception 'Es läuft bereits eine Fahrt. Beende sie zuerst.' using errcode = 'P0001';
  end if;
  if v_status = 'planned' then
    raise exception 'Es ist bereits eine Fahrt geplant. Ändere stattdessen deren Route.' using errcode = 'P0001';
  end if;

  perform public._replace_waypoints(p_convoy, p_waypoints);
  perform public._apply_route(p_convoy, p_route);
  update public.convoys set status = 'planned', started_at = null, ended_at = null where id = p_convoy;

  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, v_uid, 'status',
          jsonb_build_object('status', 'planned', 'display_name', public._display_name(v_uid)));
end;
$$;

-- FA-15: Führungs- und Schlussfahrzeug markieren (Recht "tagVehicles"); null entfernt die Markierung
create or replace function public.set_vehicle_tag(p_convoy uuid, p_user uuid, p_tag text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_permission(p_convoy, 'tagVehicles');
  if p_tag is not null and p_tag not in ('lead', 'sweep') then
    raise exception 'Unbekannte Markierung: %', p_tag using errcode = '22023';
  end if;
  if not exists (select 1 from public.convoy_members where convoy_id = p_convoy and user_id = p_user) then
    raise exception 'Diese Person ist nicht in der Kolonne.' using errcode = 'P0002';
  end if;

  if p_tag is not null then
    update public.convoy_members set vehicle_tag = null
    where convoy_id = p_convoy and vehicle_tag = p_tag and user_id <> p_user;
  end if;
  update public.convoy_members set vehicle_tag = p_tag where convoy_id = p_convoy and user_id = p_user;

  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, auth.uid(), 'vehicle_tag',
          jsonb_build_object('user_id', p_user, 'tag', p_tag, 'display_name', public._display_name(p_user)));
end;
$$;

-- FA-09, US-MO-03: Recht "removeMembers"; den Ersteller nie, Personen mit Berechtigungen nur der Ersteller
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

  delete from public.convoy_members where convoy_id = p_convoy and user_id = p_user;
  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, auth.uid(), 'member_removed',
          jsonb_build_object('user_id', p_user, 'display_name', public._display_name(p_user)));
end;
$$;

-- US-E-06: genau ein Ersteller; die bisherige Person wird Mitglied mit allen Berechtigungen
create or replace function public.transfer_ownership(p_convoy uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := public._require_uid();
begin
  perform public._require_role(p_convoy, array['owner']);
  if p_user = v_uid then
    raise exception 'Du bist bereits Ersteller.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.convoy_members where convoy_id = p_convoy and user_id = p_user) then
    raise exception 'Die Rolle kann nur an eine Person in der Kolonne übertragen werden.' using errcode = 'P0002';
  end if;

  -- Reihenfolge wegen des eindeutigen Index "ein Ersteller pro Kolonne"
  update public.convoy_members set role = 'member' where convoy_id = p_convoy and user_id = v_uid;
  update public.convoy_members set role = 'owner' where convoy_id = p_convoy and user_id = p_user;

  -- Der Ersteller hat alle Rechte implizit; die bisherige Person behält sie als Einzelrechte
  delete from public.convoy_permissions where convoy_id = p_convoy and user_id = p_user;
  insert into public.convoy_permissions (convoy_id, user_id, permission)
  select p_convoy, v_uid, k
  from unnest(array['invite', 'editRoute', 'planTrip', 'removeMembers', 'tagVehicles', 'startEnd']) as k
  on conflict do nothing;

  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, v_uid, 'owner_transferred',
          jsonb_build_object('user_id', p_user, 'display_name', public._display_name(p_user),
                             'previous_display_name', public._display_name(v_uid)));
end;
$$;

-- Einzelrecht erteilen (p_granted = true) oder entziehen (false) – nur der Ersteller.
-- Jede wirksame Änderung schreibt ein Event "permission_changed"; darüber laden alle Apps neu.
create function public.set_permission(p_convoy uuid, p_user uuid, p_permission text, p_granted boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := public._require_uid();
  v_target_role text;
  v_changed int;
begin
  perform public._require_role(p_convoy, array['owner']);
  if p_permission is null
     or p_permission not in ('invite', 'editRoute', 'planTrip', 'removeMembers', 'tagVehicles', 'startEnd') then
    raise exception 'Unbekannte Berechtigung: %', p_permission using errcode = '22023';
  end if;

  select role into v_target_role from public.convoy_members where convoy_id = p_convoy and user_id = p_user;
  if v_target_role is null then
    raise exception 'Diese Person ist nicht in der Kolonne.' using errcode = 'P0002';
  end if;
  if v_target_role = 'owner' or p_user = v_uid then
    raise exception 'Der Ersteller hat bereits alle Berechtigungen.' using errcode = '42501';
  end if;

  if coalesce(p_granted, false) then
    insert into public.convoy_permissions (convoy_id, user_id, permission)
    values (p_convoy, p_user, p_permission)
    on conflict do nothing;
  else
    delete from public.convoy_permissions
    where convoy_id = p_convoy and user_id = p_user and permission = p_permission;
  end if;
  get diagnostics v_changed = row_count;

  if v_changed > 0 then
    insert into public.convoy_events (convoy_id, created_by, type, payload)
    values (p_convoy, v_uid, 'permission_changed',
            jsonb_build_object(
              'user_id', p_user,
              'permission', p_permission,
              'granted', coalesce(p_granted, false),
              'display_name', public._display_name(p_user),
              'remaining', (select count(*) from public.convoy_permissions
                            where convoy_id = p_convoy and user_id = p_user)));
  end if;
end;
$$;

-- Feste Rollenvergabe entfällt (ersetzt durch set_permission)
drop function public.set_member_role(uuid, uuid, text);

-- ---------------------------------------------------------------------------------------------------
-- Ausführungsrechte
-- ---------------------------------------------------------------------------------------------------

revoke all on function public._require_permission(uuid, text) from public, anon, authenticated;

revoke all on function
  public.has_permission(uuid, text), public.set_permission(uuid, uuid, text, boolean)
  from public, anon;

grant execute on function
  public.has_permission(uuid, text), public.set_permission(uuid, uuid, text, boolean)
  to authenticated;

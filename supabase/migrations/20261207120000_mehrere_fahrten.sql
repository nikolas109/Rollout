-- ConvoyConnect – Kolonne als dauerhafte Gruppe mit mehreren Fahrten (Issue #6)
--
-- Die Kolonne trägt weiterhin genau eine aktuelle Fahrt (status, Route, Wegpunkte). Damit gibt es pro Kolonne
-- automatisch höchstens eine laufende Fahrt, und RLS, Realtime-Kanal und Positionen bleiben unverändert.
-- Neu:
--   * "Fahrt beenden" behält Mitglieder, Rollen und Einladungscode und archiviert die Fahrt in public.trips.
--   * plan_trip plant in einer Kolonne mit beendeter Fahrt eine neue Fahrt (Ersteller und Moderatoren).
--   * join_convoy funktioniert auch zwischen zwei Fahrten.
-- Positionen werden nach jeder Fahrt weiterhin gelöscht (NFA-04).

-- ---------------------------------------------------------------------------------------------------
-- Verlauf vergangener Fahrten (nur Zusammenfassung, keine Positionen)
-- ---------------------------------------------------------------------------------------------------

create table public.trips (
  id                uuid primary key default gen_random_uuid(),
  convoy_id         uuid not null references public.convoys (id) on delete cascade,
  destination_label text,
  distance_m        double precision,
  duration_s        double precision,
  participants      int not null default 0 check (participants >= 0),
  started_at        timestamptz,
  ended_at          timestamptz not null default now()
);

create index trips_convoy_idx on public.trips (convoy_id, ended_at desc);

alter table public.trips enable row level security;

create policy "Fahrten: Mitglieder lesen" on public.trips
  for select to authenticated
  using (public.is_convoy_member(convoy_id));

revoke all on public.trips from anon, authenticated;
grant select on public.trips to authenticated;
grant all on public.trips to service_role;

-- Bisher beendete Kolonnen übernehmen: Fahrt in den Verlauf, Einladungscode neu erzeugen
insert into public.trips (convoy_id, destination_label, distance_m, duration_s, participants, started_at, ended_at)
select c.id,
       (select w.label from public.waypoints w where w.convoy_id = c.id and w.type = 'destination'),
       c.route_distance_m,
       c.route_duration_s,
       (select count(*) from public.convoy_members m where m.convoy_id = c.id),
       c.started_at,
       coalesce(c.ended_at, now())
from public.convoys c
where c.status = 'ended';

insert into public.convoy_invites (convoy_id, code)
select c.id, public._new_invite_code()
from public.convoys c
where not exists (select 1 from public.convoy_invites i where i.convoy_id = c.id);

-- ---------------------------------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------------------------------

-- Beitritt per Code auch zwischen zwei Fahrten; der Code bleibt dauerhaft gültig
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

-- FA-08, US-E-04, NFA-04: Positionen löschen, Fahrt archivieren; Mitglieder, Rollen und Code bleiben
create or replace function public.end_convoy(p_convoy uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_role(p_convoy, array['owner']);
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

-- Neue Fahrt in derselben Kolonne planen (Ersteller und Moderatoren, wie Route ändern).
-- Nur nach einer beendeten Fahrt: Eine geplante Fahrt wird mit update_route geändert, eine laufende zuerst beendet.
create function public.plan_trip(p_convoy uuid, p_waypoints jsonb, p_route jsonb default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := public._require_uid();
  v_status text;
begin
  perform public._require_role(p_convoy, array['owner', 'moderator']);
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

revoke all on function public.plan_trip(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.plan_trip(uuid, jsonb, jsonb) to authenticated;

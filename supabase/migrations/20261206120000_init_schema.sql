-- ConvoyConnect – Grundschema (KONZEPT_V2.md, Abschnitt 7.3)
--
-- Sicherheitsprinzip (US-R-01): Lesen ist per Row Level Security auf Kolonnenmitglieder beschränkt.
-- Alle schreibenden Aktionen auf Kolonnen, Mitglieder, Wegpunkte und Events laufen ausschließlich über
-- die RPC-Funktionen unten, die die Rechtematrix (Abschnitt 5.2) serverseitig prüfen. Direkte
-- INSERT/UPDATE/DELETE-Rechte gibt es nur für das eigene Profil und die eigene Position.

-- ---------------------------------------------------------------------------------------------------
-- Tabellen
-- ---------------------------------------------------------------------------------------------------

create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  display_name  text not null check (char_length(btrim(display_name)) between 1 and 40),
  vehicle_model text check (vehicle_model is null or char_length(vehicle_model) <= 60),
  vehicle_color text not null default '#2563EB' check (vehicle_color ~ '^#[0-9A-Fa-f]{6}$'),
  created_at    timestamptz not null default now()
);

create table public.convoys (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (char_length(btrim(name)) between 1 and 60),
  status           text not null default 'planned' check (status in ('planned', 'active', 'ended')),
  -- GeoJSON-LineString der Hauptroute, einmalig vom Ersteller/Moderator berechnet (Abschnitt 7.1, Punkt 3)
  route_geometry   jsonb,
  route_distance_m double precision,
  route_duration_s double precision,
  route_updated_at timestamptz,
  created_by       uuid not null references public.profiles (id),
  created_at       timestamptz not null default now(),
  started_at       timestamptz,
  ended_at         timestamptz
);

-- Eigene Tabelle, damit Mitglieder den Code nicht lesen können (Rechtematrix: Einladen nur Ersteller/Moderator)
create table public.convoy_invites (
  convoy_id  uuid primary key references public.convoys (id) on delete cascade,
  code       text not null unique check (code ~ '^[A-Z0-9]{6,12}$'),
  created_at timestamptz not null default now()
);

create table public.convoy_members (
  convoy_id      uuid not null references public.convoys (id) on delete cascade,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  role           text not null default 'member' check (role in ('owner', 'moderator', 'member')),
  vehicle_tag    text check (vehicle_tag in ('lead', 'sweep')),
  sharing_paused boolean not null default false,
  joined_at      timestamptz not null default now(),
  primary key (convoy_id, user_id)
);

create unique index convoy_members_one_owner on public.convoy_members (convoy_id) where role = 'owner';
create index convoy_members_user_idx on public.convoy_members (user_id);

create table public.waypoints (
  id        uuid primary key default gen_random_uuid(),
  convoy_id uuid not null references public.convoys (id) on delete cascade,
  sequence  int not null check (sequence >= 0),
  type      text not null check (type in ('meetup', 'stop', 'destination')),
  label     text not null check (char_length(btrim(label)) between 1 and 80),
  lat       double precision not null check (lat between -90 and 90),
  lng       double precision not null check (lng between -180 and 180),
  unique (convoy_id, sequence)
);

create unique index waypoints_one_destination on public.waypoints (convoy_id) where type = 'destination';

-- Nur die jeweils letzte Position (kein Verlauf, Abschnitt 11.2); wird beim Fahrtende gelöscht (NFA-04)
create table public.positions (
  convoy_id  uuid not null,
  user_id    uuid not null,
  lat        double precision not null check (lat between -90 and 90),
  lng        double precision not null check (lng between -180 and 180),
  heading    double precision,
  speed      double precision,
  updated_at timestamptz not null default now(),
  primary key (convoy_id, user_id),
  foreign key (convoy_id, user_id) references public.convoy_members (convoy_id, user_id) on delete cascade
);

create table public.convoy_events (
  id         uuid primary key default gen_random_uuid(),
  convoy_id  uuid not null references public.convoys (id) on delete cascade,
  created_by uuid references public.profiles (id) on delete set null,
  type       text not null check (type in ('route_changed', 'status', 'member_joined', 'member_left',
                                           'member_removed', 'role_changed')),
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index convoy_events_convoy_idx on public.convoy_events (convoy_id, created_at desc);

-- ---------------------------------------------------------------------------------------------------
-- Hilfsfunktionen für Policies (security definer, damit Policies nicht rekursiv RLS auslösen)
-- ---------------------------------------------------------------------------------------------------

create function public.my_convoy_role(p_convoy uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select m.role from public.convoy_members m
  where m.convoy_id = p_convoy and m.user_id = (select auth.uid());
$$;

create function public.is_convoy_member(p_convoy uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.convoy_members m
    where m.convoy_id = p_convoy and m.user_id = (select auth.uid())
  );
$$;

create function public.shares_convoy_with(p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.convoy_members mine
    join public.convoy_members other on other.convoy_id = mine.convoy_id
    where mine.user_id = (select auth.uid()) and other.user_id = p_user
  );
$$;

-- Standort darf nur bei aktiver Fahrt und nicht pausierter Freigabe geteilt werden (FA-08, FA-16, NFA-04)
create function public.can_share_position(p_convoy uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.convoy_members m
    join public.convoys c on c.id = m.convoy_id
    where m.convoy_id = p_convoy
      and m.user_id = (select auth.uid())
      and not m.sharing_paused
      and c.status = 'active'
  );
$$;

-- Realtime-Kanalname "convoy:<uuid>" → Kolonnen-ID (null bei fremdem Format statt Cast-Fehler)
create function public.convoy_id_from_topic(p_topic text)
returns uuid
language plpgsql immutable set search_path = ''
as $$
begin
  if p_topic ~* '^convoy:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return substring(p_topic from 8)::uuid;
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------------------------------

alter table public.profiles       enable row level security;
alter table public.convoys        enable row level security;
alter table public.convoy_invites enable row level security;
alter table public.convoy_members enable row level security;
alter table public.waypoints      enable row level security;
alter table public.positions      enable row level security;
alter table public.convoy_events  enable row level security;

create policy "Profile: eigenes und Mitfahrende lesen" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or public.shares_convoy_with(id));

create policy "Profile: eigenes anlegen" on public.profiles
  for insert to authenticated
  with check (id = (select auth.uid()));

create policy "Profile: eigenes ändern" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy "Kolonnen: Mitglieder lesen" on public.convoys
  for select to authenticated
  using (public.is_convoy_member(id));

create policy "Einladungscode: nur Ersteller und Moderatoren" on public.convoy_invites
  for select to authenticated
  using (public.my_convoy_role(convoy_id) in ('owner', 'moderator'));

create policy "Mitglieder: Mitglieder derselben Kolonne lesen" on public.convoy_members
  for select to authenticated
  using (public.is_convoy_member(convoy_id));

create policy "Wegpunkte: Mitglieder lesen" on public.waypoints
  for select to authenticated
  using (public.is_convoy_member(convoy_id));

create policy "Positionen: Mitglieder lesen" on public.positions
  for select to authenticated
  using (public.is_convoy_member(convoy_id));

create policy "Positionen: nur eigene schreiben" on public.positions
  for insert to authenticated
  with check (user_id = (select auth.uid()) and public.can_share_position(convoy_id));

create policy "Positionen: nur eigene aktualisieren" on public.positions
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and public.can_share_position(convoy_id));

create policy "Positionen: nur eigene löschen" on public.positions
  for delete to authenticated
  using (user_id = (select auth.uid()));

create policy "Events: Mitglieder lesen" on public.convoy_events
  for select to authenticated
  using (public.is_convoy_member(convoy_id));

-- Tabellenrechte explizit setzen (Defense in Depth – RLS greift z. B. nicht bei TRUNCATE)
revoke all on public.profiles, public.convoys, public.convoy_invites, public.convoy_members,
              public.waypoints, public.positions, public.convoy_events
  from anon, authenticated;

grant select, insert, update on public.profiles to authenticated;
grant select on public.convoys, public.convoy_invites, public.convoy_members, public.waypoints,
                public.convoy_events
  to authenticated;
grant select, insert, update, delete on public.positions to authenticated;

grant all on public.profiles, public.convoys, public.convoy_invites, public.convoy_members,
             public.waypoints, public.positions, public.convoy_events
  to service_role;

-- ---------------------------------------------------------------------------------------------------
-- Interne Hilfsfunktionen für RPCs
-- ---------------------------------------------------------------------------------------------------

create function public._require_uid()
returns uuid
language plpgsql stable set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'Nicht angemeldet.' using errcode = '28000';
  end if;
  return v_uid;
end;
$$;

create function public._require_role(p_convoy uuid, p_allowed text[])
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_role text;
begin
  select m.role into v_role
  from public.convoy_members m
  where m.convoy_id = p_convoy and m.user_id = public._require_uid();

  if v_role is null then
    raise exception 'Du bist kein Mitglied dieser Kolonne.' using errcode = '42501';
  end if;
  if not (v_role = any (p_allowed)) then
    raise exception 'Dafür fehlt dir die Berechtigung (Rolle: %).', v_role using errcode = '42501';
  end if;
  return v_role;
end;
$$;

create function public._display_name(p_user uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select p.display_name from public.profiles p where p.id = p_user;
$$;

-- 6 Zeichen aus 32 eindeutig lesbaren Zeichen (ohne I, O, 0, 1); Zufall aus gen_random_uuid() (NFA-06)
create function public._new_invite_code()
returns text
language plpgsql volatile set search_path = ''
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
begin
  loop
    v_bytes := uuid_send(gen_random_uuid());
    v_code := '';
    for i in 0..5 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.convoy_invites where code = v_code);
  end loop;
  return v_code;
end;
$$;

-- Ersetzt alle Wegpunkte; erwartet genau ein Ziel (FA-02: Ziel ist Pflicht)
create function public._replace_waypoints(p_convoy uuid, p_waypoints jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
  v_destinations int;
begin
  if p_waypoints is null or jsonb_typeof(p_waypoints) <> 'array' then
    raise exception 'Wegpunkte müssen als Liste übergeben werden.' using errcode = '22023';
  end if;

  select count(*), count(*) filter (where w->>'type' = 'destination')
    into v_count, v_destinations
  from jsonb_array_elements(p_waypoints) w;

  if v_destinations <> 1 then
    raise exception 'Die Kolonne braucht genau ein Ziel.' using errcode = '22023';
  end if;
  if v_count > 25 then
    raise exception 'Maximal 25 Wegpunkte erlaubt.' using errcode = '22023';
  end if;

  delete from public.waypoints where convoy_id = p_convoy;

  insert into public.waypoints (convoy_id, sequence, type, label, lat, lng)
  select p_convoy,
         (w.ord - 1)::int,
         w.value->>'type',
         coalesce(nullif(btrim(w.value->>'label'), ''),
                  case w.value->>'type' when 'destination' then 'Ziel'
                                        when 'meetup' then 'Treffpunkt'
                                        else 'Wegpunkt ' || w.ord end),
         (w.value->>'lat')::double precision,
         (w.value->>'lng')::double precision
  from jsonb_array_elements(p_waypoints) with ordinality as w(value, ord);
end;
$$;

-- p_route: {"geometry": GeoJSON-LineString, "distance_m": number, "duration_s": number} oder null
create function public._apply_route(p_convoy uuid, p_route jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_route jsonb := nullif(p_route, 'null'::jsonb);
begin
  if v_route is not null then
    if (v_route->'geometry'->>'type') is distinct from 'LineString'
       or jsonb_typeof(v_route->'geometry'->'coordinates') is distinct from 'array' then
      raise exception 'Ungültige Routengeometrie (GeoJSON-LineString erwartet).' using errcode = '22023';
    end if;
    if jsonb_array_length(v_route->'geometry'->'coordinates') < 2 then
      raise exception 'Die Route braucht mindestens zwei Punkte.' using errcode = '22023';
    end if;
  end if;

  update public.convoys
  set route_geometry   = v_route->'geometry',
      route_distance_m = (v_route->>'distance_m')::double precision,
      route_duration_s = (v_route->>'duration_s')::double precision,
      route_updated_at = now()
  where id = p_convoy;
end;
$$;

-- ---------------------------------------------------------------------------------------------------
-- RPCs (öffentliche API der App)
-- ---------------------------------------------------------------------------------------------------

-- FA-02, US-E-01
create function public.create_convoy(p_name text, p_waypoints jsonb, p_route jsonb default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := public._require_uid();
  v_id uuid;
begin
  if not exists (select 1 from public.profiles where id = v_uid) then
    raise exception 'Bitte zuerst ein Profil anlegen.' using errcode = 'P0001';
  end if;
  if p_name is null or btrim(p_name) = '' then
    raise exception 'Bitte gib der Kolonne einen Namen.' using errcode = '22023';
  end if;

  insert into public.convoys (name, created_by) values (btrim(p_name), v_uid) returning id into v_id;
  insert into public.convoy_members (convoy_id, user_id, role) values (v_id, v_uid, 'owner');
  insert into public.convoy_invites (convoy_id, code) values (v_id, public._new_invite_code());
  perform public._replace_waypoints(v_id, p_waypoints);
  perform public._apply_route(v_id, p_route);
  return v_id;
end;
$$;

-- FA-03, US-MI-01: Beitritt immer als "Mitglied"; Code tolerant gegenüber Groß-/Kleinschreibung (8.4)
create function public.join_convoy(p_code text)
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

  select i.convoy_id into v_convoy
  from public.convoy_invites i
  join public.convoys c on c.id = i.convoy_id
  where i.code = v_code and c.status <> 'ended';

  if v_convoy is null then
    raise exception 'Der Code ist ungültig oder die Fahrt ist bereits beendet. Prüfe den Code oder frage nach einem neuen.'
      using errcode = 'P0002';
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

-- FA-08, US-E-03
create function public.start_convoy(p_convoy uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_role(p_convoy, array['owner']);
  update public.convoys set status = 'active', started_at = now()
  where id = p_convoy and status = 'planned';
  if not found then
    raise exception 'Die Fahrt kann nur aus dem Status „geplant“ gestartet werden.' using errcode = 'P0001';
  end if;
  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, auth.uid(), 'status', '{"status": "active"}');
end;
$$;

-- FA-08, US-E-04, NFA-04, NFA-06: Positionen löschen und Code ungültig machen
create function public.end_convoy(p_convoy uuid)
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
  delete from public.convoy_invites where convoy_id = p_convoy;
  update public.convoy_members set sharing_paused = false where convoy_id = p_convoy;
  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, auth.uid(), 'status', '{"status": "ended"}');
end;
$$;

-- US-E-05: nur wenn keine Fahrt läuft
create function public.delete_convoy(p_convoy uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_role(p_convoy, array['owner']);
  if exists (select 1 from public.convoys where id = p_convoy and status = 'active') then
    raise exception 'Eine laufende Fahrt muss zuerst beendet werden.' using errcode = 'P0001';
  end if;
  delete from public.convoys where id = p_convoy;
end;
$$;

-- FA-06, US-E-02: nur Ersteller; Zielrolle "moderator" oder "member"
create function public.set_member_role(p_convoy uuid, p_user uuid, p_role text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_target_role text;
begin
  perform public._require_role(p_convoy, array['owner']);
  if p_role is null or p_role not in ('moderator', 'member') then
    raise exception 'Ungültige Rolle: %', p_role using errcode = '22023';
  end if;

  select role into v_target_role from public.convoy_members where convoy_id = p_convoy and user_id = p_user;
  if v_target_role is null then
    raise exception 'Diese Person ist nicht in der Kolonne.' using errcode = 'P0002';
  end if;
  if v_target_role = 'owner' then
    raise exception 'Die Rolle des Erstellers kann so nicht geändert werden.' using errcode = '42501';
  end if;

  update public.convoy_members set role = p_role where convoy_id = p_convoy and user_id = p_user;
  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, auth.uid(), 'role_changed',
          jsonb_build_object('user_id', p_user, 'role', p_role, 'display_name', public._display_name(p_user)));
end;
$$;

-- FA-09, US-MO-03: Ersteller darf alle außer sich selbst entfernen, Moderator nur Mitglieder
create function public.remove_member(p_convoy uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_my_role text := public._require_role(p_convoy, array['owner', 'moderator']);
  v_target_role text;
begin
  select role into v_target_role from public.convoy_members where convoy_id = p_convoy and user_id = p_user;
  if v_target_role is null then
    raise exception 'Diese Person ist nicht in der Kolonne.' using errcode = 'P0002';
  end if;
  if v_target_role = 'owner' then
    raise exception 'Der Ersteller kann nicht entfernt werden.' using errcode = '42501';
  end if;
  if v_my_role = 'moderator' and v_target_role <> 'member' then
    raise exception 'Moderatoren dürfen nur Mitglieder entfernen.' using errcode = '42501';
  end if;

  delete from public.convoy_members where convoy_id = p_convoy and user_id = p_user;
  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, auth.uid(), 'member_removed',
          jsonb_build_object('user_id', p_user, 'display_name', public._display_name(p_user)));
end;
$$;

-- US-MI-07: Ersteller muss die Kolonne beenden/löschen statt sie zu verlassen
create function public.leave_convoy(p_convoy uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := public._require_uid();
  v_role text := public._require_role(p_convoy, array['owner', 'moderator', 'member']);
begin
  if v_role = 'owner' then
    raise exception 'Als Ersteller kannst du die Kolonne nicht verlassen. Beende oder lösche sie stattdessen.'
      using errcode = 'P0001';
  end if;
  delete from public.convoy_members where convoy_id = p_convoy and user_id = v_uid;
  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, v_uid, 'member_left',
          jsonb_build_object('user_id', v_uid, 'display_name', public._display_name(v_uid)));
end;
$$;

-- FA-07, FA-10, US-MO-02: Route ändern (Ersteller/Moderator), Hinweis an alle über convoy_events
create function public.update_route(p_convoy uuid, p_waypoints jsonb, p_route jsonb default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := public._require_uid();
begin
  perform public._require_role(p_convoy, array['owner', 'moderator']);
  if exists (select 1 from public.convoys where id = p_convoy and status = 'ended') then
    raise exception 'Die Fahrt ist bereits beendet.' using errcode = 'P0001';
  end if;

  perform public._replace_waypoints(p_convoy, p_waypoints);
  perform public._apply_route(p_convoy, p_route);
  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, v_uid, 'route_changed', jsonb_build_object('display_name', public._display_name(v_uid)));
end;
$$;

-- Interne Funktionen sind nicht über die API aufrufbar, nur die RPCs
revoke all on function
  public._require_uid(), public._require_role(uuid, text[]), public._display_name(uuid),
  public._new_invite_code(), public._replace_waypoints(uuid, jsonb), public._apply_route(uuid, jsonb)
  from public, anon, authenticated;

revoke all on function
  public.my_convoy_role(uuid), public.is_convoy_member(uuid), public.shares_convoy_with(uuid),
  public.can_share_position(uuid), public.convoy_id_from_topic(text),
  public.create_convoy(text, jsonb, jsonb), public.join_convoy(text), public.start_convoy(uuid),
  public.end_convoy(uuid), public.delete_convoy(uuid), public.set_member_role(uuid, uuid, text),
  public.remove_member(uuid, uuid), public.leave_convoy(uuid), public.update_route(uuid, jsonb, jsonb)
  from public, anon;

grant execute on function
  public.my_convoy_role(uuid), public.is_convoy_member(uuid), public.shares_convoy_with(uuid),
  public.can_share_position(uuid), public.convoy_id_from_topic(text),
  public.create_convoy(text, jsonb, jsonb), public.join_convoy(text), public.start_convoy(uuid),
  public.end_convoy(uuid), public.delete_convoy(uuid), public.set_member_role(uuid, uuid, text),
  public.remove_member(uuid, uuid), public.leave_convoy(uuid), public.update_route(uuid, jsonb, jsonb)
  to authenticated;

-- ---------------------------------------------------------------------------------------------------
-- Realtime: privater Broadcast-Kanal "convoy:<id>" (Abschnitt 7.1) und Postgres Changes
-- ---------------------------------------------------------------------------------------------------

create policy "Kolonnenkanal: Mitglieder empfangen" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension in ('broadcast', 'presence')
    and public.is_convoy_member(public.convoy_id_from_topic((select realtime.topic())))
  );

create policy "Kolonnenkanal: nur bei aktiver Fahrt senden" on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension in ('broadcast', 'presence')
    and public.can_share_position(public.convoy_id_from_topic((select realtime.topic())))
  );

alter publication supabase_realtime
  add table public.convoys, public.convoy_members, public.waypoints, public.convoy_events;

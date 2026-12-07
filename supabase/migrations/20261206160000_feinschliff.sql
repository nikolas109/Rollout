-- ConvoyConnect – Feinschliff: Schnellstatus (FA-14), Freigabe pausieren (FA-16),
-- Führungs-/Schlussfahrzeug (FA-15) und Ersteller-Rolle übertragen (US-E-06).

alter table public.convoy_members
  add column quick_status    text check (quick_status in ('fuel', 'break', 'breakdown')),
  add column quick_status_at timestamptz;

create unique index convoy_members_one_lead  on public.convoy_members (convoy_id) where vehicle_tag = 'lead';
create unique index convoy_members_one_sweep on public.convoy_members (convoy_id) where vehicle_tag = 'sweep';

alter table public.convoy_events drop constraint convoy_events_type_check;
alter table public.convoy_events add constraint convoy_events_type_check
  check (type in ('route_changed', 'status', 'member_joined', 'member_left', 'member_removed', 'role_changed',
                  'quick_status', 'owner_transferred', 'vehicle_tag'));

-- FA-14, US-MI-05: jede Rolle, nur während der Fahrt; null hebt den Status auf
create function public.set_quick_status(p_convoy uuid, p_status text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := public._require_uid();
begin
  perform public._require_role(p_convoy, array['owner', 'moderator', 'member']);
  if p_status is not null and p_status not in ('fuel', 'break', 'breakdown') then
    raise exception 'Unbekannter Status: %', p_status using errcode = '22023';
  end if;
  if not exists (select 1 from public.convoys where id = p_convoy and status = 'active') then
    raise exception 'Ein Status kann nur während der Fahrt gesendet werden.' using errcode = 'P0001';
  end if;

  update public.convoy_members
  set quick_status = p_status, quick_status_at = case when p_status is null then null else now() end
  where convoy_id = p_convoy and user_id = v_uid;

  if p_status is not null then
    insert into public.convoy_events (convoy_id, created_by, type, payload)
    values (p_convoy, v_uid, 'quick_status',
            jsonb_build_object('status', p_status, 'display_name', public._display_name(v_uid)));
  end if;
end;
$$;

-- FA-16, US-MI-06: nur die eigene Freigabe; beim Pausieren verschwindet die gespeicherte Position sofort
create function public.set_sharing_paused(p_convoy uuid, p_paused boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := public._require_uid();
begin
  perform public._require_role(p_convoy, array['owner', 'moderator', 'member']);
  update public.convoy_members set sharing_paused = coalesce(p_paused, false)
  where convoy_id = p_convoy and user_id = v_uid;
  if coalesce(p_paused, false) then
    delete from public.positions where convoy_id = p_convoy and user_id = v_uid;
  end if;
end;
$$;

-- FA-15: Ersteller und Moderatoren markieren je ein Führungs- und ein Schlussfahrzeug; null entfernt die Markierung
create function public.set_vehicle_tag(p_convoy uuid, p_user uuid, p_tag text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_role(p_convoy, array['owner', 'moderator']);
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

-- US-E-06: genau ein Ersteller; die bisherige Person wird Moderator
create function public.transfer_ownership(p_convoy uuid, p_user uuid)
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
  update public.convoy_members set role = 'moderator' where convoy_id = p_convoy and user_id = v_uid;
  update public.convoy_members set role = 'owner' where convoy_id = p_convoy and user_id = p_user;

  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, v_uid, 'owner_transferred',
          jsonb_build_object('user_id', p_user, 'display_name', public._display_name(p_user),
                             'previous_display_name', public._display_name(v_uid)));
end;
$$;

-- Beim Fahrtende zusätzlich Schnellstatus zurücksetzen (Rechte bleiben bei "create or replace" erhalten)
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
  delete from public.convoy_invites where convoy_id = p_convoy;
  update public.convoy_members set sharing_paused = false, quick_status = null, quick_status_at = null
  where convoy_id = p_convoy;
  insert into public.convoy_events (convoy_id, created_by, type, payload)
  values (p_convoy, auth.uid(), 'status', '{"status": "ended"}');
end;
$$;

revoke all on function
  public.set_quick_status(uuid, text), public.set_sharing_paused(uuid, boolean),
  public.set_vehicle_tag(uuid, uuid, text), public.transfer_ownership(uuid, uuid)
  from public, anon;

grant execute on function
  public.set_quick_status(uuid, text), public.set_sharing_paused(uuid, boolean),
  public.set_vehicle_tag(uuid, uuid, text), public.transfer_ownership(uuid, uuid)
  to authenticated;

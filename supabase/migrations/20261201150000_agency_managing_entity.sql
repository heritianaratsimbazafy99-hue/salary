-- Groupe TRIO: every agency (client company) is run by one entity of the group.
-- The attribution drives the brand shown to the agency's employees and managers
-- (screen, PDF, emails). It never changes access rights: RLS is untouched.

create type public.managing_entity as enum ('madajob', 'smilebox');

-- Every existing agency was run by Madajob until now, hence the default.
alter table public.agencies
  add column managing_entity public.managing_entity not null default 'madajob';

comment on column public.agencies.managing_entity is
  'Entity of Groupe TRIO that runs this agency. Drives branding only, never access.';

-- HR decision of 2026-12-01: Airtel is run by Smilebox, Huawei by Madajob.
-- Huawei keeps the default; other agencies can be reassigned from /hr/agencies.
update public.agencies
set managing_entity = 'smilebox', updated_at = now()
where managing_entity <> 'smilebox'
  and (name ilike '%airtel%' or code ilike '%airtel%');

-- Six-argument variant of admin_save_agency. The five-argument function is kept
-- as is so the application version deployed before this migration keeps working;
-- it never writes managing_entity (default on insert, unchanged on update).
create function public.admin_save_agency(
  p_actor_id uuid, p_agency_id uuid, p_name text, p_code text, p_active boolean,
  p_managing_entity public.managing_entity
)
returns uuid language plpgsql security invoker set search_path = pg_catalog as $$
declare v_actor public.profiles; v_before public.agencies; v_id uuid;
begin
  select * into v_actor from public.profiles where id = p_actor_id and is_active for share;
  if not found or v_actor.role not in ('hr_central', 'super_admin') then raise exception 'forbidden'; end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 160
     or p_code is null or length(btrim(p_code)) not between 1 and 32
     or p_active is null or p_managing_entity is null then
    raise exception 'invalid_input';
  end if;
  if p_agency_id is null then
    insert into public.agencies(name, code, is_active, managing_entity)
    values (btrim(p_name), upper(btrim(p_code)), p_active, p_managing_entity)
    returning id into v_id;
  else
    select * into v_before from public.agencies where id = p_agency_id for update;
    if not found then raise exception 'not_found'; end if;
    update public.agencies
    set name = btrim(p_name), code = upper(btrim(p_code)), is_active = p_active,
        managing_entity = p_managing_entity, updated_at = now()
    where id = p_agency_id;
    v_id := p_agency_id;
  end if;
  insert into public.audit_logs(actor_profile_id, actor_role, agency_id, action, resource_type, resource_id, metadata)
  values (v_actor.id, v_actor.role, v_id,
    case when p_agency_id is null then 'agency.created' else 'agency.updated' end, 'agency', v_id,
    jsonb_build_object(
      'previous_active', v_before.is_active, 'active', p_active,
      'previous_code', v_before.code, 'code', upper(btrim(p_code)),
      'previous_managing_entity', v_before.managing_entity, 'managing_entity', p_managing_entity));
  return v_id;
end $$;

revoke all on function public.admin_save_agency(uuid, uuid, text, text, boolean, public.managing_entity)
  from public, anon, authenticated;
grant execute on function public.admin_save_agency(uuid, uuid, text, text, boolean, public.managing_entity)
  to service_role;

-- Brand lookup for the signed-in user. Employees cannot read public.agencies
-- (RLS), yet their space must carry the brand of the entity that runs their
-- agency. This returns only the caller's own agencies and nothing but the
-- attribution: no name, no code, no other agency.
--
-- is_current tells the live ties (active employment in an active agency, a
-- manager's agency, an HR scope) from past ones. The interface is themed from
-- the current ties; past ones are still returned so that a payslip issued by a
-- former agency keeps that agency's brand.
create function public.current_brand_entities()
returns table (agency_id uuid, managing_entity public.managing_entity, is_current boolean)
language sql stable security definer set search_path = pg_catalog as $$
  select a.id, a.managing_entity, bool_or(t.is_current and a.is_active)
  from (
    select e.agency_id, e.is_active as is_current from public.employees e
      where e.profile_id = (select private.current_profile_id())
    union all
    select m.agency_id, true from public.agency_memberships m
      where m.profile_id = (select private.current_profile_id())
    union all
    select s.agency_id, true from public.hr_scopes s
      where s.profile_id = (select private.current_profile_id())
  ) t
  join public.agencies a on a.id = t.agency_id
  group by a.id, a.managing_entity
$$;

revoke all on function public.current_brand_entities() from public, anon;
grant execute on function public.current_brand_entities() to authenticated, service_role;

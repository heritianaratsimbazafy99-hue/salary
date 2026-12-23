-- A payroll-only archive has no credential, address or automatic delivery.
-- Existing employees, assisted enrollment and ordinary departures are unchanged.
alter table public.employees
  drop constraint employees_requested_access_mode_check,
  drop constraint employees_email_required_for_email_modes,
  add constraint employees_requested_access_mode_check
    check (requested_access_mode in ('EMAIL_LINK', 'ASSISTED_PASSWORD', 'NONE')),
  add constraint employees_email_required_for_email_modes
    check (email is not null or (requested_access_mode in ('ASSISTED_PASSWORD', 'NONE') and notification_mode = 'MANUAL')),
  add constraint employees_archive_no_access
    check (requested_access_mode <> 'NONE' or (
      not is_active and profile_id is null and email is null and notification_mode = 'MANUAL'
    ));

-- The archive RPC writes the initial DEPARTED episode with the actual date and
-- actor. Do not manufacture a CURRENT episode or a contract for this identity.
create or replace trigger agency_initialize_employee
  after insert on public.employees for each row
  when (new.requested_access_mode <> 'NONE')
  execute function private.agency_initialize_employee();

create function public.agency_create_former_employee(
  p_actor_id uuid,
  p_agency_id uuid,
  p_matricule text,
  p_full_name text,
  p_departed_on date,
  p_reason text
) returns uuid
language plpgsql security invoker set search_path = pg_catalog as $$
declare
  actor public.profiles;
  eid uuid;
  employee_name text := regexp_replace(p_full_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  actor := private.agency_require_actor(p_actor_id, p_agency_id);
  if actor.role is distinct from 'agency_manager'::public.app_role then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_matricule is null or length(private.canonical_employee_id(p_matricule)) not between 1 and 80
    or employee_name is null or length(employee_name) not between 1 and 160
    or p_departed_on is null or not isfinite(p_departed_on)
    or p_departed_on > (now() at time zone 'Indian/Antananarivo')::date
    or p_reason is null or p_reason not in ('RESIGNATION','CONTRACT_END','DISMISSAL','RETIREMENT','OTHER')
  then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- Keep the canonical (agency, matricule) unique constraint as the arbiter
  -- even under concurrent creation. Never update an existing employment.
  insert into public.employees (
    agency_id, employee_id, full_name, email, profile_id, is_active, requested_access_mode, notification_mode
  ) values (
    p_agency_id, private.canonical_employee_id(p_matricule), employee_name, null, null, false, 'NONE', 'MANUAL'
  ) returning id into eid;

  insert into public.employee_employment_lifecycle (employee_id, agency_id, state, departed_on, departure_reason)
    values (eid, p_agency_id, 'DEPARTED', p_departed_on, p_reason);
  insert into public.employee_agency_operations (employee_id, agency_id) values (eid, p_agency_id);
  insert into public.employee_employment_episodes (
    employee_id, agency_id, state, effective_on, lifecycle_revision, actor_profile_id
  ) values (eid, p_agency_id, 'DEPARTED', p_departed_on, 1, actor.id);

  perform private.agency_employee_event(actor.id, eid, 'employee.created');
  perform private.agency_employee_event_details(
    actor.id, eid, 'employee.departed', null, null, null, array['state','departed_on','departure_reason'], p_reason
  );
  return eid;
end;
$$;
revoke all on function public.agency_create_former_employee(uuid,uuid,text,text,date,text) from public, anon, authenticated;
grant execute on function public.agency_create_former_employee(uuid,uuid,text,text,date,text) to service_role;

-- The standard return and email-change workflows are for ordinary employments.
-- Reject requests at entry, before creating an RH task that cannot be fulfilled.
create function private.guard_archive_change_request() returns trigger
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  if exists (select 1 from public.employees e where e.id = new.employee_id and e.requested_access_mode = 'NONE') then
    raise exception 'archive_only' using errcode = 'PT409';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_archive_change_request() from public, anon, authenticated, service_role;
create trigger guard_archive_change_request
  before insert or update of employee_id, kind on public.agency_employee_change_requests
  for each row when (new.kind in ('RETURN', 'EMAIL'))
  execute function private.guard_archive_change_request();

-- Same locked publication as 20261201120000. In addition to assisted dossiers,
-- allow a missing email only for an existing, approved, departed archive.
create or replace function public.publish_payroll_import(
  p_import_id uuid,
  p_actor_profile_id uuid,
  p_actor_agency_id uuid
)
returns table (
  import_id uuid,
  agency_id uuid,
  period_start date,
  period_end date,
  published_count integer,
  status public.import_status
)
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  v_actor_role public.app_role;
  v_employee record;
  v_import record;
  v_payslip record;
  v_published_count integer := 0;
  v_has_archive boolean := false;
  v_row record;
  v_version_id uuid;
  v_version_number integer;
begin
  select p.role
    into v_actor_role
  from public.profiles p
  where p.id = p_actor_profile_id and p.is_active
  for share;

  if v_actor_role is distinct from 'agency_manager'::public.app_role then
    raise exception 'Action non autorisee.' using errcode = '42501';
  end if;

  perform 1 from public.agency_memberships am join public.agencies a on a.id = am.agency_id
  where am.profile_id = p_actor_profile_id and am.agency_id = p_actor_agency_id and a.is_active
  for share of am, a;
  if not found then
    raise exception 'Action non autorisee.' using errcode = '42501';
  end if;

  select pi.id, pi.agency_id, pi.period_start, pi.period_end, pi.status, pi.created_at
    into v_import
  from public.payroll_imports pi
  where pi.id = p_import_id
  for update;

  if not found then
    raise exception 'Import introuvable.' using errcode = 'P0002';
  end if;

  if v_import.agency_id <> p_actor_agency_id then
    raise exception 'Action non autorisee.' using errcode = '42501';
  end if;

  if v_import.created_at + interval '1 year' <= now() then
    raise exception 'Import expiré.' using errcode = '42501';
  end if;

  if v_import.status <> 'READY_FOR_PREVIEW'::public.import_status then
    raise exception 'Import is not ready for publication.' using errcode = 'P0001';
  end if;

  perform 1 from public.employees e join public.payroll_import_rows r on r.agency_id=e.agency_id and r.employee_id=e.employee_id where r.import_id=p_import_id order by e.id for update of e;
  perform 1 from public.employee_employment_lifecycle l join public.employees e on e.id=l.employee_id join public.payroll_import_rows r on r.agency_id=e.agency_id and r.employee_id=e.employee_id where r.import_id=p_import_id order by e.id for update of l;
  if not private.payroll_departure_approved(p_import_id) then
    raise exception 'Validation RH nécessaire pour les salariés partis et cette version de paie.' using errcode='PT428';
  end if;

  for v_row in
    select pir.employee_email,
           pir.employee_id,
           pir.employee_name,
           pir.normalized_data,
           pir.pay_items
    from public.payroll_import_rows pir
    where pir.import_id = p_import_id
      and pir.agency_id = v_import.agency_id
    order by pir.employee_id
    for update
  loop
    perform 1 from public.employees e where e.agency_id = v_import.agency_id and e.employee_id = v_row.employee_id for update;
    if exists (select 1 from public.employees e where e.agency_id = v_import.agency_id and e.employee_id = v_row.employee_id and not e.is_active and not exists (select 1 from public.employee_employment_lifecycle l where l.employee_id=e.id and l.state='DEPARTED')) then
      raise exception 'Un salarié est désactivé. Réactivation RH nécessaire.' using errcode = 'PT409';
    end if;

    if exists (select 1 from public.employees e where e.agency_id = v_import.agency_id and
      ((e.employee_id = v_row.employee_id and v_row.employee_email is not null and lower(e.email) is distinct from lower(v_row.employee_email)) or
       (e.employee_id <> v_row.employee_id and lower(e.email) = lower(v_row.employee_email)))) then
      raise exception 'Conflit d’identité pour le matricule %. Vérifiez le dossier RH et l’email avant de réimporter.', v_row.employee_id using errcode = 'PT422';
    end if;

    -- Do not attempt a nullable-email INSERT for an existing manual dossier: CHECK
    -- constraints are evaluated before ON CONFLICT. Lock and reuse its UUID.
    select e.id,e.profile_id,e.email,e.is_active,e.notification_mode,e.requested_access_mode into v_employee
    from public.employees e where e.agency_id=v_import.agency_id and e.employee_id=v_row.employee_id for update;
    if v_row.employee_email is null then
      if not found or v_employee.notification_mode <> 'MANUAL'
        or v_employee.requested_access_mode not in ('ASSISTED_PASSWORD', 'NONE')
      then
        raise exception 'Dossier sans email introuvable ou mode incompatible.' using errcode='PT422';
      end if;
      if v_employee.requested_access_mode = 'NONE' then
        perform 1 from public.employee_employment_lifecycle l
          where l.employee_id = v_employee.id and l.state = 'DEPARTED' for update;
        if not found then
          raise exception 'Départ non confirmé.' using errcode='PT422';
        end if;
        v_has_archive := true;
      end if;
    elsif not found then
    insert into public.employees (
      agency_id,
      email,
      employee_id,
      full_name,
      is_active
    )
    values (
      v_import.agency_id,
      lower(v_row.employee_email),
      v_row.employee_id,
      v_row.employee_name,
      true
    )
    on conflict on constraint employees_agency_id_employee_id_key do update
      set employee_id = excluded.employee_id
    returning id, profile_id, email, is_active, notification_mode, requested_access_mode
      into v_employee;
    end if;

    -- A previously absent employee can be inserted concurrently while the
    -- preflight SELECT sees no row. ON CONFLICT locks the winning row; validate
    -- that returned state too so a concurrent disabled employee cannot publish.
    if v_row.employee_email is not null and lower(v_employee.email) is distinct from lower(v_row.employee_email) then
      raise exception 'L’identité du salarié a changé. Vérifiez le dossier RH.' using errcode = 'PT422';
    end if;
    if not v_employee.is_active and not exists (select 1 from public.employee_employment_lifecycle l where l.employee_id=v_employee.id and l.state='DEPARTED') then
      raise exception 'Un salarié est désactivé. Réactivation RH nécessaire.' using errcode = 'PT409';
    end if;

    select p.id, p.current_version_id
      into v_payslip
    from public.payslips p
    where p.agency_id = v_import.agency_id
      and p.employee_id = v_employee.id
      and p.period_start = v_import.period_start
      and p.period_end = v_import.period_end
    for update;

    if not found then
      insert into public.payslips (
        agency_id,
        employee_id,
        period_end,
        period_start,
        published_by
      )
      values (
        v_import.agency_id,
        v_employee.id,
        v_import.period_end,
        v_import.period_start,
        p_actor_profile_id
      )
      returning id, current_version_id
        into v_payslip;
    end if;

    if v_payslip.current_version_id is not null then
      update public.payslip_versions
      set replaced_at = now()
      where id = v_payslip.current_version_id
        and payslip_id = v_payslip.id
        and replaced_at is null;
    end if;

    select coalesce(max(pv.version_number), 0) + 1
      into v_version_number
    from public.payslip_versions pv
    where pv.payslip_id = v_payslip.id;

    insert into public.payslip_versions (
      agency_id,
      import_id,
      pay_items,
      payslip_id,
      published_by,
      snapshot_data,
      version_number
    )
    values (
      v_import.agency_id,
      p_import_id,
      coalesce(v_row.pay_items, '[]'::jsonb),
      v_payslip.id,
      p_actor_profile_id,
      v_row.normalized_data,
      v_version_number
    )
    returning id
      into v_version_id;

    update public.payslips
    set current_version_id = v_version_id,
        published_at = now(),
        published_by = p_actor_profile_id
    where public.payslips.id = v_payslip.id
      and public.payslips.agency_id = v_import.agency_id;

    if v_employee.notification_mode='EMAIL' and v_employee.email is not null then
    insert into public.notifications (
      payroll_import_id,
      notification_type,
      recipient_email,
      recipient_profile_id,
      resource_id,
      resource_type,
      status
    )
    values (
      p_import_id,
      'PAYSLIP_PUBLISHED',
      lower(v_employee.email),
      v_employee.profile_id,
      v_payslip.id,
      'payslip',
      'PENDING'
    );

    end if;
    v_published_count := v_published_count + 1;
  end loop;

  -- A previously absent archive could have been inserted after the initial
  -- approval check. Recheck once under the row locks or roll back the whole run.
  if v_has_archive and not private.payroll_departure_approved(p_import_id) then
    raise exception 'Validation RH nécessaire pour les salariés partis et cette version de paie.' using errcode='PT428';
  end if;

  update public.payroll_imports
  set status = 'PUBLISHED'::public.import_status
  where public.payroll_imports.id = p_import_id
    and public.payroll_imports.agency_id = v_import.agency_id
    and public.payroll_imports.status = 'READY_FOR_PREVIEW'::public.import_status;

  return query
  select v_import.id,
         v_import.agency_id,
         v_import.period_start,
         v_import.period_end,
         v_published_count,
         'PUBLISHED'::public.import_status;
exception when unique_violation then
  -- A competing publication may claim the same email after the preflight read.
  raise exception 'Conflit de matricule ou d’email. Vérifiez les dossiers RH avant de réimporter.' using errcode = 'PT422';
end;
$$;

-- Payroll archives are not ordinary HR files awaiting completion.
create or replace function public.hr_employee_directory(
  p_agency_id uuid default null, p_search text default null, p_site_id uuid default null, p_department_id uuid default null,
  p_status public.hr_employee_status default null, p_employee_id uuid default null, p_limit integer default 25, p_offset integer default 0)
returns table(employee_id uuid, agency_id uuid, matricule text, full_name text, has_record boolean, job_title text,
  department_id uuid, department_name text, site_id uuid, site_name text, team_id uuid, team_name text, manager_profile_id uuid, manager_name text,
  status public.hr_employee_status, contract_type public.hr_contract_type, contract_start date, contract_end date, revision integer, total_count bigint)
language plpgsql stable security definer set search_path = pg_catalog as $fn$
#variable_conflict use_column
declare v_profile uuid := private.current_profile_id(); v_role public.app_role; v_search text;
begin
  if v_profile is null then return; end if;
  select p.role into v_role from public.profiles p where p.id = v_profile;
  if v_role is null or v_role = 'agency_manager' then return; end if;
  v_search := nullif(btrim(left(p_search, 160)), '');
  v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  return query
  select e.id, e.agency_id, e.employee_id, e.full_name, r.employee_id is not null, r.job_title,
    r.department_id, d.name, r.site_id, s.name, r.team_id, t.name, r.manager_profile_id, m.full_name,
    r.status, r.contract_type, r.contract_start, r.contract_end, r.revision, count(*) over ()
  from public.employees e
  left join public.employee_hr_records r on r.employee_id = e.id
  left join public.hr_departments d on d.id = r.department_id
  left join public.hr_sites s on s.id = r.site_id
  left join public.hr_teams t on t.id = r.team_id
  left join public.profiles m on m.id = r.manager_profile_id
  where e.requested_access_mode <> 'NONE'
    and (p_agency_id is null or e.agency_id = p_agency_id)
    and (p_employee_id is null or e.id = p_employee_id)
    and (p_site_id is null or r.site_id = p_site_id)
    and (p_department_id is null or r.department_id = p_department_id)
    and (p_status is null or r.status = p_status)
    and (v_search is null or e.full_name ilike '%' || v_search || '%' or e.employee_id ilike '%' || v_search || '%')
    and case
      when v_role in ('hr_central', 'super_admin') then true
      when v_role = 'employee' then e.profile_id = v_profile and private.employee_access_active(e.id)
      when v_role in ('team_manager', 'client_viewer') then r.employee_id is not null and private.hr_profile_scope_allows(v_profile, e.agency_id, r.department_id, r.site_id)
      else false
    end
  order by e.full_name, e.id
  limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0);
end $fn$;

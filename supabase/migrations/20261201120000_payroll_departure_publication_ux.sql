-- Departed-employee payroll validation, duplicate imports and departed email delivery.
--
-- 1. HR approval is bound to the departed lines only (row content + departed
--    employment state), so unrelated changes on colleagues no longer void it.
-- 2. A missing approval raises its own code (PT428) instead of the stale-review code.
-- 3. Pending imports can be cancelled, and publishing supersedes the other pending
--    imports of the same agency and period (status SUPERSEDED + reason).
-- 4. HR can list the imports waiting for their validation.
-- 5. A departed employee without an activated account is never emailed a link
--    to a space they cannot open.

alter table public.payroll_imports
  add column superseded_reason text,
  add column superseded_at timestamptz,
  add column superseded_by uuid references public.profiles(id) on delete set null,
  add constraint payroll_imports_superseded_reason_check
    check (superseded_reason is null or (superseded_reason in ('REPLACED', 'CANCELLED') and status = 'SUPERSEDED'));
create index payroll_imports_superseded_by_idx on public.payroll_imports(superseded_by) where superseded_by is not null;

alter table public.payroll_departure_approvals add column departure_fingerprint text;

-- Departed lines only: their full row snapshots and the departed employment state.
create function private.payroll_departure_fingerprint(p_import_id uuid) returns text
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  select md5(coalesce((
    select jsonb_agg(jsonb_build_object('row', to_jsonb(r), 'employee', e.id, 'lifecycleRevision', l.revision, 'departedOn', l.departed_on) order by r.id)::text
    from public.payroll_import_rows r
    join public.employees e on e.agency_id = r.agency_id and e.employee_id = r.employee_id
    join public.employee_employment_lifecycle l on l.employee_id = e.id and l.state = 'DEPARTED'
    where r.import_id = p_import_id
  ), '[]'))
$$;

create function private.payroll_departure_required(p_import_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.payroll_import_rows r
    join public.employees e on e.agency_id = r.agency_id and e.employee_id = r.employee_id
    join public.employee_employment_lifecycle l on l.employee_id = e.id
    where r.import_id = p_import_id and l.state = 'DEPARTED')
$$;

create function private.payroll_departure_approved(p_import_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not private.payroll_departure_required(p_import_id) or exists(
    select 1 from public.payroll_departure_approvals a
    where a.import_id = p_import_id and a.departure_fingerprint = private.payroll_departure_fingerprint(p_import_id))
$$;
revoke all on function private.payroll_departure_fingerprint(uuid), private.payroll_departure_required(uuid), private.payroll_departure_approved(uuid) from public, anon, authenticated;

-- Same identity checks and fingerprint as before; adds the departure context the
-- manager and HR screens need (dates, approval state, other imports of the period).
create or replace function public.review_payroll_import(p_import_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' set timezone='UTC' as $$
declare a uuid;
begin
 select agency_id into a from public.payroll_imports where id=p_import_id and created_at+interval '1 year'>now();
 if a is null then return null; end if;
 if coalesce(current_setting('role',true),'')<>'service_role' and coalesce(auth.jwt()->>'role','')<>'service_role' and not (session_user='postgres' and coalesce(current_setting('role',true),'none') in ('none','postgres')) and not private.agency_can_read(a) then raise exception 'forbidden' using errcode='42501'; end if;
 if exists(select 1 from public.payroll_import_rows r join public.employees e on e.agency_id=r.agency_id where r.import_id=p_import_id and ((e.employee_id=r.employee_id and r.employee_email is not null and lower(e.email) is distinct from lower(r.employee_email)) or (e.employee_id<>r.employee_id and lower(e.email)=lower(r.employee_email)))) then raise exception 'Conflit d’identité. Vérifiez le dossier salarié.' using errcode='PT422'; end if;
 return (select jsonb_build_object(
 'fingerprint', md5(to_jsonb(pi)::text || coalesce((select jsonb_agg(to_jsonb(r) order by r.id)::text from public.payroll_import_rows r where r.import_id=pi.id),'[]') || coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'revision',e.revision,'requestedAccessMode',e.requested_access_mode,'notificationMode',e.notification_mode,'lifecycleRevision',l.revision,'state',l.state) order by e.id)::text from public.payroll_import_rows r join public.employees e on e.agency_id=r.agency_id and e.employee_id=r.employee_id left join public.employee_employment_lifecycle l on l.employee_id=e.id where r.import_id=pi.id),'[]')),
 'recipients', coalesce((select jsonb_agg(jsonb_build_object('employeeId',r.employee_id,'employeeName',r.employee_name,'email',coalesce(r.employee_email,e.email),'notificationMode',coalesce(e.notification_mode,'EMAIL'),'departed',coalesce(l.state='DEPARTED',false),'departedOn',l.departed_on,'lifecycleState',l.state,'hasAccount',e.profile_id is not null,'nameDiffers',e.full_name is not null and e.full_name<>r.employee_name) order by r.employee_name,r.id) from public.payroll_import_rows r left join public.employees e on e.agency_id=r.agency_id and e.employee_id=r.employee_id left join public.employee_employment_lifecycle l on l.employee_id=e.id where r.import_id=pi.id),'[]'::jsonb),
 'departureApproval', jsonb_build_object(
   'required', private.payroll_departure_required(pi.id),
   'approved', private.payroll_departure_required(pi.id) and private.payroll_departure_approved(pi.id),
   'approvedAt', (select d.approved_at from public.payroll_departure_approvals d where d.import_id=pi.id and d.departure_fingerprint=private.payroll_departure_fingerprint(pi.id)),
   'approvedByName', (select p.full_name from public.payroll_departure_approvals d join public.profiles p on p.id=d.approved_by where d.import_id=pi.id and d.departure_fingerprint=private.payroll_departure_fingerprint(pi.id))),
 'period', jsonb_build_object(
   'publishedImportCount', (select count(*) from public.payroll_imports o where o.agency_id=pi.agency_id and o.id<>pi.id and o.period_start=pi.period_start and o.period_end=pi.period_end and o.status='PUBLISHED'),
   'pendingImportCount', (select count(*) from public.payroll_imports o where o.agency_id=pi.agency_id and o.id<>pi.id and o.period_start=pi.period_start and o.period_end=pi.period_end and o.status in ('UPLOADED','NEEDS_MAPPING','READY_FOR_PREVIEW') and o.created_at+interval '1 year'>now())))
 from public.payroll_imports pi where pi.id=p_import_id);
end;
$$;

create or replace function public.approve_departed_payroll(p_actor_id uuid,p_import_id uuid,p_fingerprint text)
returns void language plpgsql security definer set search_path='' as $$
declare a uuid; actual text;
begin
 select agency_id into a from public.payroll_imports where id=p_import_id and status='READY_FOR_PREVIEW' and created_at+interval '1 year'>now() for update;
 if a is null then raise exception 'not_found' using errcode='P0002'; end if;
 perform private.agency_require_actor(p_actor_id,a);
 if not exists(select 1 from public.profiles where id=p_actor_id and role in ('hr_central','super_admin') and is_active) then raise exception 'forbidden' using errcode='42501'; end if;
 perform 1 from public.employees e join public.payroll_import_rows r on r.agency_id=e.agency_id and r.employee_id=e.employee_id where r.import_id=p_import_id order by e.id for update of e;
 perform 1 from public.employee_employment_lifecycle l join public.employees e on e.id=l.employee_id join public.payroll_import_rows r on r.agency_id=e.agency_id and r.employee_id=e.employee_id where r.import_id=p_import_id order by e.id for update of l;
 if not private.payroll_departure_required(p_import_id) then raise exception 'no_departed_employee' using errcode='PT410'; end if;
 actual:=public.review_payroll_import(p_import_id)->>'fingerprint';
 if actual is null or actual is distinct from p_fingerprint then raise exception 'stale_review' using errcode='PT409'; end if;
 insert into public.payroll_departure_approvals(import_id,fingerprint,departure_fingerprint,approved_by)
 values(p_import_id,actual,private.payroll_departure_fingerprint(p_import_id),p_actor_id)
 on conflict(import_id) do update set fingerprint=excluded.fingerprint,departure_fingerprint=excluded.departure_fingerprint,approved_by=excluded.approved_by,approved_at=now();
 perform private.agency_employee_event(p_actor_id,e.id,'payroll.departure_approved') from public.employees e join public.employee_employment_lifecycle l on l.employee_id=e.id join public.payroll_import_rows r on r.agency_id=e.agency_id and r.employee_id=e.employee_id where r.import_id=p_import_id and l.state='DEPARTED';
end; $$;
revoke all on function public.approve_departed_payroll(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.approve_departed_payroll(uuid,uuid,text) to service_role;

-- Unchanged except the departed check (dedicated PT428, departure-scoped approval).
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

    if v_row.employee_email is null and not exists(select 1 from public.employees e where e.agency_id=v_import.agency_id and e.employee_id=v_row.employee_id and e.requested_access_mode='ASSISTED_PASSWORD' and e.notification_mode='MANUAL') then
      raise exception 'Dossier accompagné introuvable ou mode incompatible.' using errcode='PT422';
    end if;
    -- Do not attempt a nullable-email INSERT for an existing manual dossier: CHECK
    -- constraints are evaluated before ON CONFLICT. Lock and reuse its UUID.
    select e.id,e.profile_id,e.email,e.is_active,e.notification_mode,e.requested_access_mode into v_employee
    from public.employees e where e.agency_id=v_import.agency_id and e.employee_id=v_row.employee_id for update;
    if not found then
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

-- Publishing one import of a period retires the other pending imports of that period.
create or replace function public.publish_payroll_import_reviewed(p_import_id uuid, p_actor_profile_id uuid, p_actor_agency_id uuid, p_fingerprint text)
returns table (import_id uuid, agency_id uuid, period_start date, period_end date, published_count integer, status public.import_status)
language plpgsql security invoker set search_path = '' set timezone = 'UTC' as $$
declare v_import record;
begin
  perform 1 from public.profiles p join public.agency_memberships m on m.profile_id = p.id
    where p.id = p_actor_profile_id and p.is_active and p.role = 'agency_manager' and m.agency_id = p_actor_agency_id for share of p, m;
  if not found then raise exception 'Action non autorisee.' using errcode = '42501'; end if;
  select pi.agency_id, pi.period_start, pi.period_end into v_import from public.payroll_imports pi where pi.id = p_import_id for update;
  perform 1 from public.employees e join public.payroll_import_rows r on r.agency_id = e.agency_id and r.employee_id = e.employee_id where r.import_id = p_import_id for update of e;
  perform 1 from public.agencies where id = p_actor_agency_id and is_active for share;
  if not found then
    raise exception 'Action non autorisee.' using errcode = '42501';
  end if;
  perform 1 from public.employee_employment_lifecycle l join public.employees e on e.id=l.employee_id join public.payroll_import_rows r on r.agency_id=e.agency_id and r.employee_id=e.employee_id where r.import_id=p_import_id order by e.id for update of l;
  if p_fingerprint is null or p_fingerprint is distinct from public.review_payroll_import(p_import_id)->>'fingerprint' then
    raise exception 'La revue est périmée. Rechargez les destinataires.' using errcode = 'PT409';
  end if;
  return query select * from public.publish_payroll_import(p_import_id, p_actor_profile_id, p_actor_agency_id);
  update public.payroll_imports o
     set status = 'SUPERSEDED', superseded_reason = 'REPLACED', superseded_at = now(), superseded_by = p_actor_profile_id
   where o.agency_id = v_import.agency_id and o.id <> p_import_id
     and o.period_start = v_import.period_start and o.period_end = v_import.period_end
     and o.status in ('UPLOADED', 'NEEDS_MAPPING', 'READY_FOR_PREVIEW');
end;
$$;
revoke all on function public.publish_payroll_import_reviewed(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.publish_payroll_import_reviewed(uuid, uuid, uuid, text) to service_role;

-- A manager of the agency (or HR) withdraws an unpublished import.
create function public.cancel_payroll_import(p_actor_id uuid, p_import_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_agency uuid; v_status public.import_status;
begin
  select pi.agency_id, pi.status into v_agency, v_status from public.payroll_imports pi where pi.id = p_import_id and pi.created_at + interval '1 year' > now() for update;
  if v_agency is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.agency_require_actor(p_actor_id, v_agency);
  if v_status not in ('UPLOADED', 'NEEDS_MAPPING', 'READY_FOR_PREVIEW') then raise exception 'not_cancellable' using errcode = 'PT409'; end if;
  update public.payroll_imports set status = 'SUPERSEDED', superseded_reason = 'CANCELLED', superseded_at = now(), superseded_by = p_actor_id where id = p_import_id;
end;
$$;
revoke all on function public.cancel_payroll_import(uuid, uuid) from public, anon, authenticated;
grant execute on function public.cancel_payroll_import(uuid, uuid) to service_role;

-- Imports waiting for an HR departure validation, for the signed-in HR user.
create function public.hr_pending_departure_approvals()
returns table (import_id uuid, agency_id uuid, agency_name text, source_filename text, period_start date, period_end date, departed_count integer, created_at timestamptz)
language plpgsql stable security definer set search_path = '' set timezone = 'UTC' as $$
begin
  if not exists(select 1 from public.profiles p where p.id = private.current_profile_id() and p.is_active and p.role in ('hr_central', 'super_admin')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
  select pi.id, pi.agency_id, a.name, pi.source_filename, pi.period_start, pi.period_end,
         (select count(*)::integer from public.payroll_import_rows r join public.employees e on e.agency_id = r.agency_id and e.employee_id = r.employee_id join public.employee_employment_lifecycle l on l.employee_id = e.id where r.import_id = pi.id and l.state = 'DEPARTED'),
         pi.created_at
  from public.payroll_imports pi
  join public.agencies a on a.id = pi.agency_id and a.is_active
  where pi.status = 'READY_FOR_PREVIEW' and pi.created_at + interval '1 year' > now()
    and private.payroll_departure_required(pi.id) and not private.payroll_departure_approved(pi.id)
  order by pi.created_at;
end;
$$;
revoke all on function public.hr_pending_departure_approvals() from public, anon;
grant execute on function public.hr_pending_departure_approvals() to authenticated, service_role;

-- Departed employees are only emailed when they already have an activated account.
create or replace function public.payroll_email_delivery_allowed(p_agency_id uuid,p_email text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare e public.employees; p public.profiles; departed boolean;
begin
 select * into e from public.employees where agency_id=p_agency_id and email=lower(p_email);
 if not found or e.notification_mode<>'EMAIL' or e.email is null then return false; end if;
 departed := exists(select 1 from public.employee_employment_lifecycle l where l.employee_id=e.id and l.state='DEPARTED');
 if not departed and not exists(select 1 from public.agency_employee_change_requests q where q.employee_id=e.id and q.kind='EMAIL' and q.status='APPROVED_PENDING_VERIFICATION') then return true; end if;
 if e.profile_id is null then return false; end if;
 select * into p from public.profiles where id=e.profile_id and is_active and role='employee';
 if not found or p.auth_user_id is null then return false; end if;
 return exists(select 1 from auth.users u where u.id=p.auth_user_id and u.email_confirmed_at is not null and lower(u.email)=lower(p_email) and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()));
end; $$;

-- Departed employees without an activated account are journaled as not notified
-- (src/lib/payroll/publish.ts NOTIFICATION_FAILURE_REASONS.departedWithoutAccount):
-- report them apart from genuine delivery failures.
create or replace function public.payroll_publication_summary(p_import_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_agency uuid; v_departed_reason constant text := 'Salarié parti sans compte activé : non notifié.';
begin
 select agency_id into v_agency from public.payroll_imports where id=p_import_id and status in ('PUBLISHED','SUPERSEDED') and created_at+interval '1 year'>now();
 if v_agency is null then return null; end if;
 if not private.agency_can_read(v_agency) then raise exception 'forbidden' using errcode='42501'; end if;
 return jsonb_build_object(
  'publishedCount',(select count(*) from public.payslip_versions v where v.import_id=p_import_id and v.agency_id=v_agency),
  'manualNotificationCount',(select count(*) from public.payroll_import_rows r join public.employees e on e.agency_id=r.agency_id and e.employee_id=r.employee_id where r.import_id=p_import_id and e.notification_mode='MANUAL'),
  'emailAcceptedCount',(select count(*) from public.notifications n where n.notification_type='PAYSLIP_PUBLISHED' and n.resource_type='payslip' and n.status='SENT' and n.payroll_import_id=p_import_id),
  'emailFailedCount',(select count(*) from public.notifications n where n.notification_type='PAYSLIP_PUBLISHED' and n.resource_type='payslip' and n.status='FAILED' and n.payroll_import_id=p_import_id and n.failure_reason is distinct from v_departed_reason),
  'emailPendingCount',(select count(*) from public.notifications n where n.notification_type='PAYSLIP_PUBLISHED' and n.resource_type='payslip' and n.status='PENDING' and n.payroll_import_id=p_import_id),
  'departedWithoutAccountCount',(select count(*) from public.notifications n where n.notification_type='PAYSLIP_PUBLISHED' and n.resource_type='payslip' and n.status='FAILED' and n.payroll_import_id=p_import_id and n.failure_reason=v_departed_reason)
 );
end $$;

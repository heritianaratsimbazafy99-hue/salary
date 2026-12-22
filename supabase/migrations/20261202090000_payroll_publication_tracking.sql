-- Per-recipient follow-up of published payslips for agency managers (own agency)
-- and central HR (all agencies). No Auth, message delivery or production data
-- change happens in this migration.
--
-- Consultation journal: one minimal row per published payslip version, with the
-- first and last time the employee opened it in the application or downloaded its
-- PDF. No pay data, IP address or user agent is stored. Rows disappear with their
-- payslip version (one-year retention purge, docs/operations/payroll-retention.md).
create table private.payslip_views (
  payslip_version_id uuid primary key,
  payslip_id uuid not null,
  agency_id uuid not null,
  employee_id uuid not null,
  first_viewed_at timestamptz not null default now(),
  last_viewed_at timestamptz not null default now(),
  constraint payslip_views_version_fk foreign key (payslip_id, payslip_version_id)
    references public.payslip_versions(payslip_id, id) on delete cascade,
  constraint payslip_views_employee_fk foreign key (employee_id, agency_id)
    references public.employees(id, agency_id) on delete cascade,
  check (last_viewed_at >= first_viewed_at)
);
create index payslip_views_payslip_idx on private.payslip_views(payslip_id, payslip_version_id);
create index payslip_views_employee_idx on private.payslip_views(employee_id, agency_id);
alter table private.payslip_views enable row level security;
revoke all on private.payslip_views from public, anon, authenticated, service_role;

-- Called with the employee's own session when a payslip is opened or its PDF is
-- downloaded. Only the signed-in employee's current, non-expired version is
-- recorded; any other identifier is silently ignored (same answer as unknown).
create function public.record_payslip_view(p_payslip_id uuid)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare v_profile uuid := private.current_profile_id(); v record;
begin
  if v_profile is null or p_payslip_id is null then return false; end if;
  select ps.id, ps.agency_id, ps.employee_id, ps.current_version_id into v
  from public.payslips ps
  join public.employees e on e.id = ps.employee_id and e.agency_id = ps.agency_id
  join public.profiles pr on pr.id = e.profile_id
  where ps.id = p_payslip_id and pr.id = v_profile and pr.is_active and pr.role = 'employee'
    and ps.current_version_id is not null and ps.expires_at > now();
  if not found then return false; end if;
  insert into private.payslip_views(payslip_version_id, payslip_id, agency_id, employee_id)
  values (v.current_version_id, v.id, v.agency_id, v.employee_id)
  on conflict (payslip_version_id) do update set last_viewed_at = now()
  where private.payslip_views.last_viewed_at < now() - interval '1 minute';
  return true;
end $$;
revoke all on function public.record_payslip_view(uuid) from public, anon;
grant execute on function public.record_payslip_view(uuid) to authenticated;

-- One row per payslip version published by an import.
-- * With p_import_id: that import (PUBLISHED or SUPERSEDED), for anyone who can
--   read its agency (agency manager of that agency, central HR, super admin).
-- * Without p_import_id: central HR / super admin only, the current version of
--   each payslip (a partial republication does not hide the other employees),
--   filtered by agency and period, capped at 5 001 rows so the caller can
--   detect truncation.
-- notification_status: SENT, PENDING, FAILED, DEPARTED_NOT_NOTIFIED (departed
-- employee without an activated account, src/lib/payroll/publish.ts
-- NOTIFICATION_FAILURE_REASONS.departedWithoutAccount), MANUAL (informed by the
-- agency) or NONE (no notification journaled). failure_reason is only returned for
-- FAILED rows: PENDING journal markers never leave the database.
-- account_status: ACTIVE (signed in at least once, accepted invitation, or active
-- assisted access), INVITATION_PENDING, DISABLED or NOT_ACTIVATED.
create function public.payroll_publication_tracking(
  p_import_id uuid default null,
  p_agency_id uuid default null,
  p_period_start date default null,
  p_period_end date default null
)
returns table (
  import_id uuid, agency_id uuid, agency_name text, period_start date, period_end date, published_at timestamptz,
  employee_id uuid, matricule text, full_name text, channel text, notification_status text,
  failure_reason text, notified_at timestamptz, account_status text,
  first_viewed_at timestamptz, last_viewed_at timestamptz
)
language plpgsql stable security definer set search_path = '' set timezone = 'UTC' as $$
#variable_conflict use_column
declare
  v_departed_reason constant text := 'Salarié parti sans compte activé : non notifié.';
  v_role public.app_role;
  v_agency uuid;
begin
  select p.role into v_role from public.profiles p where p.id = private.current_profile_id() and p.is_active;
  if v_role is null or v_role not in ('agency_manager', 'hr_central', 'super_admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_import_id is not null then
    select pi.agency_id into v_agency from public.payroll_imports pi
    where pi.id = p_import_id and pi.status in ('PUBLISHED', 'SUPERSEDED')
      and coalesce(pi.published_at, pi.created_at) + interval '1 year' > now();
    if v_agency is null then return; end if;
    if not private.agency_can_read(v_agency) then raise exception 'forbidden' using errcode = '42501'; end if;
    if p_agency_id is not null and p_agency_id <> v_agency then return; end if;
  else
    if v_role not in ('hr_central', 'super_admin') then raise exception 'forbidden' using errcode = '42501'; end if;
    if p_period_start is not null and p_period_end is not null and p_period_end < p_period_start then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
  end if;

  return query
  with scoped as (
    select pi.id, pi.agency_id, a.name, pi.period_start, pi.period_end, pi.published_at
    from public.payroll_imports pi
    join public.agencies a on a.id = pi.agency_id and a.is_active
    where coalesce(pi.published_at, pi.created_at) + interval '1 year' > now()
      and case when p_import_id is not null then pi.id = p_import_id
        else pi.status in ('PUBLISHED', 'SUPERSEDED')
          and (p_agency_id is null or pi.agency_id = p_agency_id)
          and (p_period_start is null or pi.period_start >= p_period_start)
          and (p_period_end is null or pi.period_end <= p_period_end) end
  )
  select s.id, s.agency_id, s.name, s.period_start, s.period_end, s.published_at,
    e.id, e.employee_id, e.full_name,
    case when n.status is not null then 'EMAIL' else e.notification_mode end,
    case
      when n.status is null then case when e.notification_mode = 'MANUAL' then 'MANUAL' else 'NONE' end
      when n.status = 'FAILED' and n.failure_reason = v_departed_reason then 'DEPARTED_NOT_NOTIFIED'
      else n.status::text
    end,
    case when n.status = 'FAILED' and n.failure_reason is distinct from v_departed_reason then n.failure_reason end,
    n.sent_at,
    case
      when pr.id is not null and not pr.is_active then 'DISABLED'
      when pr.id is not null and pr.auth_mode = 'ASSISTED_PASSWORD' then
        case aa.state when 'ACTIVE' then 'ACTIVE' when 'BLOCKED' then 'DISABLED'
          when 'PENDING' then 'INVITATION_PENDING' when 'CONFIGURING' then 'INVITATION_PENDING' else 'NOT_ACTIVATED' end
      when u.last_sign_in_at is not null then 'ACTIVE'
      when exists (select 1 from public.employee_invitations i where i.agency_id = e.agency_id and i.employee_id = e.employee_id
        and i.status = 'ACCEPTED') and pr.id is not null then 'ACTIVE'
      when exists (select 1 from public.employee_invitations i where i.agency_id = e.agency_id and i.employee_id = e.employee_id
        and i.status = 'PENDING' and i.expires_at > now()) then 'INVITATION_PENDING'
      else 'NOT_ACTIVATED'
    end,
    pv.first_viewed_at, pv.last_viewed_at
  from scoped s
  join public.payslip_versions v on v.import_id = s.id and v.agency_id = s.agency_id
    and v.published_at + interval '1 year' > now()
  join public.payslips ps on ps.id = v.payslip_id and ps.agency_id = v.agency_id and ps.expires_at > now()
    and (p_import_id is not null or ps.current_version_id = v.id)
  join public.employees e on e.id = ps.employee_id and e.agency_id = ps.agency_id
  left join public.profiles pr on pr.id = e.profile_id
  left join auth.users u on u.id = pr.auth_user_id and u.deleted_at is null
  left join private.assisted_access_accounts aa on aa.profile_id = pr.id
  left join lateral (
    select nn.status, nn.failure_reason, nn.sent_at from public.notifications nn
    where nn.payroll_import_id = s.id and nn.notification_type = 'PAYSLIP_PUBLISHED'
      and nn.resource_type = 'payslip' and nn.resource_id = ps.id
    order by nn.created_at desc, nn.id desc limit 1
  ) n on true
  left join private.payslip_views pv on pv.payslip_version_id = v.id
  order by s.period_start desc, s.name, e.full_name, e.employee_id, s.id
  limit 5001;
end $$;
revoke all on function public.payroll_publication_tracking(uuid, uuid, date, date) from public, anon;
grant execute on function public.payroll_publication_tracking(uuid, uuid, date, date) to authenticated;

-- Supports the per-import notification lookup above.
create index if not exists notifications_payroll_import_resource_idx
  on public.notifications(payroll_import_id, resource_id) where payroll_import_id is not null;

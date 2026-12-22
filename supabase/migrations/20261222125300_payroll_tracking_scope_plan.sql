-- Keep the authorized imports separate and join versions to payslips before
-- employees. With stale post-import statistics the planner can otherwise join
-- every employee to every version in the agency before checking employee_id.
create or replace function public.payroll_publication_tracking(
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
language plpgsql stable security definer set search_path = '' set timezone = 'UTC'
set join_collapse_limit = 1 as $$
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
  with scoped as materialized (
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

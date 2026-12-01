-- Nullable business email is permitted only for deliberately prepared assisted/manual dossiers.
-- No Auth provisioning or message delivery occurs in this migration.
alter table public.employees
 add column requested_access_mode text not null default 'EMAIL_LINK' check(requested_access_mode in ('EMAIL_LINK','ASSISTED_PASSWORD')),
 add column notification_mode text not null default 'EMAIL' check(notification_mode in ('EMAIL','MANUAL')),
 alter column email drop not null,
 add constraint employees_email_required_for_email_modes check(email is not null or (requested_access_mode='ASSISTED_PASSWORD' and notification_mode='MANUAL')),
 add constraint employees_optional_email_format check(email is null or (length(email)<=254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'));
alter table public.employee_import_rows alter column email drop not null,
 add column requested_access_mode text not null default 'EMAIL_LINK',
 add column notification_mode text not null default 'EMAIL';
alter table public.payroll_import_rows alter column employee_email drop not null;
alter table public.notifications add column payroll_import_id uuid references public.payroll_imports(id) on delete set null;
create index notifications_payroll_import_id on public.notifications(payroll_import_id) where payroll_import_id is not null;
create or replace function public.agency_create_employee(p_actor_id uuid,p_agency_id uuid,p_matricule text,p_email text,p_full_name text,p_requested_access_mode text,p_notification_mode text) returns uuid
language plpgsql security invoker set search_path=pg_catalog as $$
declare a public.profiles; eid uuid;
begin
 -- Match import lock ordering: global profile table before actor row locks.
 lock table public.profiles in share row exclusive mode;
 a:=private.agency_require_actor(p_actor_id,p_agency_id);
 if p_requested_access_mode='ASSISTED_PASSWORD' and not private.assisted_enrollment_enabled(p_agency_id) then raise exception 'assisted_pilot_disabled' using errcode='42501'; end if;
 if p_matricule is null or length(private.canonical_employee_id(p_matricule)) not between 1 and 80 or p_full_name is null or length(btrim(p_full_name)) not between 1 and 160
 or p_requested_access_mode is null or p_requested_access_mode not in ('EMAIL_LINK','ASSISTED_PASSWORD') or p_notification_mode is null or p_notification_mode not in ('EMAIL','MANUAL') or (nullif(btrim(p_email),'') is null and (p_requested_access_mode='EMAIL_LINK' or p_notification_mode='EMAIL')) or (nullif(btrim(p_email),'') is not null and (length(btrim(p_email))>254 or btrim(p_email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')) then raise exception 'invalid_input' using errcode='22023'; end if;
 -- Serialize profile creation checks with imports/provisioning. Existing accounts
 -- require the explicit HR identity workflow; never attach by email here.
 if a.role='agency_manager' and exists(select 1 from public.profiles where email=lower(btrim(p_email))) then
  raise exception 'identity_requires_hr_review' using errcode='PT409';
 end if;
 insert into public.employees(agency_id,employee_id,email,full_name,requested_access_mode,notification_mode) values(p_agency_id,p_matricule,nullif(lower(btrim(p_email)),''),btrim(p_full_name),p_requested_access_mode,p_notification_mode) returning id into eid;
 perform private.agency_employee_event(a.id,eid,'employee.created');
 return eid;
end $$;
revoke all on function public.agency_create_employee(uuid,uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.agency_create_employee(uuid,uuid,text,text,text,text,text) to service_role;
create or replace function public.agency_create_employee(p_actor_id uuid,p_agency_id uuid,p_matricule text,p_email text,p_full_name text) returns uuid language sql security invoker set search_path='' as $$
 select public.agency_create_employee(p_actor_id,p_agency_id,p_matricule,p_email,p_full_name,'EMAIL_LINK','EMAIL')
$$;
create or replace function private.classify_employee_import(p_import_id uuid) returns text
language plpgsql security definer set search_path='' as $$
declare v_agency uuid; v_fingerprint text;
begin
 select agency_id into strict v_agency from public.employee_imports where id=p_import_id;
 update public.employee_import_rows r set classification=case
 when excluded then 'EXCLUDED'
 when jsonb_array_length(issues)>0 or length(matricule) not between 1 and 80 or length(nom_complet) not between 1 and 160 or requested_access_mode not in ('EMAIL_LINK','ASSISTED_PASSWORD') or notification_mode not in ('EMAIL','MANUAL') or (email is null and (requested_access_mode='EMAIL_LINK' or notification_mode='EMAIL')) or length(email)>254 or email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then 'INVALID'
 when exists(select 1 from public.employee_import_rows x where x.import_id=r.import_id and not x.excluded and x.row_number<>r.row_number and (x.matricule=r.matricule or x.email=r.email)) then 'DUPLICATE'
 when exists(select 1 from public.employees e join public.employee_employment_lifecycle l on l.employee_id=e.id where e.agency_id=v_agency and e.employee_id=r.matricule and l.state='DEPARTED') then 'ARCHIVED'
 when exists(select 1 from public.employees e where e.agency_id=v_agency and e.employee_id=r.matricule and not e.is_active) then 'DISABLED'
 when exists(select 1 from public.employees e where e.agency_id=v_agency and e.employee_id=r.matricule and (r.email is null or e.email=r.email) and e.full_name=r.nom_complet and e.requested_access_mode=r.requested_access_mode and e.notification_mode=r.notification_mode) then 'IDENTICAL'
 when exists(select 1 from public.employees e where e.agency_id=v_agency and (e.employee_id=r.matricule or e.email=r.email)) or exists(select 1 from public.profiles p where p.email=r.email) then 'CONFLICT'
 else 'CREATE' end,
 employee_uuid=(select e.id from public.employees e where e.agency_id=v_agency and e.employee_id=r.matricule),
 expected_revision=(select e.revision from public.employees e where e.agency_id=v_agency and e.employee_id=r.matricule),
 expected_lifecycle_revision=(select l.revision from public.employee_employment_lifecycle l join public.employees e on e.id=l.employee_id where e.agency_id=v_agency and e.employee_id=r.matricule)
 where import_id=p_import_id;
 select encode(sha256(convert_to(jsonb_build_array(v_agency,'employee-create-v2',coalesce(jsonb_agg(jsonb_build_array(row_number,matricule,nom_complet,email,requested_access_mode,notification_mode,issues,excluded,classification,employee_uuid,expected_revision,expected_lifecycle_revision) order by row_number),'[]'::jsonb))::text,'UTF8')),'hex')
 into v_fingerprint from public.employee_import_rows where import_id=p_import_id;
 return v_fingerprint;
end $$;
create or replace function public.agency_preview_employee_import(p_actor_id uuid,p_agency_id uuid,p_rows jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_row jsonb; v_hash text; v_matricule text; v_issues jsonb;
begin
 perform private.agency_require_actor(p_actor_id,p_agency_id);
 if p_rows is null or jsonb_typeof(p_rows)<>'array' then raise exception 'invalid_input' using errcode='22023'; end if;
 if jsonb_array_length(p_rows) not between 1 and 1000 then raise exception 'invalid_input' using errcode='22023'; end if;
 insert into public.employee_imports(agency_id,uploaded_by,reviewed_by) values(p_agency_id,p_actor_id,p_actor_id) returning id into v_id;
 for v_row in select value from jsonb_array_elements(p_rows) loop
  if jsonb_typeof(v_row)<>'object' or jsonb_typeof(v_row->'row_number') is distinct from 'number' or jsonb_typeof(v_row->'matricule') is distinct from 'string' or jsonb_typeof(v_row->'nom_complet') is distinct from 'string' or coalesce(jsonb_typeof(v_row->'email'),'null') not in ('string','null') or jsonb_typeof(v_row->'issues') is distinct from 'array' or length(v_row->>'matricule')>200 or length(v_row->>'nom_complet')>512 or length(v_row->>'email')>512 then raise exception 'invalid_input' using errcode='22023'; end if;
  if v_row->>'requested_access_mode'='ASSISTED_PASSWORD' and not private.assisted_enrollment_enabled(p_agency_id) then raise exception 'assisted_pilot_disabled' using errcode='42501'; end if;
  v_issues:=v_row->'issues';
  begin v_matricule:=private.canonical_employee_id(v_row->>'matricule');
  exception when sqlstate '22023' then v_matricule:=v_row->>'matricule'; v_issues:=v_issues || '["Le matricule doit contenir entre 1 et 80 caractères."]'::jsonb; end;
  insert into public.employee_import_rows(import_id,row_number,matricule,nom_complet,email,requested_access_mode,notification_mode,issues)
  values(v_id,(v_row->>'row_number')::integer,v_matricule,btrim(v_row->>'nom_complet'),nullif(lower(btrim(v_row->>'email')),''),coalesce(nullif(v_row->>'requested_access_mode',''),'EMAIL_LINK'),coalesce(nullif(v_row->>'notification_mode',''),'EMAIL'),v_issues);
 end loop;
 v_hash:=private.classify_employee_import(v_id);
 update public.employee_imports set fingerprint=v_hash,status=case when exists(select 1 from public.employee_import_rows where import_id=v_id and classification not in ('CREATE','IDENTICAL','EXCLUDED')) then 'INVALID' else 'READY' end where id=v_id;
 insert into public.agency_employee_events(agency_id,actor_profile_id,actor_role,action,result,employee_import_id)
 select p_agency_id,p_actor_id,p.role,'employee_import.previewed','SUCCESS',v_id from public.profiles p where p.id=p_actor_id;
 return v_id;
end $$;
create or replace function public.agency_commit_employee_import(p_actor_id uuid,p_import_id uuid,p_fingerprint text) returns integer
language plpgsql security definer set search_path='' as $$
declare v_import public.employee_imports; v_hash text; v_row record; v_count integer:=0; v_employee uuid;
begin
 -- Match agency_create_employee before any actor/import/employee row lock.
 -- Re-entrant CREATE calls must never upgrade a weaker profiles table lock.
 lock table public.profiles in share row exclusive mode;
 select * into v_import from public.employee_imports where id=p_import_id;
 if not found then raise exception 'not_found' using errcode='P0002'; end if;
 perform private.agency_require_actor(p_actor_id,v_import.agency_id);
 select * into v_import from public.employee_imports where id=p_import_id for update;
 if v_import.expires_at<=clock_timestamp() then raise exception 'expired' using errcode='PT410'; end if;
 if v_import.fingerprint is distinct from p_fingerprint then raise exception 'stale_review' using errcode='PT409'; end if;
 if v_import.status='COMMITTED' then return v_import.created_count; end if;
 -- Covers absent identities too; concurrent payroll/create/update must finish before revalidation.
 -- Bounded to 1000 rows and no I/O/email inside this transaction.
 lock table public.employees in share row exclusive mode;
 perform e.id from public.employees e where e.agency_id=v_import.agency_id order by e.id for update;
 perform l.employee_id from public.employee_employment_lifecycle l where l.agency_id=v_import.agency_id order by l.employee_id for update;
 v_hash:=private.classify_employee_import(p_import_id);
 if v_hash is distinct from p_fingerprint then raise exception 'stale_review' using errcode='PT409'; end if;
 if exists(select 1 from public.employee_import_rows where import_id=p_import_id and classification not in ('CREATE','IDENTICAL','EXCLUDED')) then raise exception 'invalid_rows' using errcode='22023'; end if;
 for v_row in select * from public.employee_import_rows where import_id=p_import_id and classification='CREATE' order by matricule loop
  v_employee:=public.agency_create_employee(p_actor_id,v_import.agency_id,v_row.matricule,v_row.email,v_row.nom_complet,v_row.requested_access_mode,v_row.notification_mode);
  v_count:=v_count+1;
 end loop;
 insert into public.agency_employee_events(employee_id,agency_id,actor_profile_id,actor_role,action,result,employee_import_id,employee_import_created_count)
 select null,v_import.agency_id,p_actor_id,p.role,'employee_import.committed','SUCCESS',p_import_id,v_count from public.profiles p where p.id=p_actor_id;
 update public.employee_imports set status='COMMITTED',committed_by=p_actor_id,committed_at=clock_timestamp(),created_count=v_count where id=p_import_id;
 return v_count;
end $$;
create or replace function public.hr_create_employee(p_actor_id uuid, p_agency_id uuid, p_matricule text, p_email text, p_full_name text,
  p_job_title text, p_department_id uuid, p_site_id uuid, p_team_id uuid, p_manager_profile_id uuid,
  p_status public.hr_employee_status, p_contract_type public.hr_contract_type, p_contract_start date, p_contract_end date,p_requested_access_mode text,p_notification_mode text)
returns uuid language plpgsql security invoker set search_path = pg_catalog as $$
declare v_actor public.profiles := private.hr_require_hr_actor(p_actor_id); v_id uuid;
begin
 if p_requested_access_mode='ASSISTED_PASSWORD' and not private.assisted_enrollment_enabled(p_agency_id) then raise exception 'assisted_pilot_disabled' using errcode='42501'; end if;
  if p_matricule is null or length(private.canonical_employee_id(p_matricule)) not between 1 and 80 or p_full_name is null or length(btrim(p_full_name)) not between 1 and 160
    or p_requested_access_mode is null or p_requested_access_mode not in ('EMAIL_LINK','ASSISTED_PASSWORD') or p_notification_mode is null or p_notification_mode not in ('EMAIL','MANUAL') or (nullif(btrim(p_email),'') is null and (p_requested_access_mode='EMAIL_LINK' or p_notification_mode='EMAIL')) or (nullif(btrim(p_email),'') is not null and (length(btrim(p_email))>254 or btrim(p_email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  perform 1 from public.agencies where id = p_agency_id and is_active for share;
  if not found then raise exception 'inactive_agency' using errcode = '22023'; end if;
  perform private.hr_validate_record(p_agency_id, p_job_title, p_department_id, p_site_id, p_team_id, p_manager_profile_id, p_status, p_contract_type, p_contract_start, p_contract_end);
  insert into public.employees(agency_id, employee_id, email, full_name, is_active, requested_access_mode, notification_mode)
  values(p_agency_id, btrim(p_matricule), nullif(lower(btrim(p_email)),''), btrim(p_full_name), true, p_requested_access_mode, p_notification_mode) returning id into v_id;
  insert into public.employee_hr_records(employee_id, agency_id, job_title, department_id, site_id, team_id, manager_profile_id, status, contract_type, contract_start, contract_end)
  values(v_id, p_agency_id, btrim(p_job_title), p_department_id, p_site_id, p_team_id, p_manager_profile_id, p_status, p_contract_type, p_contract_start, p_contract_end);
  insert into public.employee_private_details(employee_id, agency_id) values(v_id, p_agency_id);
  insert into public.audit_logs(actor_profile_id, actor_role, agency_id, employee_id, action, resource_type, resource_id, metadata)
  values(v_actor.id, v_actor.role, p_agency_id, v_id, 'hr_employee.created', 'employee', v_id,
    jsonb_build_object('status', p_status, 'contract_type', p_contract_type, 'site_id', p_site_id, 'department_id', p_department_id));
  return v_id;
end $$;
revoke all on function public.hr_create_employee(uuid,uuid,text,text,text,text,uuid,uuid,uuid,uuid,public.hr_employee_status,public.hr_contract_type,date,date,text,text) from public,anon,authenticated;
grant execute on function public.hr_create_employee(uuid,uuid,text,text,text,text,uuid,uuid,uuid,uuid,public.hr_employee_status,public.hr_contract_type,date,date,text,text) to service_role;
create or replace function public.agency_employee_directory(p_agency_id uuid default null,p_search text default null,p_state text default null,p_employee_id uuid default null,p_limit integer default 25,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from (
 select e.id,e.agency_id,e.employee_id as matricule,e.email,e.requested_access_mode,e.notification_mode,e.full_name,e.is_active,e.profile_id is not null as has_access,e.revision,
 l.state,l.revision as lifecycle_revision,l.started_on,l.departed_on,l.departure_reason,o.revision as operational_revision,
 r.employee_id is not null as has_hr_record,o.job_title,o.department_id,d.name as department_name,o.site_id,s.name as site_name,o.team_id,t.name as team_name,
 r.manager_profile_id,m.full_name as manager_name,r.contract_type,r.contract_start,r.contract_end,count(*) over() as total_count
 from public.employees e join public.employee_employment_lifecycle l on l.employee_id=e.id join public.employee_agency_operations o on o.employee_id=e.id
 left join public.employee_hr_records r on r.employee_id=e.id left join public.hr_departments d on d.id=o.department_id
 left join public.hr_sites s on s.id=o.site_id left join public.hr_teams t on t.id=o.team_id left join public.profiles m on m.id=r.manager_profile_id
 where private.agency_can_read(e.agency_id) and (p_agency_id is null or e.agency_id=p_agency_id)
 and (p_employee_id is null or e.id=p_employee_id)
 and (case when p_state is not null then l.state=p_state when p_employee_id is not null then true else l.state<>'DEPARTED' end)
 and (nullif(btrim(p_search),'') is null or strpos(lower(e.full_name),lower(left(btrim(p_search),160)))>0 or strpos(lower(e.employee_id),lower(left(btrim(p_search),160)))>0)
 order by e.full_name,e.id limit least(greatest(coalesce(p_limit,25),1),100) offset greatest(coalesce(p_offset,0),0)) x
$$;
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
 'recipients', coalesce((select jsonb_agg(jsonb_build_object('employeeId',r.employee_id,'employeeName',r.employee_name,'email',coalesce(r.employee_email,e.email),'notificationMode',coalesce(e.notification_mode,'EMAIL'),'departed',coalesce(l.state='DEPARTED',false),'nameDiffers',e.full_name is not null and e.full_name<>r.employee_name) order by r.employee_name,r.id) from public.payroll_import_rows r left join public.employees e on e.agency_id=r.agency_id and e.employee_id=r.employee_id left join public.employee_employment_lifecycle l on l.employee_id=e.id where r.import_id=pi.id),'[]'::jsonb)) from public.payroll_imports pi where pi.id=p_import_id);
end;
$$;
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
  if exists (select 1 from public.employees e join public.employee_employment_lifecycle l on l.employee_id=e.id join public.payroll_import_rows r on r.agency_id=e.agency_id and r.employee_id=e.employee_id where r.import_id=p_import_id and l.state='DEPARTED') and not exists (select 1 from public.payroll_departure_approvals a where a.import_id=p_import_id and a.fingerprint=public.review_payroll_import(p_import_id)->>'fingerprint') then
    raise exception 'Validation RH nécessaire pour les salariés partis et cette version de paie.' using errcode='PT409';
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
create or replace function public.queue_agency_invitations(p_actor_id uuid,p_agency_id uuid,p_employee_ids uuid[],p_operation_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.employees; ids jsonb:='[]'; j uuid;
begin
 perform private.agency_require_actor(p_actor_id,p_agency_id);
 if p_operation_id is null or cardinality(p_employee_ids) not between 1 and 500 then raise exception 'invalid_input' using errcode='22023'; end if;
 for e in select * from public.employees where id=any(p_employee_ids) order by id for update loop
  if e.agency_id<>p_agency_id then raise exception 'forbidden' using errcode='42501'; end if;
  if exists(select 1 from public.agency_employee_change_requests q where q.employee_id=e.id and q.kind='EMAIL' and q.status='APPROVED_PENDING_VERIFICATION') or e.requested_access_mode<>'EMAIL_LINK' or e.notification_mode<>'EMAIL' or e.email is null or not e.is_active or e.profile_id is not null or exists(select 1 from public.employee_employment_lifecycle l where l.employee_id=e.id and l.state='DEPARTED') then continue; end if;
  select id into j from public.agency_invitation_jobs where operation_id=p_operation_id and employee_id=e.id;
  if j is null then
   if exists(select 1 from public.agency_invitation_jobs where employee_id=e.id and created_at>now()-interval '60 seconds') then continue; end if;
   insert into public.agency_invitation_jobs(employee_id,actor_id,operation_id) values(e.id,p_actor_id,p_operation_id) returning id into j;
   perform private.agency_employee_event(p_actor_id,e.id,'employee.invitation_requested');
  end if;
  ids:=ids||jsonb_build_array(j);
 end loop;
 if (select count(distinct x) from unnest(p_employee_ids) x)<>(select count(*) from public.employees where id=any(p_employee_ids)) then raise exception 'not_found' using errcode='P0002'; end if;
 return ids;
end; $$;
create or replace function public.claim_agency_invitation(p_job_id uuid,p_token_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j public.agency_invitation_jobs; e public.employees;
begin
 select * into j from public.agency_invitation_jobs where id=p_job_id;
 if not found then return null; end if;
 select * into e from public.employees where id=j.employee_id;
 perform private.agency_require_actor(j.actor_id,e.agency_id);
 select * into e from public.employees where id=j.employee_id for update;
 select * into j from public.agency_invitation_jobs where id=p_job_id for update;
 if j.status in ('SENT','SKIPPED') or j.expires_at<=now() or j.attempts>=10 or (j.attempts>0 and j.first_attempt_at<now()-interval '23 hours') or (j.status='SENDING' and j.lease_until>now()) then return null; end if;
 if exists(select 1 from public.agency_employee_change_requests q where q.employee_id=e.id and q.kind='EMAIL' and q.status='APPROVED_PENDING_VERIFICATION') or e.requested_access_mode<>'EMAIL_LINK' or e.notification_mode<>'EMAIL' or e.email is null or not e.is_active or e.profile_id is not null or exists(select 1 from public.employee_employment_lifecycle l where l.employee_id=e.id and l.state='DEPARTED') then
  update public.agency_invitation_jobs set status='SKIPPED' where id=j.id; return null;
 end if;
 if p_token_hash !~ '^[a-f0-9]{64}$' then raise exception 'invalid_input'; end if;
 -- No token replacement after another newer explicit invitation.
 if exists(select 1 from public.agency_invitation_jobs n where n.employee_id=e.id and n.created_at>j.created_at) then
  update public.agency_invitation_jobs set status='SKIPPED' where id=j.id; return null;
 end if;
 insert into public.employee_invitations(agency_id,employee_id,email,full_name,invited_by,token_hash,expires_at,status)
 values(e.agency_id,e.employee_id,e.email,e.full_name,j.actor_id,p_token_hash,j.expires_at,'PENDING')
 on conflict(agency_id,employee_id,status) do update set email=excluded.email,full_name=excluded.full_name,invited_by=excluded.invited_by,token_hash=excluded.token_hash,expires_at=excluded.expires_at,updated_at=now();
 update public.agency_invitation_jobs set status='SENDING',attempts=attempts+1,first_attempt_at=coalesce(first_attempt_at,now()),lease_until=now()+interval '5 minutes' where id=j.id;
 return jsonb_build_object('email',e.email,'fullName',e.full_name);
end; $$;

create or replace function private.employee_identity_revision() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if row(new.agency_id,new.profile_id,new.employee_id,new.email,new.full_name,new.is_active,new.requested_access_mode,new.notification_mode) is distinct from
    row(old.agency_id,old.profile_id,old.employee_id,old.email,old.full_name,old.is_active,old.requested_access_mode,old.notification_mode) then
   new.revision := old.revision + 1;
 else new.revision := old.revision; end if;
 return new;
end $$;

-- Aggregate publication outcome; scoped by the same live agency read permission.
-- PENDING is never treated as delivered. MANUAL describes work for the operator.
create or replace function public.payroll_publication_summary(p_import_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_agency uuid;
begin
 select agency_id into v_agency from public.payroll_imports where id=p_import_id and status in ('PUBLISHED','SUPERSEDED') and created_at+interval '1 year'>now();
 if v_agency is null then return null; end if;
 if not private.agency_can_read(v_agency) then raise exception 'forbidden' using errcode='42501'; end if;
 return jsonb_build_object(
  'publishedCount',(select count(*) from public.payslip_versions v where v.import_id=p_import_id and v.agency_id=v_agency),
  'manualNotificationCount',(select count(*) from public.payroll_import_rows r join public.employees e on e.agency_id=r.agency_id and e.employee_id=r.employee_id where r.import_id=p_import_id and e.notification_mode='MANUAL'),
  'emailAcceptedCount',(select count(*) from public.notifications n where n.notification_type='PAYSLIP_PUBLISHED' and n.resource_type='payslip' and n.status='SENT' and n.payroll_import_id=p_import_id),
  'emailFailedCount',(select count(*) from public.notifications n where n.notification_type='PAYSLIP_PUBLISHED' and n.resource_type='payslip' and n.status='FAILED' and n.payroll_import_id=p_import_id),
  'emailPendingCount',(select count(*) from public.notifications n where n.notification_type='PAYSLIP_PUBLISHED' and n.resource_type='payslip' and n.status='PENDING' and n.payroll_import_id=p_import_id)
 );
end $$;
revoke all on function public.payroll_publication_summary(uuid) from public,anon;
grant execute on function public.payroll_publication_summary(uuid) to authenticated;

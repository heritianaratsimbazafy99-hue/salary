-- Native Supabase phone/password access. No credential is stored here.
alter table public.profiles alter column email drop not null;
alter table public.profiles add column auth_mode text not null default 'EMAIL_LINK'
 check(auth_mode in ('EMAIL_LINK','ASSISTED_PASSWORD'));
alter table public.profiles add constraint profiles_access_email_required
 check ((auth_mode='ASSISTED_PASSWORD' and role='employee') or email is not null);
alter table public.profiles add constraint profiles_assisted_employee_only
 check(auth_mode<>'ASSISTED_PASSWORD' or role='employee');

create table private.assisted_access_settings (
 singleton boolean primary key default true check(singleton),
 enrollment_enabled boolean not null default false,
 agency_ids uuid[] not null default '{}'::uuid[]
);
insert into private.assisted_access_settings(singleton) values(true);
alter table private.assisted_access_settings enable row level security;
revoke all on private.assisted_access_settings from public,anon,authenticated,service_role;
create function private.assisted_enrollment_enabled(p_agency_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select coalesce((select enrollment_enabled and p_agency_id=any(agency_ids) from private.assisted_access_settings where singleton),false)
$$;
create function public.assisted_access_enrollment_enabled(p_actor_id uuid,p_agency_id uuid) returns boolean
language plpgsql volatile security definer set search_path=pg_catalog as $$
begin
 perform private.agency_require_actor(p_actor_id,p_agency_id);
 return private.assisted_enrollment_enabled(p_agency_id);
end $$;

create table private.assisted_access_accounts (
 profile_id uuid primary key references public.profiles(id) on delete cascade,
 auth_user_id uuid not null unique,
 login_identifier text not null unique check(login_identifier ~ '^MP-[A-F0-9]{16}$'),
 phone text not null unique check(phone ~ '^\+[1-9][0-9]{7,14}$'),
 state text not null check(state in ('PENDING','CONFIGURING','ACTIVE','BLOCKED')),
 revision integer not null default 1 check(revision>0),
 verified_by uuid not null references public.profiles(id), verified_at timestamptz not null default now(),
 verification_method text not null check(length(btrim(verification_method)) between 3 and 120),
 sessions_valid_after timestamptz not null default clock_timestamp(),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table private.assisted_access_tickets (
 id uuid primary key default gen_random_uuid(), profile_id uuid not null references private.assisted_access_accounts(profile_id) on delete cascade,
 employee_id uuid not null references public.employees(id), ticket_hash text not null unique check(ticket_hash ~ '^[a-f0-9]{64}$'),
 purpose text not null check(purpose in ('ACTIVATION','RECOVERY','PHONE_CHANGE')),
 target_revision integer not null, expires_at timestamptz not null, consumed_at timestamptz, revoked_at timestamptz,
 issued_by uuid not null references public.profiles(id), created_at timestamptz not null default now()
);
create unique index assisted_access_one_ticket on private.assisted_access_tickets(profile_id) where consumed_at is null and revoked_at is null;
create table private.assisted_access_attempts (
 id uuid primary key default gen_random_uuid(), profile_id uuid not null references private.assisted_access_accounts(profile_id) on delete cascade,
 ticket_id uuid not null unique references private.assisted_access_tickets(id), target_revision integer not null,
 state text not null check(state in ('RUNNING','SUCCEEDED','FAILED','INDETERMINATE')),
 password_mutation_xid xid8, marker_mutation_xid xid8,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table private.assisted_access_recovery_requests (
 id uuid primary key default gen_random_uuid(), employee_id uuid not null references public.employees(id),
 agency_id uuid not null references public.agencies(id), requested_by uuid not null references public.profiles(id),
 reason text not null check(length(btrim(reason)) between 3 and 300), status text not null default 'OPEN' check(status in ('OPEN','RESOLVED')),
 created_at timestamptz not null default now(), resolved_at timestamptz
);
create unique index assisted_access_one_request on private.assisted_access_recovery_requests(employee_id) where status='OPEN';
create table private.assisted_access_rate_limits (
 key text primary key, window_start timestamptz not null, attempts integer not null check(attempts>0)
);
alter table private.assisted_access_accounts enable row level security;
alter table private.assisted_access_tickets enable row level security;
alter table private.assisted_access_attempts enable row level security;
alter table private.assisted_access_recovery_requests enable row level security;
alter table private.assisted_access_rate_limits enable row level security;
revoke all on private.assisted_access_accounts,private.assisted_access_tickets,private.assisted_access_attempts,private.assisted_access_recovery_requests,private.assisted_access_rate_limits from public,anon,authenticated,service_role;

-- Called with a cryptographically verified JWT's subject/session_id by service
-- routes. Neither parameter is supplied by an untrusted form.
create function private.assisted_session_allowed(p_auth_user_id uuid,p_session_id uuid) returns boolean
language plpgsql stable security definer set search_path=pg_catalog as $$
declare a private.assisted_access_accounts; p public.profiles;
begin
 select * into p from public.profiles where auth_user_id=p_auth_user_id;
 if found and p.auth_mode='ASSISTED_PASSWORD' then
  if not p.is_active or p.role<>'employee' then return false; end if;
  select * into a from private.assisted_access_accounts where profile_id=p.id;
  return found and a.state='ACTIVE' and a.auth_user_id=p_auth_user_id
   and exists(select 1 from auth.sessions s where s.id=p_session_id and s.user_id=p_auth_user_id and s.created_at>=a.sessions_valid_after)
   and exists(select 1 from auth.users u where u.id=p_auth_user_id and '+'||ltrim(u.phone,'+')=a.phone and u.phone_confirmed_at is not null)
   and exists(select 1 from public.employees e join public.agencies ag on ag.id=e.agency_id and ag.is_active
      where e.profile_id=p.id and e.is_active and not exists(select 1 from public.employee_employment_lifecycle l where l.employee_id=e.id and l.state='DEPARTED'));
 end if;
 -- A provisioned user without a finalized profile is also blocked.
 if exists(select 1 from private.assisted_access_accounts where auth_user_id=p_auth_user_id) then return false; end if;
 return true;
end $$;
create function public.assisted_access_session_allowed(p_auth_user_id uuid,p_session_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$ select private.assisted_session_allowed(p_auth_user_id,p_session_id) $$;
create function private.assisted_request_allowed() returns boolean
language plpgsql stable security definer set search_path=pg_catalog as $$
declare sid uuid;
begin
 begin sid:=nullif(auth.jwt()->>'session_id','')::uuid; exception when invalid_text_representation then return false; end;
 return private.assisted_session_allowed((select auth.uid()),sid);
end $$;

-- Every existing exposed table gets a restrictive gate, including policies that
-- happen to use auth.uid directly. Legacy email and administrative accounts pass.
do $$ declare r record; begin
 for r in select schemaname,tablename from pg_tables where schemaname='public' and rowsecurity loop
  execute format('create policy assisted_session_gate on %I.%I as restrictive for all to authenticated using ((select private.assisted_request_allowed())) with check ((select private.assisted_request_allowed()))',r.schemaname,r.tablename);
 end loop;
end $$;
create policy assisted_session_gate on storage.objects as restrictive for all to authenticated
 using ((select private.assisted_request_allowed())) with check ((select private.assisted_request_allowed()));

-- Preserve existing role/lifecycle checks and add the same gate to definer RPCs
-- which derive their actor from current_profile_id().
create or replace function private.current_profile_id() returns uuid
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if not private.assisted_request_allowed() then return null; end if;
 return (select p.id from public.profiles p where p.auth_user_id=(select auth.uid()) and p.is_active
 and (p.role<>'employee' or not exists(select 1 from public.employees e where e.profile_id=p.id) or exists(select 1 from public.employees e join public.agencies a on a.id=e.agency_id where e.profile_id=p.id and e.is_active and a.is_active))
 and (p.role<>'agency_manager' or exists(select 1 from public.agency_memberships m join public.agencies a on a.id=m.agency_id where m.profile_id=p.id and a.is_active))
 and (p.role not in ('team_manager','client_viewer') or exists(select 1 from public.hr_scopes s join public.agencies a on a.id=s.agency_id where s.profile_id=p.id and a.is_active)));
end $$;

create function private.assisted_require_operator(p_actor_id uuid,p_employee_id uuid,p_hr_only boolean default false) returns public.employees
language plpgsql security definer set search_path=pg_catalog as $$
declare e public.employees; a public.profiles;
begin
 select * into e from public.employees where id=p_employee_id for update;
 if not found then raise exception 'unavailable' using errcode='42501'; end if;
 a:=private.agency_require_actor(p_actor_id,e.agency_id);
 if p_hr_only and a.role not in ('hr_central','super_admin') then raise exception 'forbidden' using errcode='42501'; end if;
 return e;
end $$;
create function private.assisted_audit(p_actor_id uuid,p_employee_id uuid,p_action text,p_reason text,p_revision integer) returns void
language sql security definer set search_path=pg_catalog as $$
 insert into public.audit_logs(actor_profile_id,actor_role,agency_id,employee_id,action,resource_type,resource_id,metadata)
 select p.id,p.role,e.agency_id,e.id,p_action,'assisted_access',e.id,jsonb_build_object('revision',p_revision,'reason',p_reason)
 from public.profiles p join public.employees e on e.id=p_employee_id where p.id=p_actor_id;
$$;

create function public.assisted_access_issue(p_actor_id uuid,p_employee_id uuid,p_phone text,p_verification_method text,p_reason text,p_purpose text default 'ACTIVATION') returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare e public.employees; p public.profiles; a private.assisted_access_accounts; raw_ticket text; auth_id uuid; login_id text;
begin
 if p_purpose not in ('ACTIVATION','RECOVERY','PHONE_CHANGE') or p_purpose is null or p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$'
 or p_verification_method is null or length(btrim(p_verification_method)) not between 3 and 120 or p_reason is null or length(btrim(p_reason)) not between 3 and 300 then
 raise exception 'invalid_input' using errcode='22023'; end if;
 e:=private.assisted_require_operator(p_actor_id,p_employee_id,p_purpose<>'ACTIVATION');
 if p_purpose='ACTIVATION' and not private.assisted_enrollment_enabled(e.agency_id) then raise exception 'enrollment_disabled' using errcode='PT409'; end if;
 if not e.is_active or e.requested_access_mode<>'ASSISTED_PASSWORD' or exists(select 1 from public.employee_employment_lifecycle where employee_id=e.id and state<>'CURRENT') then raise exception 'employment_unavailable' using errcode='PT409'; end if;
 if e.profile_id is null then
  if p_purpose<>'ACTIVATION' then raise exception 'activation_required' using errcode='PT409'; end if;
  insert into public.profiles(email,full_name,role,auth_mode) values(e.email,e.full_name,'employee','ASSISTED_PASSWORD') returning * into p;
  update public.employees set profile_id=p.id where id=e.id;
 else
  select * into p from public.profiles where id=e.profile_id for update;
 end if;
 if p.role<>'employee' or not p.is_active or p.auth_mode<>'ASSISTED_PASSWORD' then raise exception 'employee_only' using errcode='42501'; end if;
 if (select count(*) from public.employees where profile_id=p.id)>1 then
  perform private.assisted_require_operator(p_actor_id,p_employee_id,true);
 end if;
 if exists(select 1 from public.employee_email_verifications where profile_id=p.id and completed_at is null) then raise exception 'identity_change_pending' using errcode='PT409'; end if;
 perform pg_advisory_xact_lock(hashtextextended('assisted-phone:'||p_phone,0));
 select * into a from private.assisted_access_accounts where profile_id=p.id for update;
 if found then
  if a.state='CONFIGURING' or exists(select 1 from private.assisted_access_attempts where profile_id=p.id and state in ('RUNNING','INDETERMINATE')) then raise exception 'reconciliation_required' using errcode='PT409'; end if;
  if p_purpose='ACTIVATION' and (a.state='ACTIVE' or p.auth_user_id is not null) then raise exception 'recovery_required' using errcode='PT409'; end if;
  if p_purpose='RECOVERY' and a.phone<>p_phone then raise exception 'phone_change_required' using errcode='PT409'; end if;
  auth_id:=a.auth_user_id;
 else
  if p_purpose<>'ACTIVATION' or p.auth_user_id is not null then raise exception 'activation_required' using errcode='PT409'; end if;
  auth_id:=gen_random_uuid();
 end if;
 if exists(select 1 from private.assisted_access_accounts where phone=p_phone and profile_id<>p.id)
 or exists(select 1 from auth.users where '+'||ltrim(phone,'+')=p_phone and id<>auth_id) then raise exception 'phone_unavailable' using errcode='23505'; end if;
 login_id:=coalesce(a.login_identifier,'MP-'||upper(encode(extensions.gen_random_bytes(8),'hex')));
 insert into private.assisted_access_accounts(profile_id,auth_user_id,login_identifier,phone,state,verified_by,verification_method)
 values(p.id,auth_id,login_id,p_phone,'PENDING',p_actor_id,btrim(p_verification_method))
 on conflict(profile_id) do update set phone=excluded.phone,state='PENDING',revision=private.assisted_access_accounts.revision+1,
 verified_by=excluded.verified_by,verified_at=now(),verification_method=excluded.verification_method,sessions_valid_after=clock_timestamp(),updated_at=now() returning * into a;
 -- Deleting the native sessions revokes refresh tokens; the durable cutoff also
 -- rejects already-issued JWTs and any session created while setup was pending.
 delete from auth.sessions where user_id=auth_id;
 update private.assisted_access_tickets set revoked_at=now() where profile_id=p.id and consumed_at is null and revoked_at is null;
 raw_ticket:=encode(extensions.gen_random_bytes(32),'hex');
 insert into private.assisted_access_tickets(profile_id,employee_id,ticket_hash,purpose,target_revision,expires_at,issued_by)
 values(p.id,e.id,encode(extensions.digest(raw_ticket,'sha256'),'hex'),p_purpose,a.revision,now()+interval '24 hours',p_actor_id);
 if p_purpose<>'ACTIVATION' then
 update private.assisted_access_recovery_requests set status='RESOLVED',resolved_at=now() where employee_id in(select id from public.employees where profile_id=p.id) and status='OPEN';
 end if;
 perform private.assisted_audit(p_actor_id,e.id,'assisted_access.'||lower(p_purpose),btrim(p_reason),a.revision);
 return jsonb_build_object('login_identifier',a.login_identifier,'ticket',raw_ticket,'expires_at',now()+interval '24 hours','revision',a.revision);
end $$;

create function public.assisted_access_reserve(p_login_identifier text,p_ticket_hash text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare a private.assisted_access_accounts; t private.assisted_access_tickets; e public.employees; attempt uuid;
begin
 if p_ticket_hash is null or p_ticket_hash !~ '^[a-f0-9]{64}$' then return null; end if;
 select * into a from private.assisted_access_accounts where login_identifier=upper(btrim(p_login_identifier)) for update;
 if not found or a.state<>'PENDING' then return null; end if;
 select * into t from private.assisted_access_tickets where profile_id=a.profile_id and ticket_hash=p_ticket_hash and target_revision=a.revision and consumed_at is null and revoked_at is null and expires_at>now() for update;
 if not found then return null; end if;
 select * into e from public.employees where id=t.employee_id;
 if not e.is_active or e.profile_id is distinct from a.profile_id or e.requested_access_mode<>'ASSISTED_PASSWORD'
 or not exists(select 1 from public.agencies where id=e.agency_id and is_active)
 or exists(select 1 from public.employee_employment_lifecycle where employee_id=e.id and state<>'CURRENT')
 or not exists(select 1 from public.profiles where id=a.profile_id and role='employee' and is_active and auth_mode='ASSISTED_PASSWORD') then return null; end if;
 update private.assisted_access_tickets set consumed_at=now() where id=t.id;
 insert into private.assisted_access_attempts(profile_id,ticket_id,target_revision,state) values(a.profile_id,t.id,a.revision,'RUNNING') returning id into attempt;
 update private.assisted_access_accounts set state='CONFIGURING',updated_at=now() where profile_id=a.profile_id;
 return jsonb_build_object('attempt_id',attempt,'auth_user_id',a.auth_user_id,'phone',a.phone,'profile_id',a.profile_id,'revision',a.revision,'is_new_user',not exists(select 1 from auth.users where id=a.auth_user_id));
end $$;

create function public.assisted_access_finish(p_attempt_id uuid,p_outcome text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare att private.assisted_access_attempts; a private.assisted_access_accounts; t private.assisted_access_tickets;
begin
 if p_outcome is null or p_outcome not in ('SUCCEEDED','FAILED','INDETERMINATE') then raise exception 'invalid_outcome' using errcode='22023'; end if;
 -- Issuance locks profile before account; keep that order here as well.
 perform 1 from public.profiles p join private.assisted_access_attempts atp on atp.profile_id=p.id where atp.id=p_attempt_id for update of p;
 -- Account precedes attempt so reconciliation and native mutation serialize.
 select ac.* into a from private.assisted_access_accounts ac join private.assisted_access_attempts atp on atp.profile_id=ac.profile_id where atp.id=p_attempt_id for update of ac;
 if not found then return false; end if;
 select * into att from private.assisted_access_attempts where id=p_attempt_id for update;
 if att.target_revision<>a.revision or att.state not in ('RUNNING','INDETERMINATE') or a.state not in ('CONFIGURING','BLOCKED') then return false; end if;
 select * into t from private.assisted_access_tickets where id=att.ticket_id;
 if p_outcome='SUCCEEDED' then
  if att.password_mutation_xid is null or att.marker_mutation_xid is distinct from att.password_mutation_xid or not exists(select 1 from auth.users u where u.id=a.auth_user_id and '+'||ltrim(u.phone,'+')=a.phone and u.phone_confirmed_at is not null
   and coalesce(u.encrypted_password,'')<>'' and u.raw_app_meta_data->>'assisted_access_attempt_id'=att.id::text)
   or not exists(select 1 from public.profiles where id=a.profile_id and role='employee' and is_active and auth_mode='ASSISTED_PASSWORD' and (auth_user_id is null or auth_user_id=a.auth_user_id))
   or not exists(select 1 from public.employees e join public.agencies ag on ag.id=e.agency_id and ag.is_active where e.id=t.employee_id and e.profile_id=a.profile_id and e.is_active and e.requested_access_mode='ASSISTED_PASSWORD' and not exists(select 1 from public.employee_employment_lifecycle l where l.employee_id=e.id and l.state<>'CURRENT')) then
    update private.assisted_access_attempts set state='INDETERMINATE',updated_at=now() where id=att.id;
    update private.assisted_access_accounts set state='BLOCKED',updated_at=now() where profile_id=a.profile_id;
    return false;
  end if;
  update public.profiles set auth_user_id=a.auth_user_id,updated_at=now() where id=a.profile_id;
  delete from auth.sessions where user_id=a.auth_user_id;
  update private.assisted_access_accounts set state='ACTIVE',sessions_valid_after=clock_timestamp(),updated_at=now() where profile_id=a.profile_id;
  update private.assisted_access_attempts set state='SUCCEEDED',updated_at=now() where id=att.id;
  perform private.assisted_audit(t.issued_by,t.employee_id,'assisted_access.completed',t.purpose,a.revision);
  return true;
 end if;
 update private.assisted_access_attempts set state=p_outcome,updated_at=now() where id=att.id;
 update private.assisted_access_accounts set state='BLOCKED',updated_at=now() where profile_id=a.profile_id;
 return false;
end $$;

create function public.assisted_access_reconcile(p_actor_id uuid,p_attempt_id uuid) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare eid uuid; a private.assisted_access_accounts; att private.assisted_access_attempts;
begin
 select t.employee_id into eid from private.assisted_access_attempts atp join private.assisted_access_tickets t on t.id=atp.ticket_id where atp.id=p_attempt_id;
 if eid is null then raise exception 'unavailable' using errcode='42501'; end if;
 perform private.assisted_require_operator(p_actor_id,eid,true);
 -- Follow issuance/finalization's profile -> account -> attempt ordering.
 perform 1 from public.profiles p join private.assisted_access_attempts atp on atp.profile_id=p.id where atp.id=p_attempt_id for update of p;
 select ac.* into a from private.assisted_access_accounts ac join private.assisted_access_attempts atp on atp.profile_id=ac.profile_id where atp.id=p_attempt_id for update of ac;
 select * into att from private.assisted_access_attempts where id=p_attempt_id for update;
 if att.target_revision<>a.revision or att.state not in ('RUNNING','INDETERMINATE') or a.state not in ('CONFIGURING','BLOCKED') then return false; end if;
 if att.password_mutation_xid is null and att.marker_mutation_xid is null
 and not exists(select 1 from auth.users u where u.id=a.auth_user_id and u.raw_app_meta_data->>'assisted_access_attempt_id'=att.id::text) then
  -- The Auth trigger locks this same attempt before recording any password
  -- mutation. Either its transaction committed first and evidence is visible,
  -- or it waits and then observes FAILED: late mutations are rejected.
  update private.assisted_access_attempts set state='FAILED',updated_at=now() where id=att.id;
  update private.assisted_access_accounts set state='BLOCKED',updated_at=now() where profile_id=a.profile_id;
  perform private.assisted_audit(p_actor_id,eid,'assisted_access.not_applied','No native mutation recorded',a.revision);
  return false;
 end if;
 perform private.assisted_audit(p_actor_id,eid,'assisted_access.reconcile','Auth state inspection',a.revision);
 return public.assisted_access_finish(p_attempt_id,'SUCCEEDED');
end $$;

create function public.assisted_access_status(p_actor_id uuid,p_employee_id uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare e public.employees; a private.assisted_access_accounts;
begin
 e:=private.assisted_require_operator(p_actor_id,p_employee_id,false);
 select * into a from private.assisted_access_accounts where profile_id=e.profile_id;
 if not found then return jsonb_build_object('state','NOT_ENROLLED'); end if;
 return jsonb_build_object('login_identifier',a.login_identifier,'state',a.state,'masked_phone','••••'||right(a.phone,4),'revision',a.revision,
 'pending_attempt_id',(select id from private.assisted_access_attempts where profile_id=a.profile_id and state in ('RUNNING','INDETERMINATE') order by created_at desc limit 1));
end $$;
create function public.assisted_access_login_target(p_login_identifier text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare a private.assisted_access_accounts;
begin
 select ac.* into a from private.assisted_access_accounts ac join public.profiles p on p.id=ac.profile_id
 join auth.users u on u.id=ac.auth_user_id where ac.login_identifier=upper(btrim(p_login_identifier)) and ac.state='ACTIVE'
 and p.auth_user_id=ac.auth_user_id and p.role='employee' and p.is_active and p.auth_mode='ASSISTED_PASSWORD'
 and '+'||ltrim(u.phone,'+')=ac.phone and u.phone_confirmed_at is not null
 and exists(select 1 from public.employees e join public.agencies ag on ag.id=e.agency_id and ag.is_active where e.profile_id=p.id and e.is_active and not exists(select 1 from public.employee_employment_lifecycle l where l.employee_id=e.id and l.state='DEPARTED'));
 if not found then return null; end if;
 return jsonb_build_object('auth_user_id',a.auth_user_id,'phone',a.phone,'profile_id',a.profile_id);
end $$;

create function public.assisted_access_rate_limit(p_identifier_hash text,p_ip_hash text,p_action text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare id_count integer; ip_count integer; k text; c integer; allowed boolean; retry integer;
begin
 if p_identifier_hash is null or p_ip_hash is null or p_identifier_hash !~ '^[a-f0-9]{64}$' or p_ip_hash !~ '^[a-f0-9]{64}$' or p_action is null or p_action not in ('LOGIN','TICKET') then raise exception 'invalid_input' using errcode='22023'; end if;
 -- Fixed 15 minute windows prevent a third party extending a lock indefinitely.
 foreach k in array array[p_action||':id:'||p_identifier_hash,p_action||':ip:'||p_ip_hash] loop
  insert into private.assisted_access_rate_limits(key,window_start,attempts) values(k,to_timestamp(floor(extract(epoch from clock_timestamp())/900)*900),1)
  on conflict(key) do update set attempts=case when private.assisted_access_rate_limits.window_start=excluded.window_start then private.assisted_access_rate_limits.attempts+1 else 1 end,window_start=excluded.window_start returning attempts into c;
  if position(':id:' in k)>0 then id_count:=c; else ip_count:=c; end if;
 end loop;
 allowed:=id_count<=5 and ip_count<=100;
 retry:=case when allowed then 0 else 900-mod(floor(extract(epoch from clock_timestamp()))::bigint,900)::integer end;
 delete from private.assisted_access_rate_limits where window_start<now()-interval '1 day';
 return jsonb_build_object('allowed',allowed,'retry_after_seconds',retry);
end $$;

create function public.assisted_access_request_recovery(p_actor_id uuid,p_employee_id uuid,p_reason text) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare e public.employees; rid uuid;
begin
 if p_reason is null or length(btrim(p_reason)) not between 3 and 300 then raise exception 'invalid_reason' using errcode='22023'; end if;
 e:=private.assisted_require_operator(p_actor_id,p_employee_id,false);
 if not exists(select 1 from private.assisted_access_accounts where profile_id=e.profile_id) then raise exception 'unavailable' using errcode='PT409'; end if;
 insert into private.assisted_access_recovery_requests(employee_id,agency_id,requested_by,reason) values(e.id,e.agency_id,p_actor_id,btrim(p_reason))
 on conflict(employee_id) where status='OPEN' do update set reason=excluded.reason returning id into rid;
 perform private.assisted_audit(p_actor_id,e.id,'assisted_access.recovery_requested',btrim(p_reason),null);
 return rid;
end $$;
create function public.assisted_access_recovery_requests(p_actor_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare p public.profiles;
begin
 select * into p from public.profiles where id=p_actor_id and is_active;
 if not found or p.role not in ('agency_manager','hr_central','super_admin') then raise exception 'forbidden' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(to_jsonb(r)||jsonb_build_object('employee_name',e.full_name,'matricule',e.employee_id,'agency_name',ag.name) order by r.created_at desc) from private.assisted_access_recovery_requests r join public.employees e on e.id=r.employee_id join public.agencies ag on ag.id=r.agency_id
 where p.role in ('hr_central','super_admin') or exists(select 1 from public.agency_memberships m join public.agencies ag on ag.id=m.agency_id and ag.is_active where m.profile_id=p.id and m.agency_id=r.agency_id)),'[]'::jsonb);
end $$;

-- Native Auth API cannot silently drift away from the verified private phone.
-- Auth updates may use Supabase's normalized phone without a leading plus.
create function private.guard_assisted_auth_phone() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare a private.assisted_access_accounts; att private.assisted_access_attempts; changed boolean; marker_changed boolean;
begin
 if new.phone is not null then perform pg_advisory_xact_lock(hashtextextended('assisted-phone:+'||ltrim(new.phone,'+'),0)); end if;
 select * into a from private.assisted_access_accounts where auth_user_id=new.id;
 if not found then
  if new.phone is not null and exists(select 1 from private.assisted_access_accounts where phone='+'||ltrim(new.phone,'+')) then raise exception 'phone_reserved' using errcode='23505'; end if;
  return new;
 end if;
 if coalesce(btrim(new.email),'')<>'' or coalesce(btrim(new.email_change),'')<>'' then raise exception 'assisted_email_auth_forbidden' using errcode='42501'; end if;
 select * into att from private.assisted_access_attempts where profile_id=a.profile_id and target_revision=a.revision and state in ('RUNNING','INDETERMINATE') and a.state in ('CONFIGURING','BLOCKED') for update;
 -- Native PHONE_CHANGE can stage hash/metadata while the old phone is still
 -- present. Only a current blocked setup permits staging; commit checks exact
 -- verified destination for every Auth write, even phone-only mutations.
 if '+'||ltrim(coalesce(new.phone,''),'+')<>a.phone and att.id is null then raise exception 'verified_phone_required' using errcode='42501'; end if;
 if new.phone_confirmed_at is null and att.id is null then raise exception 'verified_phone_required' using errcode='42501'; end if;
 changed:=tg_op='INSERT'; marker_changed:=tg_op='INSERT';
 if tg_op='UPDATE' then
  changed:=new.encrypted_password is distinct from old.encrypted_password;
  marker_changed:=new.raw_app_meta_data->>'assisted_access_attempt_id' is distinct from old.raw_app_meta_data->>'assisted_access_attempt_id';
  if new.phone is distinct from old.phone and att.id is null then raise exception 'assisted_setup_required' using errcode='42501'; end if;
 end if;
 if changed then
  if att.id is null or coalesce(new.encrypted_password,'')='' then raise exception 'assisted_setup_required' using errcode='42501'; end if;
  update private.assisted_access_attempts set password_mutation_xid=pg_current_xact_id(),marker_mutation_xid=null where id=att.id;
  att.password_mutation_xid:=pg_current_xact_id();
 end if;
 -- GoTrue createUser stages INSERT, metadata and confirmation in one database
 -- transaction. An xid pair proves atomicity across those native statements.
 if new.raw_app_meta_data->>'assisted_access_attempt_id'=att.id::text then
  if marker_changed and att.password_mutation_xid is distinct from pg_current_xact_id() then raise exception 'password_mutation_required' using errcode='42501'; end if;
  if att.password_mutation_xid=pg_current_xact_id() then
   update private.assisted_access_attempts set marker_mutation_xid=pg_current_xact_id() where id=att.id;
  end if;
 elsif marker_changed and new.raw_app_meta_data->>'assisted_access_attempt_id' is not null then
  raise exception 'invalid_setup_marker' using errcode='42501';
 end if;
 return new;
end $$;
create trigger guard_assisted_auth_phone before insert or update on auth.users for each row execute function private.guard_assisted_auth_phone();

-- GoTrue may stage password and metadata updates. Validate the final row at
-- transaction commit so a late request carrying an old unchanged marker can
-- never commit a password change during a newer attempt.
create function private.guard_assisted_auth_commit() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare a private.assisted_access_accounts;
begin
 select * into a from private.assisted_access_accounts where auth_user_id=new.id;
 if not found then return null; end if;
 if not exists(select 1 from auth.users u where u.id=a.auth_user_id and '+'||ltrim(u.phone,'+')=a.phone and u.phone_confirmed_at is not null and coalesce(btrim(u.email),'')='' and coalesce(btrim(u.email_change),'')='') then raise exception 'verified_phone_required' using errcode='42501'; end if;
 if tg_op='UPDATE' then if new.encrypted_password is not distinct from old.encrypted_password then return null; end if; end if;
 if not exists(select 1 from private.assisted_access_attempts att join auth.users u on u.id=a.auth_user_id
  where att.profile_id=a.profile_id and att.target_revision=a.revision and att.state in ('RUNNING','INDETERMINATE','SUCCEEDED')
   and att.password_mutation_xid=pg_current_xact_id() and att.marker_mutation_xid=pg_current_xact_id()
   and u.raw_app_meta_data->>'assisted_access_attempt_id'=att.id::text
   and '+'||ltrim(u.phone,'+')=a.phone and u.phone_confirmed_at is not null
   and coalesce(u.encrypted_password,'')<>'') then
  raise exception 'atomic_assisted_setup_required' using errcode='42501';
 end if;
 return null;
end $$;
create constraint trigger guard_assisted_auth_commit after insert or update on auth.users
 deferrable initially deferred for each row execute function private.guard_assisted_auth_commit();
revoke all on function private.guard_assisted_auth_commit() from public,anon,authenticated,service_role;


-- Public RPCs are service endpoints; no anon/authenticated execution leaks phone,
-- verification details or a ticket. Helpers stay private and narrowly granted.
do $$ declare r record; begin
 for r in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'assisted_access_%' loop
  execute format('revoke all on function %s from public,anon,authenticated',r.signature);
  execute format('grant execute on function %s to service_role',r.signature);
 end loop;
 for r in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and (p.proname like 'assisted_%' or p.proname='guard_assisted_auth_phone') loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',r.signature);
 end loop;
end $$;
grant execute on function private.assisted_request_allowed() to authenticated;

-- Keep email invitations and verified email changes outside assisted identity.
create or replace function public.accept_employee_invitation(
  p_auth_user_id uuid,
  p_token_hash text
)
returns table (agency_id uuid, employee_id text, status public.employee_invitation_status)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_auth_email text;
  v_invitation public.employee_invitations%rowtype;
  v_employee public.employees%rowtype;
  v_profile public.profiles%rowtype;
begin
  if exists(select 1 from private.assisted_access_accounts where auth_user_id=p_auth_user_id)
    or exists(select 1 from public.employee_invitations i join public.employees e on e.agency_id=i.agency_id and e.employee_id=i.employee_id
     left join public.profiles p on p.id=e.profile_id where i.token_hash=p_token_hash and
     (e.requested_access_mode<>'EMAIL_LINK' or coalesce(p.auth_mode,'EMAIL_LINK')<>'EMAIL_LINK')) then
   raise exception 'email_access_required' using errcode='42501';
  end if;
  if p_auth_user_id is null or p_token_hash is null or length(p_token_hash) <> 64 then
    raise exception 'not_found';
  end if;

  -- Lock the auth identity too: concurrent invitations for one person must not
  -- create conflicting profiles. User-editable metadata never grants a role.
  select lower(u.email) into v_auth_email
  from auth.users u
  where u.id = p_auth_user_id and u.email_confirmed_at is not null
    and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
  for update;
  if not found then
    raise exception 'forbidden';
  end if;

  select i.* into v_invitation
  from public.employee_invitations i
  where i.token_hash = p_token_hash and i.status = 'PENDING' and i.expires_at > now()
  for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_auth_email <> v_invitation.email then
    raise exception 'forbidden';
  end if;

  select e.* into v_employee
  from public.employees e
  where e.agency_id = v_invitation.agency_id and e.employee_id = v_invitation.employee_id
  for update;
  if not found or not v_employee.is_active or v_employee.email <> v_auth_email then
    raise exception 'forbidden';
  end if;
  if exists(select 1 from public.employee_employment_lifecycle l where l.employee_id=v_employee.id and l.state='DEPARTED') then raise exception 'forbidden'; end if;
  if not exists (select 1 from public.agencies a where a.id = v_invitation.agency_id and a.is_active) then
    raise exception 'forbidden';
  end if;

  select p.* into v_profile
  from public.profiles p where p.auth_user_id = p_auth_user_id
  for update;
  if not found then
    -- Never adopt a profile belonging to another identity, even with the same email.
    if exists (select 1 from public.profiles p where p.email = v_auth_email) then
      raise exception 'forbidden';
    end if;
    insert into public.profiles (auth_user_id, email, full_name, role)
    values (p_auth_user_id, v_auth_email, v_employee.full_name, 'employee')
    returning * into v_profile;
  end if;
  if not v_profile.is_active or v_profile.role <> 'employee' or v_profile.email <> v_auth_email then
    raise exception 'forbidden';
  end if;
  if v_employee.profile_id is not null and v_employee.profile_id <> v_profile.id then
    raise exception 'forbidden';
  end if;

  update public.employees e set profile_id = v_profile.id, updated_at = now()
  where e.id = v_employee.id;
  update public.employee_invitations i
  set accepted_at = now(), accepted_by = v_profile.id, status = 'ACCEPTED', updated_at = now()
  where i.id = v_invitation.id;

  return query select v_invitation.agency_id, v_invitation.employee_id,
    'ACCEPTED'::public.employee_invitation_status;
end;
$$;

create or replace function public.begin_employee_email_change(p_request_id uuid,p_actor_id uuid,p_token_hash text default null)
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare q public.agency_employee_change_requests; e public.employees; p public.profiles; v public.employee_email_verifications; a public.profiles;
begin
 if exists(select 1 from public.agency_employee_change_requests guard_q join public.employees guard_e on guard_e.id=guard_q.employee_id
 left join public.profiles guard_p on guard_p.id=guard_e.profile_id where guard_q.id=p_request_id and
 (guard_e.requested_access_mode<>'EMAIL_LINK' or coalesce(guard_p.auth_mode,'EMAIL_LINK')<>'EMAIL_LINK')) then
 raise exception 'email_access_required' using errcode='42501'; end if;
 select * into q from public.agency_employee_change_requests where id=p_request_id and kind='EMAIL';
 if not found then raise exception 'not_found' using errcode='P0002'; end if;
 select * into a from public.profiles where id=p_actor_id and is_active for share;
 if not found then raise exception 'forbidden' using errcode='42501'; end if;
 select * into e from public.employees where id=q.employee_id for update;
 select * into p from public.profiles where id=e.profile_id for update;
 if not e.is_active or not exists(select 1 from public.agencies where id=e.agency_id and is_active) then raise exception 'access_inactive' using errcode='42501'; end if;
 if e.profile_id is null then
  perform private.hr_require_hr_actor(p_actor_id);
  perform private.agency_require_actor(p_actor_id,e.agency_id);
 else
  if p.id is distinct from a.id or p.role<>'employee' or not p.is_active or p.auth_user_id is null then raise exception 'owner_required' using errcode='42501'; end if;
  if (select count(*) from public.employees where profile_id=p.id)<>1 then raise exception 'multi_employment_hr_arbitration' using errcode='PT409'; end if;
 end if;
 perform 1 from public.employee_employment_lifecycle where employee_id=e.id for update;
 select * into q from public.agency_employee_change_requests where id=p_request_id for update;
 select * into v from public.employee_email_verifications where request_id=q.id for update;
 if q.status='EXECUTED' and v.completed_at is not null then return jsonb_build_object('completed',true); end if;
 if q.status<>'APPROVED_PENDING_VERIFICATION' or (v.request_id is null and (q.employee_revision<>e.revision or q.lifecycle_revision<>(select revision from public.employee_employment_lifecycle where employee_id=e.id))) then raise exception 'stale_revision' using errcode='PT409'; end if;
 perform pg_advisory_xact_lock(hashtextextended('employee-email:'||q.requested_value,0));
 if exists(select 1 from public.employees x where x.email=q.requested_value and x.id<>e.id)
 or exists(select 1 from public.profiles x where x.email=q.requested_value and x.id is distinct from e.profile_id)
 or private.employee_email_auth_collision(q.requested_value,p.auth_user_id) then raise exception 'email_collision' using errcode='23505'; end if;
 if v.profile_id is not null and v.auth_request_in_flight and v.completed_at is null then raise exception 'auth_outcome_unknown' using errcode='PT409'; end if;
 if v.request_id is not null and v.requested_at>now()-interval '60 seconds' then raise exception 'rate_limited' using errcode='PT429'; end if;
 if e.profile_id is null and (p_token_hash is null or p_token_hash!~'^[a-f0-9]{64}$') then raise exception 'invalid_proof' using errcode='22023'; end if;
 insert into public.employee_email_verifications(request_id,employee_id,profile_id,old_email,new_email,token_hash,expires_at,auth_request_in_flight)
 values(q.id,e.id,e.profile_id,e.email,q.requested_value,case when e.profile_id is null then p_token_hash end,now()+interval '30 minutes',e.profile_id is not null)
 on conflict(request_id) do update set token_hash=excluded.token_hash,expires_at=excluded.expires_at,requested_at=now(),auth_request_in_flight=excluded.auth_request_in_flight,auth_attempt_id=excluded.auth_attempt_id;
 -- Only one REVOKED row can exist per employee in the legacy schema.
 delete from public.employee_invitations where agency_id=e.agency_id and employee_id=e.employee_id and status='REVOKED';
 update public.employee_invitations set status='REVOKED',updated_at=now() where agency_id=e.agency_id and employee_id=e.employee_id and status='PENDING';
 update public.agency_invitation_jobs set status='SKIPPED',lease_until=null where employee_id=e.id and status in ('PENDING','SENDING','FAILED');
 perform private.agency_employee_event(a.id,e.id,'employee.email_verification_requested','PENDING');
 return jsonb_build_object('completed',false,'email',q.requested_value,'linked',e.profile_id is not null,'attemptId',(select auth_attempt_id from public.employee_email_verifications where request_id=q.id));
end $$;

create or replace function public.complete_employee_email_change(p_request_id uuid,p_auth_user_id uuid default null,p_token_hash text default null,p_reconciliation_actor_id uuid default null)
returns boolean language plpgsql security invoker set search_path=pg_catalog as $$
declare v public.employee_email_verifications; q public.agency_employee_change_requests; e public.employees; p public.profiles; auth_state jsonb;
begin
 if exists(select 1 from public.agency_employee_change_requests guard_q join public.employees guard_e on guard_e.id=guard_q.employee_id
 left join public.profiles guard_p on guard_p.id=guard_e.profile_id where guard_q.id=p_request_id and
 (guard_e.requested_access_mode<>'EMAIL_LINK' or coalesce(guard_p.auth_mode,'EMAIL_LINK')<>'EMAIL_LINK')) then
 raise exception 'email_access_required' using errcode='42501'; end if;
 select * into v from public.employee_email_verifications where request_id=p_request_id;
 if not found then raise exception 'invalid_proof' using errcode='42501'; end if;
 select * into e from public.employees where id=v.employee_id for update;
 if p_reconciliation_actor_id is not null then
  perform private.hr_require_hr_actor(p_reconciliation_actor_id);
  -- Reconciliation can repair an identity after access or agency deactivation.
 elsif not e.is_active or not exists(select 1 from public.agencies where id=e.agency_id and is_active) then raise exception 'access_inactive' using errcode='42501'; end if;
 if e.profile_id is not null then select * into p from public.profiles where id=e.profile_id for update; end if;
 perform 1 from public.employee_employment_lifecycle where employee_id=e.id for update;
 select * into q from public.agency_employee_change_requests where id=p_request_id for update;
 select * into v from public.employee_email_verifications where request_id=p_request_id for update;
 if v.profile_id is not null then
  if p.auth_user_id is distinct from p_auth_user_id or p.id is distinct from v.profile_id or p.role<>'employee' then raise exception 'invalid_proof' using errcode='42501'; end if;
  if (select count(*) from public.employees where profile_id=p.id)<>1 then raise exception 'multi_employment_hr_arbitration' using errcode='PT409'; end if;
  auth_state:=private.employee_email_auth_state(p_auth_user_id);
  if auth_state is null or auth_state->>'email' is distinct from v.new_email or not (auth_state->>'confirmed')::boolean or (auth_state->>'pending')::boolean then raise exception 'verification_pending' using errcode='PT409'; end if;
 else
  if p_token_hash is null or v.token_hash is distinct from p_token_hash then raise exception 'invalid_proof' using errcode='42501'; end if;
  if e.profile_id is not null then raise exception 'identity_changed' using errcode='PT409'; end if;
 end if;
 -- A replay proves possession again but performs no second write or audit event.
 if v.completed_at is not null and q.status='EXECUTED' then return true; end if;
 if v.profile_id is null and v.expires_at<=now() then raise exception 'expired_proof' using errcode='42501'; end if;
 if q.status<>'APPROVED_PENDING_VERIFICATION' or e.email<>v.old_email then raise exception 'stale_revision' using errcode='PT409'; end if;
 perform pg_advisory_xact_lock(hashtextextended('employee-email:'||v.new_email,0));
 if exists(select 1 from public.employees x where x.email=v.new_email and x.id<>e.id)
 or exists(select 1 from public.profiles x where x.email=v.new_email and x.id is distinct from v.profile_id)
 or private.employee_email_auth_collision(v.new_email,p.auth_user_id) then raise exception 'email_collision' using errcode='23505'; end if;
 update public.employee_email_verifications set completed_at=now() where request_id=q.id;
 update public.agency_employee_change_requests set status='EXECUTED',revision=revision+1 where id=q.id;
 if v.profile_id is not null then update public.profiles set email=v.new_email where id=v.profile_id; end if;
 update public.employees set email=v.new_email where id=e.id;
 perform private.agency_employee_event(coalesce(v.profile_id,q.decided_by),e.id,'employee.email_verified');
 return true;
end $$;

create or replace function public.payroll_email_delivery_allowed(p_agency_id uuid,p_email text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare e public.employees; p public.profiles;
begin
 select * into e from public.employees where agency_id=p_agency_id and email=lower(p_email);
 if not found or e.notification_mode<>'EMAIL' or e.email is null then return false; end if;
 if not exists(select 1 from public.agency_employee_change_requests q where q.employee_id=e.id and q.kind='EMAIL' and q.status='APPROVED_PENDING_VERIFICATION') then return true; end if;
 if e.profile_id is null then return false; end if;
 select * into p from public.profiles where id=e.profile_id and is_active and role='employee';
 if not found or p.auth_user_id is null then return false; end if;
 return exists(select 1 from auth.users u where u.id=p.auth_user_id and u.email_confirmed_at is not null and lower(u.email)=lower(p_email) and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()));
end; $$;

-- Bounded retention: immutable setup proofs/tickets 12 months; hashed rate keys
-- 24 hours. Account state is retained independently and never activated by purge.
create function private.purge_assisted_access(p_now timestamptz default now()) returns bigint
language plpgsql security definer set search_path=pg_catalog as $$
declare n bigint:=0; c bigint;
begin
 delete from private.assisted_access_attempts where id in(select id from private.assisted_access_attempts where created_at<p_now-interval '12 months' order by created_at limit 1000);
 get diagnostics c=row_count; n:=n+c;
 delete from private.assisted_access_tickets t where t.id in(select id from private.assisted_access_tickets where created_at<p_now-interval '12 months' order by created_at limit 1000) and not exists(select 1 from private.assisted_access_attempts a where a.ticket_id=t.id);
 get diagnostics c=row_count; n:=n+c;
 delete from private.assisted_access_recovery_requests where id in(select id from private.assisted_access_recovery_requests where created_at<p_now-interval '12 months' order by created_at limit 1000);
 get diagnostics c=row_count; n:=n+c;
 delete from private.assisted_access_rate_limits where key in(select key from private.assisted_access_rate_limits where window_start<p_now-interval '1 day' order by window_start limit 10000);
 get diagnostics c=row_count; return n+c;
end $$;
revoke all on function private.purge_assisted_access(timestamptz) from public,anon,authenticated,service_role;
grant execute on function private.assisted_enrollment_enabled(uuid) to service_role;
select cron.schedule('assisted-access-retention','27 4 * * *',$job$set statement_timeout='120s'; set lock_timeout='5s'; select private.purge_assisted_access();$job$);

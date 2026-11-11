-- Individually delivered manual activation/recovery links are bearer secrets.
-- Only newly issued tickets expire after ten minutes; existing ticket rows are
-- untouched. Hashing, one-time reservation, reissue revocation, native Auth
-- proof, role checks and durable session revocation retain their prior behavior.
create or replace function public.assisted_access_issue(p_actor_id uuid,p_employee_id uuid,p_phone text,p_verification_method text,p_reason text,p_purpose text default 'ACTIVATION') returns jsonb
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
 values(p.id,e.id,encode(extensions.digest(raw_ticket,'sha256'),'hex'),p_purpose,a.revision,now()+interval '10 minutes',p_actor_id);
 if p_purpose<>'ACTIVATION' then
 update private.assisted_access_recovery_requests set status='RESOLVED',resolved_at=now() where employee_id in(select id from public.employees where profile_id=p.id) and status='OPEN';
 end if;
 perform private.assisted_audit(p_actor_id,e.id,'assisted_access.'||lower(p_purpose),btrim(p_reason),a.revision);
 return jsonb_build_object('login_identifier',a.login_identifier,'ticket',raw_ticket,'expires_at',now()+interval '10 minutes','revision',a.revision);
end $$;

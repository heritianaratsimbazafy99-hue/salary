\set ON_ERROR_STOP on
begin;
insert into public.agencies(id,name,code) values
 ('b1100000-0000-4000-8000-000000000001','Assisted SQL','ASSISTED-SQL'),
 ('b1100000-0000-4000-8000-000000000002','Other assisted SQL','ASSISTED-SQL-OTHER');
insert into public.profiles(id,email,full_name,role) values
 ('b1200000-0000-4000-8000-000000000001','assisted-hr@example.test','HR assisted','hr_central'),
 ('b1200000-0000-4000-8000-000000000002','assisted-manager@example.test','Manager assisted','agency_manager'),
 ('b1200000-0000-4000-8000-000000000003','assisted-other@example.test','Other assisted','agency_manager');
insert into public.agency_memberships(profile_id,agency_id) values
 ('b1200000-0000-4000-8000-000000000002','b1100000-0000-4000-8000-000000000001'),
 ('b1200000-0000-4000-8000-000000000003','b1100000-0000-4000-8000-000000000002');
-- Pilot activation is explicit; all fixtures are rolled back.
update private.assisted_access_settings set enrollment_enabled=true,agency_ids=array['b1100000-0000-4000-8000-000000000001'::uuid];
insert into public.employees(id,agency_id,employee_id,email,full_name,requested_access_mode,notification_mode) values
 ('b1300000-0000-4000-8000-000000000001','b1100000-0000-4000-8000-000000000001','ASSISTED-1',null,'Assisted One','ASSISTED_PASSWORD','MANUAL'),
 ('b1300000-0000-4000-8000-000000000002','b1100000-0000-4000-8000-000000000001','ASSISTED-2',null,'Assisted Two','ASSISTED_PASSWORD','MANUAL');

do $$
declare hr uuid:='b1200000-0000-4000-8000-000000000001'; mgr uuid:='b1200000-0000-4000-8000-000000000002'; other_mgr uuid:='b1200000-0000-4000-8000-000000000003';
 eid uuid:='b1300000-0000-4000-8000-000000000001'; eid2 uuid:='b1300000-0000-4000-8000-000000000002';
 v jsonb; v2 jsonb; r jsonb; uid uuid; pid uuid; att uuid; closed_att uuid; old_sid uuid:=gen_random_uuid(); new_sid uuid:=gen_random_uuid(); legacy_uid uuid:=gen_random_uuid(); n integer; q uuid;
begin
 if has_function_privilege('authenticated','public.assisted_access_issue(uuid,uuid,text,text,text,text)','EXECUTE')
 or has_function_privilege('anon','public.assisted_access_reserve(text,text)','EXECUTE')
 or has_function_privilege('authenticated','public.assisted_access_login_target(text)','EXECUTE')
 or has_table_privilege('authenticated','private.assisted_access_accounts','SELECT')
 or has_table_privilege('service_role','private.assisted_access_tickets','SELECT') then raise exception 'private registry exposed'; end if;
 if not exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='assisted_session_gate' and permissive='RESTRICTIVE') then raise exception 'storage gate absent'; end if;
 if exists(select 1 from pg_tables t where t.schemaname='public' and t.rowsecurity and not exists(select 1 from pg_policies p where p.schemaname=t.schemaname and p.tablename=t.tablename and p.policyname='assisted_session_gate')) then raise exception 'public RLS gap'; end if;
 begin perform public.assisted_access_issue(other_mgr,eid,'+261340000101','IN_PERSON_PHONE','Identity checked'); raise exception 'other agency manager enrolled'; exception when insufficient_privilege then null; end;
 update private.assisted_access_settings set enrollment_enabled=false;
 begin perform public.assisted_access_issue(mgr,eid,'+261340000101','IN_PERSON_PHONE','Identity checked'); raise exception 'disabled enrollment allowed'; exception when sqlstate 'PT409' then null; end;
 update private.assisted_access_settings set enrollment_enabled=true;
 if not public.assisted_access_enrollment_enabled(mgr,'b1100000-0000-4000-8000-000000000001') then raise exception 'pilot read refused authorized operator'; end if;
 v:=public.assisted_access_issue(mgr,eid,'+261340000101','IN_PERSON_PHONE','Identity and personal possession checked');
 if length(v->>'ticket')<>64 or v->>'login_identifier' !~ '^MP-[A-F0-9]{16}$' then raise exception 'ticket/identifier entropy format'; end if;
 if (v->>'expires_at')::timestamptz<>now()+interval '2 hours' then raise exception 'activation ticket TTL is not two hours'; end if;
 if not exists(select 1 from private.assisted_access_tickets where ticket_hash=encode(extensions.digest(v->>'ticket','sha256'),'hex') and expires_at=created_at+interval '2 hours') then raise exception 'stored activation expiry differs from displayed expiry'; end if;
 if exists(select 1 from private.assisted_access_tickets where ticket_hash=v->>'ticket') then raise exception 'plaintext stored'; end if;
 if public.assisted_access_reserve(v->>'login_identifier',repeat('0',64)) is not null then raise exception 'wrong ticket accepted'; end if;
 begin perform public.assisted_access_issue(mgr,eid2,'+261340000101','IN_PERSON_PHONE','Identity checked'); raise exception 'shared number accepted'; exception when unique_violation then null; end;
 -- Reissue and expiry are independently enforced.
 v2:=public.assisted_access_issue(mgr,eid,'+261340000101','IN_PERSON_PHONE','Replace lost display');
 if public.assisted_access_reserve(v->>'login_identifier',encode(extensions.digest(v->>'ticket','sha256'),'hex')) is not null then raise exception 'reissued ticket accepted'; end if;
 update private.assisted_access_tickets set expires_at=now()-interval '1 second' where consumed_at is null and revoked_at is null;
 if public.assisted_access_reserve(v2->>'login_identifier',encode(extensions.digest(v2->>'ticket','sha256'),'hex')) is not null then raise exception 'expired ticket accepted'; end if;
 v:=public.assisted_access_issue(mgr,eid,'+261340000101','IN_PERSON_PHONE','Replace expired ticket');
 r:=public.assisted_access_reserve(lower(v->>'login_identifier'),encode(extensions.digest(v->>'ticket','sha256'),'hex'));
 if r is null or not (r->>'is_new_user')::boolean then raise exception 'reservation missing'; end if;
 uid:=(r->>'auth_user_id')::uuid; pid:=(r->>'profile_id')::uuid; att:=(r->>'attempt_id')::uuid;
 if (select auth_user_id from public.profiles where id=pid) is not null then raise exception 'profile linked before Auth proof'; end if;
 if public.assisted_access_reserve(v->>'login_identifier',encode(extensions.digest(v->>'ticket','sha256'),'hex')) is not null then raise exception 'consumed ticket replayed'; end if;
 if public.assisted_access_login_target(v->>'login_identifier') is not null then raise exception 'pending account login target leaked'; end if;
 if public.assisted_access_finish(att,'SUCCEEDED') then raise exception 'missing native proof accepted'; end if;
 begin perform public.assisted_access_issue(hr,eid,'+261340000101','IN_PERSON_PHONE','Unknown outcome reset','RECOVERY'); raise exception 'indeterminate blindly reissued'; exception when sqlstate 'PT409' then null; end;
 -- An operation that never reached Auth is safely closed, without guessing
 -- from time elapsed. Its late request cannot mutate this or the next revision.
 closed_att:=att;
 if public.assisted_access_reconcile(hr,closed_att) then raise exception 'empty mutation finalized'; end if;
 if (select state from private.assisted_access_attempts where id=closed_att)<>'FAILED'
 or public.assisted_access_status(hr,eid)->>'pending_attempt_id' is not null then raise exception 'empty mutation cannot be reissued'; end if;
 begin insert into auth.users(id,phone,phone_confirmed_at,encrypted_password,raw_app_meta_data)
 values(uid,'261340000101',now(),'late-native-hash',jsonb_build_object('assisted_access_attempt_id',closed_att));
 raise exception 'late closed request accepted'; exception when insufficient_privilege then null; end;
 v:=public.assisted_access_issue(hr,eid,'+261340000101','IN_PERSON_PHONE','Reissue after no native mutation');
 r:=public.assisted_access_reserve(v->>'login_identifier',encode(extensions.digest(v->>'ticket','sha256'),'hex')); att:=(r->>'attempt_id')::uuid;
 begin insert into auth.users(id,phone,phone_confirmed_at,encrypted_password,raw_app_meta_data)
 values(uid,'261340000101',now(),'late-native-hash',jsonb_build_object('assisted_access_attempt_id',closed_att));
 raise exception 'late stale marker accepted during new attempt'; exception when insufficient_privilege then null; end;
 if exists(select 1 from private.assisted_access_attempts where id=att and password_mutation_xid is not null) then raise exception 'rejected old mutation polluted new proof'; end if;
 -- Simulate a native atomic admin mutation. Production passwords are owned by
 -- GoTrue; the fixture hash merely exercises DB authorization and never logs in.
 insert into auth.users(id,phone,phone_confirmed_at,encrypted_password,raw_app_meta_data)
 values(uid,'261340000101',now(),'fixture-only-native-hash','{}'::jsonb);
 if public.assisted_access_reconcile(hr,att) then raise exception 'partial mutation finalized'; end if;
 if (select state from private.assisted_access_attempts where id=att)<>'INDETERMINATE' then raise exception 'partial mutation was cleared'; end if;
 begin set constraints auth.guard_assisted_auth_commit immediate; raise exception 'partial native transaction could commit'; exception when insufficient_privilege then null; end;
 begin perform public.assisted_access_issue(hr,eid,'+261340000101','IN_PERSON_PHONE','Partial mutation recovery','RECOVERY'); raise exception 'partial mutation reissued'; exception when sqlstate 'PT409' then null; end;
 update auth.users set raw_app_meta_data=jsonb_build_object('assisted_access_attempt_id',att) where id=uid;
 insert into auth.sessions(id,user_id,created_at,updated_at) values(old_sid,uid,clock_timestamp(),clock_timestamp());
 if public.assisted_access_session_allowed(uid,old_sid) then raise exception 'pre-finalization session accepted'; end if;
 if not public.assisted_access_reconcile(hr,att) then raise exception 'native proof reconciliation failed'; end if;
 set constraints auth.guard_assisted_auth_commit immediate;
 set constraints auth.guard_assisted_auth_commit deferred;
 if public.assisted_access_finish(att,'SUCCEEDED') then raise exception 'finalization replay succeeded'; end if;
 if public.assisted_access_session_allowed(uid,old_sid) then raise exception 'session from setup resurrected'; end if;
 insert into auth.sessions(id,user_id,created_at,updated_at) values(new_sid,uid,clock_timestamp(),clock_timestamp());
 if not public.assisted_access_session_allowed(uid,new_sid) then raise exception 'fresh session rejected'; end if;
 if public.assisted_access_login_target(v->>'login_identifier')->>'phone'<>'+261340000101' then raise exception 'active resolver failed'; end if;
 -- An attacker cannot add an alternate email authentication route.
 begin update auth.users set email='attacker-assisted@example.test' where id=uid; raise exception 'assisted native email attached'; exception when insufficient_privilege then null; end;
 begin update auth.users set email_change='attacker-assisted@example.test' where id=uid; raise exception 'assisted native email change staged'; exception when insufficient_privilege then null; end;
 -- Direct Auth API changes cannot break the verified phone invariant.
 begin update auth.users set phone='261340000999' where id=uid; raise exception 'unverified phone mutation'; exception when insufficient_privilege then null; end;
 begin update auth.users set encrypted_password='attacker-hash' where id=uid; raise exception 'direct password reset allowed'; exception when insufficient_privilege then null; end;
 begin perform public.assisted_access_issue(mgr,eid,'+261340000101','IN_PERSON_PHONE','Manager recovery','RECOVERY'); raise exception 'manager reset global account'; exception when insufficient_privilege then null; end;
 q:=public.assisted_access_request_recovery(mgr,eid,'Employee forgot their passphrase');
 if jsonb_array_length(public.assisted_access_recovery_requests(other_mgr))<>0 then raise exception 'other agency saw request'; end if;
 if jsonb_array_length(public.assisted_access_recovery_requests(hr))<>1 then raise exception 'HR request missing'; end if;
 -- Recovery still works with new enrollment disabled.
 update private.assisted_access_settings set enrollment_enabled=false;
 v2:=public.assisted_access_issue(hr,eid,'+261340000101','IN_PERSON_PHONE','Identity verified recovery','RECOVERY');
 if (v2->>'expires_at')::timestamptz<>now()+interval '2 hours' then raise exception 'recovery ticket TTL is not two hours'; end if;
 if exists(select 1 from auth.sessions where user_id=uid) or public.assisted_access_session_allowed(uid,new_sid) then raise exception 'reset failed immediate session revocation'; end if;
 r:=public.assisted_access_reserve(v2->>'login_identifier',encode(extensions.digest(v2->>'ticket','sha256'),'hex')); att:=(r->>'attempt_id')::uuid;
 -- A late native recovery with an unchanged old marker must roll back the
 -- entire hash mutation at commit, not merely remain unfinalizable.
 begin update auth.users set encrypted_password='stale-unchanged-marker-hash' where id=uid;
 set constraints auth.guard_assisted_auth_commit immediate; raise exception 'old unchanged marker password committed'; exception when insufficient_privilege then null; end;
 if exists(select 1 from private.assisted_access_attempts where id=att and password_mutation_xid is not null) then raise exception 'failed deferred mutation left proof'; end if;
 -- A marker-only mutation is not evidence of changing the password.
 begin update auth.users set raw_app_meta_data=jsonb_build_object('assisted_access_attempt_id',att) where id=uid; raise exception 'marker without password accepted'; exception when insufficient_privilege then null; end;
 update auth.users set encrypted_password='recovered-native-hash',raw_app_meta_data=jsonb_build_object('assisted_access_attempt_id',att) where id=uid;
 if not public.assisted_access_finish(att,'SUCCEEDED') then raise exception 'recovery failed'; end if;
 set constraints auth.guard_assisted_auth_commit immediate;
 set constraints auth.guard_assisted_auth_commit deferred;
 -- Even a resurrected old native session with the same id is below the cutoff.
 insert into auth.sessions(id,user_id,created_at,updated_at) values(new_sid,uid,now()-interval '1 minute',now());
 if public.assisted_access_session_allowed(uid,new_sid) then raise exception 'old JWT resurrected after reactivation'; end if;
 -- PHONE_CHANGE stages a password while Auth still contains the old phone.
 v2:=public.assisted_access_issue(hr,eid,'+261340000102','IN_PERSON_PHONE','Verified new individual phone','PHONE_CHANGE');
 if (v2->>'expires_at')::timestamptz<>now()+interval '2 hours' then raise exception 'phone change ticket TTL is not two hours'; end if;
 r:=public.assisted_access_reserve(v2->>'login_identifier',encode(extensions.digest(v2->>'ticket','sha256'),'hex')); att:=(r->>'attempt_id')::uuid;
 begin update auth.users set phone='261340000999' where id=uid;
 set constraints auth.guard_assisted_auth_commit immediate; raise exception 'wrong phone-only mutation committed'; exception when insufficient_privilege then null; end;
 update auth.users set encrypted_password='phone-change-native-hash',raw_app_meta_data=jsonb_build_object('assisted_access_attempt_id',att) where id=uid;
 begin set constraints auth.guard_assisted_auth_commit immediate; raise exception 'old phone staging committed'; exception when insufficient_privilege then null; end;
 update auth.users set phone='261340000102',phone_confirmed_at=now() where id=uid;
 if not public.assisted_access_finish(att,'SUCCEEDED') then raise exception 'phone change failed'; end if;
 set constraints auth.guard_assisted_auth_commit immediate;
 set constraints auth.guard_assisted_auth_commit deferred;
 if (select auth_user_id from public.profiles where id=pid)<>uid then raise exception 'phone change changed native identity'; end if;
 perform set_config('test.assisted_uid',uid::text,true); perform set_config('test.assisted_pid',pid::text,true); perform set_config('test.assisted_sid',new_sid::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated','session_id',new_sid)::text,true);
 -- Test quota persistence across attempts, with no identifying cleartext.
 for n in 1..5 loop if not (public.assisted_access_rate_limit(repeat('a',64),repeat('b',64),'LOGIN')->>'allowed')::boolean then raise exception 'legitimate quota too low'; end if; end loop;
 if (public.assisted_access_rate_limit(repeat('a',64),repeat('b',64),'LOGIN')->>'allowed')::boolean then raise exception 'identifier quota bypass'; end if;
 if not (public.assisted_access_rate_limit(repeat('c',64),repeat('b',64),'LOGIN')->>'allowed')::boolean then raise exception 'shared IP blocked prematurely'; end if;
 -- A shared operator/office IP serves a payday wave; once saturated it creates no new identifier keys.
 for n in 1..120 loop if not (public.assisted_access_rate_limit(lpad(to_hex(n),64,'d'),repeat('e',64),'LOGIN')->>'allowed')::boolean then raise exception 'shared IP blocked under 1000 logins'; end if; end loop;
 update private.assisted_access_rate_limits set attempts=1000 where key='LOGIN:ip:'||repeat('e',64);
 if (public.assisted_access_rate_limit(repeat('f',64),repeat('e',64),'LOGIN')->>'allowed')::boolean then raise exception 'shared IP quota bypass'; end if;
 if exists(select 1 from private.assisted_access_rate_limits where key='LOGIN:id:'||repeat('f',64)) then raise exception 'saturated IP still stores identifier keys'; end if;
 if not (public.assisted_access_rate_limit(repeat('f',64),repeat('e',64),'TICKET')->>'allowed')::boolean then raise exception 'ticket quota shared with login'; end if;
 update private.assisted_access_rate_limits set attempts=300 where key='TICKET:ip:'||repeat('e',64);
 if (public.assisted_access_rate_limit(repeat('0',64),repeat('e',64),'TICKET')->>'allowed')::boolean then raise exception 'ticket shared IP quota bypass'; end if;
 if exists(select 1 from public.audit_logs where resource_type='assisted_access' and (metadata::text like '%'||(v->>'ticket')||'%' or metadata::text like '%261340000101%')) then raise exception 'secret in audit'; end if;
 -- Legacy email authorization remains outside this additional gate.
 if not public.assisted_access_session_allowed(legacy_uid,null) then raise exception 'legacy account affected'; end if;
end $$;
set local role authenticated;
do $$ begin
 if exists(select 1 from public.profiles where id=current_setting('test.assisted_pid')::uuid) then raise exception 'old JWT reads profile via REST'; end if;
 if exists(select 1 from public.employees where profile_id=current_setting('test.assisted_pid')::uuid) then raise exception 'old JWT reads employment'; end if;
 if private.current_profile_id() is not null then raise exception 'old JWT enters definer RPC'; end if;
 begin perform public.assisted_access_login_target('MP-0000000000000000'); raise exception 'authenticated resolver exposed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
\echo 'assisted access registry/session assertions passed'

\set ON_ERROR_STOP on
-- Per-recipient publication follow-up: statuses, consultation journal, scopes and retention.
begin;
set local timezone='UTC';
create temporary table tracking_result (
  import_id uuid, agency_id uuid, agency_name text, period_start date, period_end date, published_at timestamptz,
  employee_id uuid, matricule text, full_name text, channel text, notification_status text,
  failure_reason text, notified_at timestamptz, account_status text, first_viewed_at timestamptz, last_viewed_at timestamptz
) on commit drop;
grant all on tracking_result to authenticated;
do $$
declare a uuid; b uuid; actor uuid; other_mgr uuid; hr uuid;
  mgr_auth uuid:=gen_random_uuid(); other_auth uuid:=gen_random_uuid(); hr_auth uuid:=gen_random_uuid(); emp_auth uuid:=gen_random_uuid();
  e1 uuid; e2 uuid; e3 uuid; e4 uuid; e1_profile uuid; i uuid; j uuid; fp text; rev integer; life integer;
  slip1 uuid; slip2 uuid; slip3 uuid; n integer; first_seen timestamptz; r record;
begin
 insert into public.agencies(name,code) values('Tracking A','PTA-'||gen_random_uuid()) returning id into a;
 insert into public.agencies(name,code) values('Tracking B','PTB-'||gen_random_uuid()) returning id into b;
 insert into auth.users(id,email,email_confirmed_at) values
  (mgr_auth,gen_random_uuid()||'@tracking.test',now()),(other_auth,gen_random_uuid()||'@tracking.test',now()),(hr_auth,gen_random_uuid()||'@tracking.test',now());
 insert into public.profiles(auth_user_id,email,full_name,role) values(mgr_auth,gen_random_uuid()||'@tracking.test','Responsable A','agency_manager') returning id into actor;
 insert into public.profiles(auth_user_id,email,full_name,role) values(other_auth,gen_random_uuid()||'@tracking.test','Responsable B','agency_manager') returning id into other_mgr;
 insert into public.profiles(auth_user_id,email,full_name,role) values(hr_auth,gen_random_uuid()||'@tracking.test','RH Suivi','hr_central') returning id into hr;
 insert into public.agency_memberships(profile_id,agency_id) values(actor,a),(other_mgr,b);

 e1:=public.agency_create_employee(actor,a,'PT-001','pt-active@example.test','Salarie Actif');
 e2:=public.agency_create_employee(actor,a,'PT-002','pt-invited@example.test','Salarie Invite');
 e3:=public.agency_create_employee(actor,a,'PT-003','pt-manual@example.test','Salarie Manuel','EMAIL_LINK','MANUAL');
 e4:=public.agency_create_employee(actor,a,'PT-004','pt-departed@example.test','Salarie Parti');
 select revision into rev from public.employees where id=e4;
 select revision into life from public.employee_employment_lifecycle where employee_id=e4;
 perform public.agency_depart_employee(actor,e4,rev,life,'2026-10-19','Fin de contrat');

 -- E1 has signed in at least once; E2 only has a pending invitation.
 insert into auth.users(id,email,email_confirmed_at,last_sign_in_at) values(emp_auth,'pt-active@example.test',now(),now());
 insert into public.profiles(auth_user_id,email,full_name,role) values(emp_auth,'pt-active@example.test','Salarie Actif','employee') returning id into e1_profile;
 update public.employees set profile_id=e1_profile where id=e1;
 insert into public.employee_invitations(agency_id,employee_id,email,full_name,invited_by,token_hash,expires_at)
 values(a,'PT-002','pt-invited@example.test','Salarie Invite',actor,encode(gen_random_bytes(32),'hex'),now()+interval '7 days');

 insert into public.payroll_imports(agency_id,period_start,period_end,uploaded_by,source_filename,status) values(a,'2026-11-01','2026-11-30',actor,'nov.xlsx','READY_FOR_PREVIEW') returning id into i;
 insert into public.payroll_import_rows(import_id,agency_id,employee_id,employee_email,employee_name,normalized_data) values
  (i,a,'PT-001','pt-active@example.test','Salarie Actif','{"grossAmount":100,"deductionsTotal":10,"netAmount":90}'),
  (i,a,'PT-002','pt-invited@example.test','Salarie Invite','{"grossAmount":100,"deductionsTotal":10,"netAmount":90}'),
  (i,a,'PT-003','pt-manual@example.test','Salarie Manuel','{"grossAmount":100,"deductionsTotal":10,"netAmount":90}'),
  (i,a,'PT-004','pt-departed@example.test','Salarie Parti','{"grossAmount":100,"deductionsTotal":10,"netAmount":90}');
 fp:=public.review_payroll_import(i)->>'fingerprint';
 perform public.approve_departed_payroll(hr,i,fp);
 perform public.publish_payroll_import_reviewed(i,actor,a,fp);
 select id into slip1 from public.payslips where employee_id=e1;
 select id into slip2 from public.payslips where employee_id=e2;
 select id into slip3 from public.payslips where employee_id=e3;
 if (select count(*) from public.notifications where payroll_import_id=i)<>3 then raise exception 'manual employee notified by email'; end if;
 update public.notifications set status='SENT',sent_at=now(),failure_reason=null where payroll_import_id=i and resource_id=slip1;
 update public.notifications set status='FAILED',failed_at=now(),failure_reason='Échec d’envoi de l’email.' where payroll_import_id=i and resource_id=slip2;
 update public.notifications set status='FAILED',failed_at=now(),failure_reason='Salarié parti sans compte activé : non notifié.'
  where payroll_import_id=i and resource_id=(select id from public.payslips where employee_id=e4);

 -- Privileges: no anonymous access, journal table invisible to application roles.
 if has_function_privilege('anon','public.payroll_publication_tracking(uuid,uuid,date,date)','EXECUTE')
  or has_function_privilege('anon','public.record_payslip_view(uuid)','EXECUTE') then raise exception 'anon can execute tracking functions'; end if;
 if has_table_privilege('authenticated','private.payslip_views','SELECT') or has_table_privilege('service_role','private.payslip_views','SELECT') then raise exception 'payslip_views readable'; end if;

 -- Agency manager: per-recipient statuses of the own import only.
 perform set_config('request.jwt.claim.sub',mgr_auth::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',mgr_auth,'role','authenticated')::text,true);
 execute 'set local role authenticated';
 insert into tracking_result select * from public.payroll_publication_tracking(i);
 begin perform public.payroll_publication_tracking(); raise exception 'manager listed all agencies'; exception when insufficient_privilege then null; end;
 begin perform count(*) from private.payslip_views; raise exception 'manager read payslip_views'; exception when insufficient_privilege then null; end;
 execute 'reset role';
 if (select count(*) from tracking_result)<>4 then raise exception 'expected 4 recipients, got %',(select count(*) from tracking_result); end if;
 select * into r from tracking_result where matricule='PT-001';
 if r.channel<>'EMAIL' or r.notification_status<>'SENT' or r.notified_at is null or r.account_status<>'ACTIVE' or r.first_viewed_at is not null or r.failure_reason is not null then raise exception 'active recipient wrong: %',row_to_json(r); end if;
 select * into r from tracking_result where matricule='PT-002';
 if r.notification_status<>'FAILED' or r.failure_reason<>'Échec d’envoi de l’email.' or r.account_status<>'INVITATION_PENDING' then raise exception 'failed recipient wrong: %',row_to_json(r); end if;
 select * into r from tracking_result where matricule='PT-003';
 if r.channel<>'MANUAL' or r.notification_status<>'MANUAL' or r.account_status<>'NOT_ACTIVATED' then raise exception 'manual recipient wrong: %',row_to_json(r); end if;
 select * into r from tracking_result where matricule='PT-004';
 if r.notification_status<>'DEPARTED_NOT_NOTIFIED' or r.failure_reason is not null then raise exception 'departed recipient wrong: %',row_to_json(r); end if;
 if (select count(distinct agency_name) from tracking_result where agency_name='Tracking A')<>1 then raise exception 'agency name missing'; end if;

 -- Another agency's manager is refused.
 perform set_config('request.jwt.claim.sub',other_auth::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',other_auth,'role','authenticated')::text,true);
 execute 'set local role authenticated';
 begin perform public.payroll_publication_tracking(i); raise exception 'other agency manager read import'; exception when insufficient_privilege then null; end;
 execute 'reset role';

 -- Employee: records own openings only and sees nothing of the follow-up.
 perform set_config('request.jwt.claim.sub',emp_auth::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',emp_auth,'role','authenticated')::text,true);
 execute 'set local role authenticated';
 if not public.record_payslip_view(slip1) then raise exception 'own view not recorded'; end if;
 if public.record_payslip_view(slip2) then raise exception 'other employee payslip recorded'; end if;
 if public.record_payslip_view(gen_random_uuid()) then raise exception 'unknown payslip recorded'; end if;
 begin perform public.payroll_publication_tracking(i); raise exception 'employee read tracking'; exception when insufficient_privilege then null; end;
 begin perform count(*) from private.payslip_views; raise exception 'employee read payslip_views'; exception when insufficient_privilege then null; end;
 execute 'reset role';
 if (select count(*) from private.payslip_views where payslip_id=slip1 and employee_id=e1 and agency_id=a)<>1 then raise exception 'view row missing'; end if;
 if exists(select 1 from private.payslip_views where payslip_id=slip2) then raise exception 'foreign view stored'; end if;

 -- Later openings move last_viewed_at only.
 update private.payslip_views set first_viewed_at=now()-interval '2 hours',last_viewed_at=now()-interval '2 hours' where payslip_id=slip1;
 select first_viewed_at into first_seen from private.payslip_views where payslip_id=slip1;
 execute 'set local role authenticated';
 perform public.record_payslip_view(slip1);
 execute 'reset role';
 if not exists(select 1 from private.payslip_views where payslip_id=slip1 and first_viewed_at=first_seen and last_viewed_at=now()) then raise exception 'last view not refreshed'; end if;

 -- Central HR: all agencies, filtered by agency and period.
 perform set_config('request.jwt.claim.sub',hr_auth::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',hr_auth,'role','authenticated')::text,true);
 execute 'set local role authenticated';
 select count(*) into n from public.payroll_publication_tracking(null,a,'2026-11-01','2026-11-30');
 if n<>4 then raise exception 'HR agency view expected 4, got %',n; end if;
 select count(*) into n from public.payroll_publication_tracking(null,a,'2026-11-01','2026-11-30') t where t.matricule='PT-001' and t.first_viewed_at is not null;
 if n<>1 then raise exception 'HR does not see the consultation'; end if;
 select count(*) into n from public.payroll_publication_tracking(null,b,'2026-11-01','2026-11-30');
 if n<>0 then raise exception 'agency filter ignored'; end if;
 select count(*) into n from public.payroll_publication_tracking(null,a,'2026-12-01','2026-12-31');
 if n<>0 then raise exception 'period filter ignored'; end if;
 select count(*) into n from public.payroll_publication_tracking(i,b);
 if n<>0 then raise exception 'import/agency mismatch returned rows'; end if;
 begin perform public.payroll_publication_tracking(null,null,'2026-11-30','2026-11-01'); raise exception 'inverted period accepted'; exception when sqlstate '22023' then null; end;
 execute 'reset role';

 -- Partial republication: new version is not yet viewed; HR keeps one current row per employee.
 insert into public.payroll_imports(agency_id,period_start,period_end,uploaded_by,source_filename,status) values(a,'2026-11-01','2026-11-30',actor,'nov-v2.xlsx','READY_FOR_PREVIEW') returning id into j;
 insert into public.payroll_import_rows(import_id,agency_id,employee_id,employee_email,employee_name,normalized_data) values
  (j,a,'PT-001','pt-active@example.test','Salarie Actif','{"grossAmount":120,"deductionsTotal":10,"netAmount":110}');
 perform public.publish_payroll_import_reviewed(j,actor,a,public.review_payroll_import(j)->>'fingerprint');
 execute 'set local role authenticated';
 select count(*) into n from public.payroll_publication_tracking(j) t where t.first_viewed_at is null;
 if n<>1 then raise exception 'republished version reported as viewed'; end if;
 select count(*) into n from public.payroll_publication_tracking(i) t where t.matricule='PT-001' and t.first_viewed_at is not null;
 if n<>1 then raise exception 'history lost the earlier consultation'; end if;
 select count(*) into n from public.payroll_publication_tracking(null,a,'2026-11-01','2026-11-30');
 if n<>4 then raise exception 'HR current view expected 4 rows after partial republication, got %',n; end if;
 select count(*) into n from public.payroll_publication_tracking(null,a,'2026-11-01','2026-11-30') t where t.import_id=j;
 if n<>1 then raise exception 'HR current view does not use the latest version'; end if;
 execute 'reset role';

 -- Retention: expired payslips leave the follow-up and the purge removes their journal.
 update public.payslips set published_at=now()-interval '2 years' where id=slip1;
 execute 'set local role authenticated';
 select count(*) into n from public.payroll_publication_tracking(i) t where t.matricule='PT-001';
 if n<>0 then raise exception 'expired payslip still tracked'; end if;
 execute 'reset role';
 perform private.purge_expired_payroll(1000, now());
 if exists(select 1 from private.payslip_views where payslip_id=slip1) then raise exception 'view journal survived retention purge'; end if;
 perform set_config('request.jwt.claims','{}',true);
 perform set_config('request.jwt.claim.sub','',true);
end $$;
rollback;

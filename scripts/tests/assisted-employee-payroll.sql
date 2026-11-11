\set ON_ERROR_STOP on
begin;
set local timezone='UTC';
insert into public.agencies(id,name,code) values ('ad110000-0000-4000-8000-000000000001','Assisted payroll test','ASSISTED-TEST');
insert into auth.users(id,email) values ('ad120000-0000-4000-8000-000000000001','assisted-manager@example.test');
insert into public.profiles(id,auth_user_id,email,full_name,role) values ('ad130000-0000-4000-8000-000000000001','ad120000-0000-4000-8000-000000000001','assisted-manager@example.test','Test manager','agency_manager');
insert into public.agency_memberships(profile_id,agency_id) values ('ad130000-0000-4000-8000-000000000001','ad110000-0000-4000-8000-000000000001');
update private.assisted_access_settings set enrollment_enabled=true,agency_ids=array['ad110000-0000-4000-8000-000000000001'::uuid];
set local role service_role;
do $$
declare a uuid:='ad110000-0000-4000-8000-000000000001'; m uuid:='ad130000-0000-4000-8000-000000000001'; i uuid; fp text; e1 uuid; e2 uuid; cnt integer;
begin
 e1:=public.agency_create_employee(m,a,'001',null,'Manual 1','ASSISTED_PASSWORD','MANUAL');
 e2:=public.agency_create_employee(m,a,'002',null,'Manual 2','ASSISTED_PASSWORD','MANUAL');
 perform public.agency_create_employee(m,a,'005','mixed-email@example.test','Email worker');
 if e1=e2 then raise exception 'nullable email merged identities'; end if;
 begin perform public.agency_create_employee(m,a,'003',null,'Email required','EMAIL_LINK','EMAIL'); raise exception 'email mode accepted null'; exception when sqlstate '22023' then null; end;
 i:=public.agency_preview_employee_import(m,a,'[{"row_number":2,"matricule":"001","nom_complet":"Manual 1","email":null,"requested_access_mode":"ASSISTED_PASSWORD","notification_mode":"MANUAL","issues":[]},{"row_number":3,"matricule":"002","nom_complet":"Manual 2","email":null,"requested_access_mode":"ASSISTED_PASSWORD","notification_mode":"MANUAL","issues":[]}]');
 if exists(select 1 from public.employee_import_rows where import_id=i and classification<>'IDENTICAL') then raise exception 'null emails classified as duplicate/conflict'; end if;
 select fingerprint into fp from public.employee_imports where id=i;
 if public.agency_commit_employee_import(m,i,fp)<>0 then raise exception 'identical rows re-created'; end if;
 i:=public.agency_preview_employee_import(m,a,'[{"row_number":2,"matricule":"004","nom_complet":"Manual 4","email":null,"requested_access_mode":"ASSISTED_PASSWORD","notification_mode":"MANUAL","issues":[]}]');
 select fingerprint into fp from public.employee_imports where id=i;
 if public.agency_commit_employee_import(m,i,fp)<>1 then raise exception 'manual creation import failed'; end if;
 if exists(select 1 from public.employee_invitations where agency_id=a) then raise exception 'manual import provisioned invitation'; end if;
 cnt:=jsonb_array_length(public.queue_agency_invitations(m,a,array[e1,e2],gen_random_uuid()));
 if cnt<>0 then raise exception 'manual dossiers queued email invitations'; end if;
 insert into public.payroll_imports(agency_id,uploaded_by,source_filename,period_start,period_end,status,valid_row_count,invalid_row_count,unknown_employee_count)
 values(a,m,'manual-test.xlsx','2026-11-01','2026-11-30','READY_FOR_PREVIEW',3,0,0) returning id into i;
 insert into public.payroll_import_rows(import_id,agency_id,employee_id,employee_email,employee_name,normalized_data,pay_items) values
 (i,a,'001',null,'Manual 1','{"employeeId":"001","email":null,"grossAmount":100,"deductionsTotal":10,"netAmount":90}','[]'),
 (i,a,'002',null,'Manual 2','{"employeeId":"002","email":null,"grossAmount":100,"deductionsTotal":10,"netAmount":90}','[]'),
 (i,a,'005','mixed-email@example.test','Email worker','{"employeeId":"005","email":"mixed-email@example.test","grossAmount":100,"deductionsTotal":10,"netAmount":90}','[]');
 fp:=public.review_payroll_import(i)->>'fingerprint';
 perform public.publish_payroll_import_reviewed(i,m,a,fp);
 if (select count(*) from public.payslip_versions where import_id=i)<>3 then raise exception 'manual payslips not published'; end if;
 if (select count(*) from public.notifications where payroll_import_id=i)<>1 or exists(select 1 from public.notifications where payroll_import_id=i and (recipient_email<>'mixed-email@example.test' or status<>'PENDING')) then raise exception 'mixed publication queued manual email or simulated sent'; end if;
 if (select count(*) from public.employees where agency_id=a and email is null)<>3 then raise exception 'identity/email changed during publication'; end if;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','ad120000-0000-4000-8000-000000000001',true);
do $$
declare s jsonb;
begin
 select public.payroll_publication_summary(id) into s from public.payroll_imports where agency_id='ad110000-0000-4000-8000-000000000001' and status='PUBLISHED';
 if s is null or (s->>'publishedCount')::int<>3 or (s->>'manualNotificationCount')::int<>2 or (s->>'emailAcceptedCount')::int<>0 or (s->>'emailFailedCount')::int<>0 or (s->>'emailPendingCount')::int<>1 then raise exception 'manual summary inaccurate'; end if;
end $$;
reset role;
rollback;

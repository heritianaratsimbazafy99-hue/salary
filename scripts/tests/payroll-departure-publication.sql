\set ON_ERROR_STOP on
-- Departed-employee validation list, cancellation, supersession and departed email gate.
begin;
set local timezone='UTC';
do $$
declare a uuid; actor uuid; hr uuid; hr_auth uuid:=gen_random_uuid(); mgr_auth uuid:=gen_random_uuid();
  current_emp uuid; departed_emp uuid; archived uuid; foreign_agency uuid; i uuid; dup uuid; other uuid; fp text; rev integer; life integer; review jsonb; n integer;
begin
 insert into public.agencies(name,code) values('Departure publication','DPP-'||gen_random_uuid()) returning id into a;
 insert into auth.users(id,email,email_confirmed_at) values(mgr_auth,gen_random_uuid()||'@departure.test',now()),(hr_auth,gen_random_uuid()||'@departure.test',now());
 insert into public.profiles(auth_user_id,email,full_name,role) values(mgr_auth,gen_random_uuid()||'@departure.test','Responsable','agency_manager') returning id into actor;
 insert into public.profiles(auth_user_id,email,full_name,role) values(hr_auth,gen_random_uuid()||'@departure.test','RH Départs','hr_central') returning id into hr;
 insert into public.agency_memberships(profile_id,agency_id) values(actor,a);
 current_emp:=public.agency_create_employee(actor,a,'DPP-001','dpp-current@example.test','Salarie Courant');
 departed_emp:=public.agency_create_employee(actor,a,'DPP-002','dpp-departed@example.test','Salarie Parti');
 select revision into rev from public.employees where id=departed_emp;
 select revision into life from public.employee_employment_lifecycle where employee_id=departed_emp;
 perform public.agency_depart_employee(actor,departed_emp,rev,life,'2026-10-19','Fin de contrat');

 -- A payroll archive starts departed, never current, and belongs to the manager's agency.
 insert into public.agencies(name,code) values('Other agency','DPP-'||gen_random_uuid()) returning id into foreign_agency;
 if has_function_privilege('authenticated','public.agency_create_former_employee(uuid,uuid,text,text,date,text)','EXECUTE')
    or has_function_privilege('anon','public.agency_create_former_employee(uuid,uuid,text,text,date,text)','EXECUTE')
 then raise exception 'archive RPC exposed'; end if;
 execute 'set local role service_role';
 begin perform public.agency_create_former_employee(actor,foreign_agency,'OLD','Former',current_date,'OTHER');
   raise exception 'foreign agency accepted'; exception when insufficient_privilege then null; end;
 begin perform public.agency_create_former_employee(hr,a,'OLD','Former',current_date,'OTHER');
   raise exception 'non manager accepted'; exception when insufficient_privilege then null; end;
 begin perform public.agency_create_former_employee(actor,a,'  ','Former',current_date,'OTHER');
   raise exception 'blank ID accepted'; exception when invalid_parameter_value then null; end;
 begin perform public.agency_create_former_employee(actor,a,'OLD','Former',current_date+2,'OTHER');
   raise exception 'future departure accepted'; exception when invalid_parameter_value then null; end;
 begin perform public.agency_create_former_employee(actor,a,' dpp-001 ','Former',current_date,'OTHER');
   raise exception 'replaced current employment'; exception when unique_violation then null; end;
 archived:=public.agency_create_former_employee(actor,a,' old-001 ','Former',current_date,'CONTRACT_END');
 select revision into rev from public.employees where id=archived;
 select revision into life from public.employee_employment_lifecycle where employee_id=archived;
 begin perform public.agency_request_employee_change(actor,archived,rev,life,'RETURN',current_date::text,'Test return');
   raise exception 'archive return accepted'; exception when sqlstate 'PT409' then
   if sqlerrm<>'archive_only' then raise; end if; end;
 begin perform public.agency_request_employee_change(actor,archived,rev,life,'EMAIL','test@example.test','Test email');
   raise exception 'archive email accepted'; exception when sqlstate 'PT409' then
   if sqlerrm<>'archive_only' then raise; end if; end;
 execute 'reset role';
 if not exists (select 1 from public.employees e join public.employee_employment_lifecycle l on l.employee_id=e.id
   where e.id=archived and e.agency_id=a and e.employee_id='OLD-001' and not e.is_active and e.profile_id is null
   and e.email is null and e.requested_access_mode='NONE' and e.notification_mode='MANUAL'
   and l.state='DEPARTED' and l.departed_on=current_date and l.departure_reason='CONTRACT_END')
   or (select count(*) from public.employee_employment_episodes where employee_id=archived)<>1
   or exists(select 1 from public.employee_employment_episodes where employee_id=archived and state<>'DEPARTED')
 then raise exception 'archive lifecycle or access incorrect'; end if;
 begin update public.employees set is_active=true where id=archived;
   raise exception 'archive reactivated'; exception when check_violation then null; end;

 -- Email gate: departed without an activated account is never emailed.
 if not public.payroll_email_delivery_allowed(a,'dpp-current@example.test') then raise exception 'current employee email blocked'; end if;
 if public.payroll_email_delivery_allowed(a,'dpp-departed@example.test') then raise exception 'departed employee without account emailed'; end if;

 -- No departed line: approval is refused with its own code.
 insert into public.payroll_imports(agency_id,period_start,period_end,uploaded_by,source_filename,status) values(a,'2026-09-01','2026-09-30',actor,'sept.xlsx','READY_FOR_PREVIEW') returning id into other;
 insert into public.payroll_import_rows(import_id,agency_id,employee_id,employee_email,employee_name,normalized_data) values(other,a,'DPP-001','dpp-current@example.test','Salarie Courant','{"grossAmount":100,"deductionsTotal":10,"netAmount":90}');
 if (public.review_payroll_import(other)->'departureApproval'->>'required')::boolean then raise exception 'approval required without departed'; end if;
 begin perform public.approve_departed_payroll(hr,other,public.review_payroll_import(other)->>'fingerprint'); raise exception 'approval without departed accepted'; exception when sqlstate 'PT410' then null; end;

 -- Two pending imports for November, one with a departed employee.
 insert into public.payroll_imports(agency_id,period_start,period_end,uploaded_by,source_filename,status) values(a,'2026-11-01','2026-11-30',actor,'nov.xlsx','READY_FOR_PREVIEW') returning id into i;
 insert into public.payroll_import_rows(import_id,agency_id,employee_id,employee_email,employee_name,normalized_data) values
  (i,a,'DPP-001','dpp-current@example.test','Salarie Courant','{"grossAmount":100,"deductionsTotal":10,"netAmount":90}'),
  (i,a,'DPP-002','dpp-departed@example.test','Salarie Parti','{"grossAmount":200,"deductionsTotal":20,"netAmount":180}');
 insert into public.payroll_imports(agency_id,period_start,period_end,uploaded_by,source_filename,status) values(a,'2026-11-01','2026-11-30',actor,'nov-bis.xlsx','READY_FOR_PREVIEW') returning id into dup;

 review:=public.review_payroll_import(i);
 if not (review->'departureApproval'->>'required')::boolean or (review->'departureApproval'->>'approved')::boolean then raise exception 'departure approval state wrong: %', review->'departureApproval'; end if;
 if (select r->>'departedOn' from jsonb_array_elements(review->'recipients') r where r->>'employeeId'='DPP-002')<>'2026-10-19' then raise exception 'departure date missing from review'; end if;
 if (review->'period'->>'pendingImportCount')::integer<>1 then raise exception 'duplicate pending import not reported'; end if;

 -- HR sees the pending validation; a manager cannot list them.
 perform set_config('request.jwt.claim.sub',hr_auth::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',hr_auth,'role','authenticated')::text,true);
 execute 'set local role authenticated';
 if exists(select 1 from public.hr_employee_directory(a) where employee_id=archived)
    or not exists(select 1 from public.hr_employee_directory(a) where employee_id=current_emp)
 then raise exception 'HR directory includes archive or hides current employee'; end if;
 select count(*) into n from public.hr_pending_departure_approvals() p where p.import_id=i and p.departed_count=1;
 if n<>1 then raise exception 'pending validation not listed for HR'; end if;
 perform set_config('request.jwt.claim.sub',mgr_auth::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',mgr_auth,'role','authenticated')::text,true);
 begin perform public.hr_pending_departure_approvals(); raise exception 'manager listed HR validations'; exception when insufficient_privilege then null; end;
 execute 'reset role';
 perform set_config('request.jwt.claims','{}',true);
 perform set_config('request.jwt.claim.sub','',true);

 fp:=review->>'fingerprint';
 begin perform public.publish_payroll_import_reviewed(i,actor,a,fp); raise exception 'publication without approval'; exception when sqlstate 'PT428' then null; end;
 perform public.approve_departed_payroll(hr,i,fp);
 if not (public.review_payroll_import(i)->'departureApproval'->>'approved')::boolean then raise exception 'approval not reflected in review'; end if;
 if public.review_payroll_import(i)->'departureApproval'->>'approvedByName'<>'RH Départs' then raise exception 'approver name missing'; end if;

 -- Publishing supersedes the other pending import of the same period.
 perform public.publish_payroll_import_reviewed(i,actor,a,fp);
 if not exists(select 1 from public.payroll_imports where id=dup and status='SUPERSEDED' and superseded_reason='REPLACED' and superseded_by=actor) then raise exception 'duplicate import not superseded'; end if;
 if not exists(select 1 from public.payroll_imports where id=other and status='READY_FOR_PREVIEW') then raise exception 'other period import touched'; end if;

 -- Cancellation by the agency manager; terminal states cannot be cancelled.
 perform public.cancel_payroll_import(actor,other);
 if not exists(select 1 from public.payroll_imports where id=other and status='SUPERSEDED' and superseded_reason='CANCELLED') then raise exception 'cancellation not recorded'; end if;
 begin perform public.cancel_payroll_import(actor,other); raise exception 'cancelled twice'; exception when sqlstate 'PT409' then null; end;
 begin perform public.cancel_payroll_import(actor,i); raise exception 'published import cancelled'; exception when sqlstate 'PT409' then null; end;
 begin perform public.publish_payroll_import_reviewed(other,actor,a,public.review_payroll_import(other)->>'fingerprint'); raise exception 'cancelled import published'; exception when sqlstate 'P0001' then null; end;
 begin perform public.cancel_payroll_import(gen_random_uuid(),dup); raise exception 'unknown actor cancelled'; exception when insufficient_privilege or sqlstate 'PT409' then null; end;
end $$;
rollback;

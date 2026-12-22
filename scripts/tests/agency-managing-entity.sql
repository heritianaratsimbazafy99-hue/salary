\set ON_ERROR_STOP on
begin;
set local timezone = 'UTC';
-- Rollback-only checks: managing entity of an agency (default, six-argument save RPC and its
-- audit, legacy five-argument RPC, grants) and the caller-scoped brand lookup.
insert into public.agencies(id,name,code) values
('b7000000-0000-4000-8000-000000000001','Entity Default','ME-DEFAULT-TEST');
insert into public.agencies(id,name,code,managing_entity) values
('b7000000-0000-4000-8000-000000000002','Entity Smile','ME-SMILE-TEST','smilebox'),
('b7000000-0000-4000-8000-000000000003','Entity Scope','ME-SCOPE-TEST','smilebox'),
('b7000000-0000-4000-8000-000000000004','Entity Elsewhere','ME-ELSEWHERE-TEST','smilebox');
insert into auth.users(id,email) values
('b7100000-0000-4000-8000-000000000001','me-test-hr@example.test'),
('b7100000-0000-4000-8000-000000000002','me-test-manager@example.test'),
('b7100000-0000-4000-8000-000000000003','me-test-employee@example.test'),
('b7100000-0000-4000-8000-000000000004','me-test-team@example.test'),
('b7100000-0000-4000-8000-000000000005','me-test-unlinked@example.test');
insert into public.profiles(id,auth_user_id,email,full_name,role) values
('b7200000-0000-4000-8000-000000000001','b7100000-0000-4000-8000-000000000001','me-test-hr@example.test','RH','hr_central'),
('b7200000-0000-4000-8000-000000000002',null,'me-test-super@example.test','Super','super_admin'),
('b7200000-0000-4000-8000-000000000003','b7100000-0000-4000-8000-000000000002','me-test-manager@example.test','Responsable','agency_manager'),
('b7200000-0000-4000-8000-000000000004','b7100000-0000-4000-8000-000000000003','me-test-employee@example.test','Salarie','employee'),
('b7200000-0000-4000-8000-000000000005','b7100000-0000-4000-8000-000000000005','me-test-unlinked@example.test','Sans agence','employee');
insert into public.agency_memberships(profile_id,agency_id) values
('b7200000-0000-4000-8000-000000000003','b7000000-0000-4000-8000-000000000001');
-- One person employed by two agencies run by different entities.
insert into public.employees(id,agency_id,profile_id,employee_id,email,full_name) values
('b7300000-0000-4000-8000-000000000001','b7000000-0000-4000-8000-000000000001','b7200000-0000-4000-8000-000000000004','ME-A','me-test-employee@example.test','Salarie'),
('b7300000-0000-4000-8000-000000000002','b7000000-0000-4000-8000-000000000002','b7200000-0000-4000-8000-000000000004','ME-B','me-test-employee@example.test','Salarie');

do $$
declare
 hr constant uuid := 'b7200000-0000-4000-8000-000000000001';
 super constant uuid := 'b7200000-0000-4000-8000-000000000002';
 manager constant uuid := 'b7200000-0000-4000-8000-000000000003';
 employee constant uuid := 'b7200000-0000-4000-8000-000000000004';
 a constant uuid := 'b7000000-0000-4000-8000-000000000001';
 b constant uuid := 'b7000000-0000-4000-8000-000000000002';
 c constant uuid := 'b7000000-0000-4000-8000-000000000003';
 six constant text := 'public.admin_save_agency(uuid,uuid,text,text,boolean,public.managing_entity)';
 created uuid; legacy uuid; site uuid; meta jsonb;
begin
 -- Grants: the six-argument RPC is a service endpoint; the lookup is for signed-in users only.
 if has_function_privilege('authenticated',six,'execute') or has_function_privilege('anon',six,'execute')
  or not has_function_privilege('service_role',six,'execute') then raise exception 'six-argument agency RPC grants wrong'; end if;
 if has_function_privilege('anon','public.current_brand_entities()','execute')
  or not has_function_privilege('authenticated','public.current_brand_entities()','execute') then raise exception 'brand lookup grants wrong'; end if;
 if has_table_privilege('authenticated','public.agencies','update') or has_table_privilege('authenticated','public.agencies','insert') then raise exception 'direct agency writes'; end if;

 -- Default: an agency saved without an entity is run by Madajob.
 if (select managing_entity from public.agencies where id=a) is distinct from 'madajob'::public.managing_entity then raise exception 'default entity is not madajob'; end if;

 -- Six-argument create writes the entity and audits it.
 created := public.admin_save_agency(hr,null,' Entity Created ','me-created-test',true,'smilebox'::public.managing_entity);
 if (select managing_entity from public.agencies where id=created) is distinct from 'smilebox'::public.managing_entity
  or (select code from public.agencies where id=created) is distinct from 'ME-CREATED-TEST'
  or (select name from public.agencies where id=created) is distinct from 'Entity Created' then raise exception 'six-argument create did not write the agency'; end if;
 select metadata into meta from public.audit_logs where resource_id=created and action='agency.created' and actor_profile_id=hr and resource_type='agency';
 if meta is null or meta->>'managing_entity' is distinct from 'smilebox'
  or not (meta ? 'previous_managing_entity') or meta->>'previous_managing_entity' is not null then raise exception 'create audit entity wrong: %', meta; end if;

 -- Six-argument update reassigns the entity and audits before/after.
 perform public.admin_save_agency(hr,created,'Entity Created','ME-CREATED-TEST',true,'madajob'::public.managing_entity);
 if (select managing_entity from public.agencies where id=created) is distinct from 'madajob'::public.managing_entity then raise exception 'six-argument update did not write the entity'; end if;
 if not exists(select 1 from public.audit_logs where resource_id=created and action='agency.updated' and actor_profile_id=hr
   and metadata->>'previous_managing_entity'='smilebox' and metadata->>'managing_entity'='madajob') then raise exception 'update audit entity missing'; end if;

 -- A missing or unknown entity is refused and nothing is written.
 begin perform public.admin_save_agency(hr,null,'Entity Null','ME-NULL-TEST',true,null::public.managing_entity); raise exception 'null entity accepted on create';
 exception when others then if sqlerrm <> 'invalid_input' then raise; end if; end;
 begin perform public.admin_save_agency(hr,created,'Entity Created','ME-CREATED-TEST',true,null::public.managing_entity); raise exception 'null entity accepted on update';
 exception when others then if sqlerrm <> 'invalid_input' then raise; end if; end;
 begin perform public.admin_save_agency(hr,null,'Entity Trio','ME-TRIO-TEST',true,('trio'::text)::public.managing_entity); raise exception 'unknown entity accepted';
 exception when invalid_text_representation then null; end;
 if exists(select 1 from public.agencies where code in ('ME-NULL-TEST','ME-TRIO-TEST'))
  or (select managing_entity from public.agencies where id=created) is distinct from 'madajob'::public.managing_entity then raise exception 'refused entity left a trace'; end if;

 -- Only HR central and super admins may assign an entity.
 begin perform public.admin_save_agency(manager,a,'Entity Default','ME-DEFAULT-TEST',true,'smilebox'::public.managing_entity); raise exception 'agency manager reassigned entity';
 exception when others then if sqlerrm <> 'forbidden' then raise; end if; end;
 begin perform public.admin_save_agency(employee,null,'Entity Employee','ME-EMPLOYEE-TEST',true,'smilebox'::public.managing_entity); raise exception 'employee created agency';
 exception when others then if sqlerrm <> 'forbidden' then raise; end if; end;
 if (select managing_entity from public.agencies where id=a) is distinct from 'madajob'::public.managing_entity
  or exists(select 1 from public.agencies where code='ME-EMPLOYEE-TEST') then raise exception 'forbidden actor changed an agency'; end if;
 perform public.admin_save_agency(super,created,'Entity Created','ME-CREATED-TEST',true,'smilebox'::public.managing_entity);
 if (select managing_entity from public.agencies where id=created) is distinct from 'smilebox'::public.managing_entity then raise exception 'super admin could not assign entity'; end if;

 -- Legacy five-argument RPC (application deployed before the migration): default on create,
 -- existing entity preserved on update.
 legacy := public.admin_save_agency(hr,null,'Entity Legacy','ME-LEGACY-TEST',true);
 if (select managing_entity from public.agencies where id=legacy) is distinct from 'madajob'::public.managing_entity then raise exception 'five-argument create did not default to madajob'; end if;
 perform public.admin_save_agency(hr,b,'Entity Smile Renamed','ME-SMILE-TEST',true);
 if (select managing_entity from public.agencies where id=b) is distinct from 'smilebox'::public.managing_entity
  or (select name from public.agencies where id=b) is distinct from 'Entity Smile Renamed' then raise exception 'five-argument update lost the entity'; end if;
 if (select count(*) from public.audit_logs where actor_profile_id=hr and resource_type='agency') <> 4
  or (select count(*) from public.audit_logs where actor_profile_id=super and resource_type='agency') <> 1 then raise exception 'unexpected agency audit count'; end if;

 -- A scoped HR account (team manager) on a third agency, for the lookup below.
 site := public.hr_save_site(hr,null,c,'Site entite','ME-SITE',true,null);
 perform public.admin_save_hr_access(super,null,'b7100000-0000-4000-8000-000000000004','me-test-team@example.test','Manager RH','team_manager',true,
  jsonb_build_array(jsonb_build_object('agency_id',c,'site_id',site)),null);
end $$;

-- The service endpoint cannot be called with a user session, even by HR central.
select set_config('request.jwt.claims','{"sub":"b7100000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 begin perform public.admin_save_agency('b7200000-0000-4000-8000-000000000001'::uuid,null::uuid,'Entity Direct','ME-DIRECT-TEST',true,'smilebox'::public.managing_entity); raise exception 'authenticated executed agency RPC';
 exception when insufficient_privilege then null; end;
 -- HR central reads every agency through RLS, yet is tied to none: the brand lookup stays empty.
 if (select count(*) from public.agencies where id in ('b7000000-0000-4000-8000-000000000001','b7000000-0000-4000-8000-000000000002')) <> 2 then raise exception 'HR central cannot read agencies'; end if;
 if exists(select 1 from public.current_brand_entities()) then raise exception 'profile without agency got a brand'; end if;
end $$;
reset role;

-- Employee: exactly the agencies employing them, each with its entity; RLS on agencies unchanged.
select set_config('request.jwt.claims','{"sub":"b7100000-0000-4000-8000-000000000003","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 if (select count(*) from public.current_brand_entities()) <> 2
  or not exists(select 1 from public.current_brand_entities() where agency_id='b7000000-0000-4000-8000-000000000001' and managing_entity='madajob')
  or not exists(select 1 from public.current_brand_entities() where agency_id='b7000000-0000-4000-8000-000000000002' and managing_entity='smilebox') then raise exception 'employee brand lookup wrong'; end if;
 if exists(select 1 from public.agencies) then raise exception 'employee reads agencies'; end if;
end $$;
reset role;

-- A past employment stays listed (its payslips keep their issuer) but is no longer current.
update public.employees set is_active=false
 where profile_id=(select id from public.profiles where auth_user_id='b7100000-0000-4000-8000-000000000003')
   and agency_id='b7000000-0000-4000-8000-000000000002';
select set_config('request.jwt.claims','{"sub":"b7100000-0000-4000-8000-000000000003","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 if (select count(*) from public.current_brand_entities()) <> 2
  or not exists(select 1 from public.current_brand_entities() where agency_id='b7000000-0000-4000-8000-000000000001' and is_current)
  or not exists(select 1 from public.current_brand_entities() where agency_id='b7000000-0000-4000-8000-000000000002' and managing_entity='smilebox' and not is_current) then raise exception 'past employment not flagged'; end if;
end $$;
reset role;
update public.employees set is_active=true
 where profile_id=(select id from public.profiles where auth_user_id='b7100000-0000-4000-8000-000000000003')
   and agency_id='b7000000-0000-4000-8000-000000000002';

-- Agency manager: only the agency they run.
select set_config('request.jwt.claims','{"sub":"b7100000-0000-4000-8000-000000000002","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 if (select count(*) from public.current_brand_entities()) <> 1
  or not exists(select 1 from public.current_brand_entities() where agency_id='b7000000-0000-4000-8000-000000000001' and managing_entity='madajob') then raise exception 'manager brand lookup wrong'; end if;
end $$;
reset role;

-- Scoped HR account: only the agency of its scope.
select set_config('request.jwt.claims','{"sub":"b7100000-0000-4000-8000-000000000004","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 if (select count(*) from public.current_brand_entities()) <> 1
  or not exists(select 1 from public.current_brand_entities() where agency_id='b7000000-0000-4000-8000-000000000003' and managing_entity='smilebox') then raise exception 'scoped HR brand lookup wrong'; end if;
end $$;
reset role;

-- Employee profile without any employment, then a session matching no profile: nothing.
select set_config('request.jwt.claims','{"sub":"b7100000-0000-4000-8000-000000000005","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 if exists(select 1 from public.current_brand_entities()) then raise exception 'unlinked employee got a brand'; end if;
end $$;
reset role;
select set_config('request.jwt.claims','{"sub":"b7100000-0000-4000-8000-0000000000ff","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 if exists(select 1 from public.current_brand_entities()) then raise exception 'unknown session got a brand'; end if;
end $$;
reset role;

-- Anonymous visitors can call neither function.
select set_config('request.jwt.claims','{"role":"anon"}',true);
set local role anon;
do $$ begin
 begin perform 1 from public.current_brand_entities(); raise exception 'anon executed brand lookup';
 exception when insufficient_privilege then null; end;
 begin perform public.admin_save_agency('b7200000-0000-4000-8000-000000000001'::uuid,null::uuid,'Entity Anon','ME-ANON-TEST',true,'smilebox'::public.managing_entity); raise exception 'anon executed agency RPC';
 exception when insufficient_privilege then null; end;
end $$;
reset role;

-- A reassignment by HR is what the agency's manager sees on the very next request.
select public.admin_save_agency('b7200000-0000-4000-8000-000000000001'::uuid,'b7000000-0000-4000-8000-000000000001'::uuid,'Entity Default','ME-DEFAULT-TEST',true,'smilebox'::public.managing_entity);
select set_config('request.jwt.claims','{"sub":"b7100000-0000-4000-8000-000000000002","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 if (select count(*) from public.current_brand_entities()) <> 1
  or not exists(select 1 from public.current_brand_entities() where agency_id='b7000000-0000-4000-8000-000000000001' and managing_entity='smilebox') then raise exception 'reassignment not visible to the manager'; end if;
end $$;
reset role;
do $$ begin
 if exists(select 1 from public.agencies where code in ('ME-DIRECT-TEST','ME-ANON-TEST')) then raise exception 'unprivileged call created an agency'; end if;
 raise notice 'PASS: managing entity default, six-argument save and audit, legacy RPC, grants and caller-scoped brand lookup';
end $$;
rollback;

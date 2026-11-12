// Local-only native Auth + private registry integration proof. No credential logs.
import { execFileSync } from "node:child_process";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
const sql=(q)=>execFileSync('docker',['exec','supabase_db_salary-platform','psql','-U','postgres','-d','postgres','-At','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const lit=v=>"'"+String(v).replaceAll("'","''")+"'";
const status=JSON.parse(execFileSync('supabase',['status','-o','json'],{encoding:'utf8',env:{...process.env,SUPABASE_TELEMETRY_DISABLED:'1'},stdio:['ignore','pipe','pipe']}));
assert.equal(status.API_URL,'http://127.0.0.1:55421');
const admin=createClient(status.API_URL,status.SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const mailCount=async()=>{const response=await fetch('http://127.0.0.1:55424/api/v1/messages');assert(response.ok);const total=(await response.json()).total;assert.equal(typeof total,'number');return total;};
const client=()=>createClient(status.API_URL,status.ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const [aid,actor,eid]=[randomUUID(),randomUUID(),randomUUID()];
const settings=JSON.parse(sql('select row_to_json(s) from private.assisted_access_settings s'));
const password=randomBytes(20).toString('hex');const replacement=randomBytes(20).toString('hex');
const attackEmail=`assisted-attacker-${randomUUID()}@example.test`;const testMessageIds=[];
let phone='+1555'+String(Date.now()).slice(-7);let uid,pid;let results={};
const rpc=async(name,args)=>{const r=await admin.rpc(name,args);assert.ifError(r.error);if(name==='assisted_access_issue'){const ttl=Date.parse(r.data.expires_at)-Date.now();assert(ttl>7_140_000 && ttl<=7_201_000);results.new_ticket_ttl_two_hours=true;}return r.data;};
(async()=>{try{
 sql(`insert into public.agencies(id,name,code) values(${lit(aid)},'Native Assisted Test',${lit('NAT-'+aid)});insert into public.profiles(id,email,full_name,role) values(${lit(actor)},${lit('native-'+actor+'@example.test')},'Native Test HR','hr_central');update private.assisted_access_settings set enrollment_enabled=true,agency_ids=array_append(agency_ids,${lit(aid)}::uuid);insert into public.employees(id,agency_id,employee_id,email,full_name,requested_access_mode,notification_mode) values(${lit(eid)},${lit(aid)},'NATIVE-ASSISTED',null,'Native Assisted','ASSISTED_PASSWORD','MANUAL')`);
 const issue=()=>rpc('assisted_access_issue',{p_actor_id:actor,p_employee_id:eid,p_phone:phone,p_verification_method:'IN_PERSON_UNLOCKED_PHONE',p_reason:'Native local verification',p_purpose:uid?'RECOVERY':'ACTIVATION'});
 const reserve=t=>rpc('assisted_access_reserve',{p_login_identifier:t.login_identifier,p_ticket_hash:createHash('sha256').update(t.ticket).digest('hex')});
 const initialMailCount=await mailCount();
 let ticket=await issue();let pending=await reserve(ticket);uid=pending.auth_user_id;pid=pending.profile_id;
 const noMutation=pending.attempt_id;
 assert.equal(await rpc('assisted_access_reconcile',{p_actor_id:actor,p_attempt_id:noMutation}),false);
 const noMutationStatus=await rpc('assisted_access_status',{p_actor_id:actor,p_employee_id:eid});
 assert.equal(noMutationStatus.state,'BLOCKED');assert.equal(noMutationStatus.pending_attempt_id,null);
 const late=await admin.auth.admin.createUser({id:uid,phone,password,phone_confirm:true,app_metadata:{assisted_access_attempt_id:noMutation}});assert(late.error);
 // The same preallocated UUID is reused; no native account was created.
 const reissue=await rpc('assisted_access_issue',{p_actor_id:actor,p_employee_id:eid,p_phone:phone,p_verification_method:'IN_PERSON_UNLOCKED_PHONE',p_reason:'Reissue after no native mutation',p_purpose:'ACTIVATION'});
 ticket=reissue;pending=await reserve(ticket);assert.equal(pending.auth_user_id,uid);
 results.no_mutation_closed_and_late_request_rejected=true;
 const created=await admin.auth.admin.createUser({id:uid,phone,password,phone_confirm:true,app_metadata:{assisted_access_attempt_id:pending.attempt_id}});assert.ifError(created.error);assert.equal(created.data.user.id,uid);
 results.native_create_with_invariant_trigger=true;
 const before=await client().auth.signInWithPassword({phone,password});assert.ifError(before.error);
 const beforeClaims=JSON.parse(Buffer.from(before.data.session.access_token.split('.')[1],'base64url'));
 assert.equal(await rpc('assisted_access_session_allowed',{p_auth_user_id:uid,p_session_id:beforeClaims.session_id}),false);
 // The native request has committed; simulate losing its HTTP response.
 await rpc('assisted_access_finish',{p_attempt_id:pending.attempt_id,p_outcome:'INDETERMINATE'});
 assert.equal(await rpc('assisted_access_reconcile',{p_actor_id:actor,p_attempt_id:pending.attempt_id}),true);
 results.committed_native_mutation_reconciled=true;
 const c=client();const signed=await c.auth.signInWithPassword({phone,password});assert.ifError(signed.error);
 const claims=JSON.parse(Buffer.from(signed.data.session.access_token.split('.')[1],'base64url'));
 assert.equal(await rpc('assisted_access_session_allowed',{p_auth_user_id:uid,p_session_id:claims.session_id}),true);
 const rows=await c.from('employees').select('id').eq('id',eid);assert.ifError(rows.error);assert.equal(rows.data.length,1);
 results.native_login_and_rls=true;
 const mailBefore=await mailCount();assert.equal(mailBefore,initialMailCount);
 const alternateEmail=await c.auth.updateUser({email:attackEmail});assert(alternateEmail.error);
 const actual=await admin.auth.admin.getUserById(uid);assert.ifError(actual.error);assert(!actual.data.user.email);
 assert.equal(sql(`select coalesce(email_change,'') from auth.users where id=${lit(uid)}`),'');
 const mailAfter=await mailCount();assert.equal(mailAfter-mailBefore,1);
 const mailbox=await (await fetch('http://127.0.0.1:55424/api/v1/messages')).json();
 const message=mailbox.messages.find(item=>item.To.some(to=>to.Address===attackEmail));assert(message);testMessageIds.push(message.ID);
 const detail=await (await fetch(`http://127.0.0.1:55424/api/v1/message/${message.ID}`)).json();
 const links=[...detail.HTML.matchAll(/href=["'](https?:\/\/[^"']+)["']/g)].map(match=>match[1].replaceAll('&amp;','&').replaceAll('&#x3D;','='));
 const proof=links.find(candidate=>new URL(candidate).pathname==='/auth/v1/verify');assert(proof);const proofUrl=new URL(proof);
 assert(['127.0.0.1','localhost'].includes(proofUrl.hostname));assert.equal(proofUrl.port,'55421');
 const sessionsBefore=sql(`select count(*) from auth.sessions where user_id=${lit(uid)}`);
 const confirmation=await fetch(proofUrl,{redirect:'manual'});const confirmationLocation=confirmation.headers.get('location')??'';
 assert(confirmation.status>=400 || (confirmation.status>=300 && confirmation.status<400 && confirmationLocation.includes('error')));
 const unchanged=await admin.auth.admin.getUserById(uid);assert.ifError(unchanged.error);assert(!unchanged.data.user.email);
 assert.equal(sql(`select count(*) from auth.sessions where user_id=${lit(uid)}`),sessionsBefore);
 results.alternate_email_auth_blocked=true;results.rejected_email_attempt_confirmation_unusable=true;results.rejected_email_attempt_mail_messages_added=mailAfter-mailBefore;
 const direct=await c.auth.updateUser({password:randomBytes(20).toString('hex')});assert(direct.error);results.direct_password_change_blocked=true;
 const recovery=await issue();
 assert.equal(await rpc('assisted_access_session_allowed',{p_auth_user_id:uid,p_session_id:claims.session_id}),false);
 const old=await c.from('employees').select('id').eq('id',eid);assert.ifError(old.error);assert.equal(old.data.length,0);
 const recovered=await reserve(recovery);
 const staleMarker=(await admin.auth.admin.getUserById(uid)).data.user.app_metadata.assisted_access_attempt_id;
 const lateOldUpdate=await admin.auth.admin.updateUserById(uid,{password:randomBytes(20).toString('hex'),app_metadata:{assisted_access_attempt_id:staleMarker}});assert(lateOldUpdate.error);
 results.unchanged_old_marker_password_mutation_rejected=true;
 const changed=await admin.auth.admin.updateUserById(uid,{phone,password:replacement,phone_confirm:true,app_metadata:{assisted_access_attempt_id:recovered.attempt_id}});assert.ifError(changed.error);
 assert.equal(await rpc('assisted_access_finish',{p_attempt_id:recovered.attempt_id,p_outcome:'SUCCEEDED'}),true);
 assert.equal(await rpc('assisted_access_session_allowed',{p_auth_user_id:uid,p_session_id:claims.session_id}),false);
 const newLogin=await client().auth.signInWithPassword({phone,password:replacement});assert.ifError(newLogin.error);
 results.native_recovery_and_old_jwt_denied=true;
 const wrong=await client().auth.signInWithPassword({phone,password});assert(wrong.error);results.old_password_rejected=true;
 const normalFlowMailCount=await mailCount();
 const previousPhone=phone;const nextPhone='+1556'+String(Date.now()).slice(-7);const phonePassword=randomBytes(20).toString('hex');
 const phoneTicket=await rpc('assisted_access_issue',{p_actor_id:actor,p_employee_id:eid,p_phone:nextPhone,p_verification_method:'IN_PERSON_UNLOCKED_PHONE',p_reason:'Verified new individual phone',p_purpose:'PHONE_CHANGE'});
 const phoneAttempt=await reserve(phoneTicket);assert.equal(phoneAttempt.auth_user_id,uid);assert.equal(phoneAttempt.is_new_user,false);
 const phoneChanged=await admin.auth.admin.updateUserById(uid,{phone:nextPhone,password:phonePassword,phone_confirm:true,app_metadata:{assisted_access_attempt_id:phoneAttempt.attempt_id}});assert.ifError(phoneChanged.error);assert.equal(phoneChanged.data.user.id,uid);
 assert.equal(await rpc('assisted_access_finish',{p_attempt_id:phoneAttempt.attempt_id,p_outcome:'SUCCEEDED'}),true);
 const previousClaims=JSON.parse(Buffer.from(newLogin.data.session.access_token.split('.')[1],'base64url'));
 assert.equal(await rpc('assisted_access_session_allowed',{p_auth_user_id:uid,p_session_id:previousClaims.session_id}),false);
 const phoneLogin=await client().auth.signInWithPassword({phone:nextPhone,password:phonePassword});assert.ifError(phoneLogin.error);assert.equal(phoneLogin.data.user.id,uid);
 const formerPhoneLogin=await client().auth.signInWithPassword({phone:previousPhone,password:phonePassword});assert(formerPhoneLogin.error);
 phone=nextPhone;results.native_phone_change_same_uuid_and_old_jwt_denied=true;
 // Race a delayed native mutation against reconciliation. Both outcomes are
 // safe: a committed mutation is finalized, or closure rejects the late write.
 const raceTicket=await issue();const raceAttempt=await reserve(raceTicket);
 const [raceMutation,raceReconciled]=await Promise.all([
  admin.auth.admin.updateUserById(uid,{phone,password:randomBytes(20).toString('hex'),phone_confirm:true,app_metadata:{assisted_access_attempt_id:raceAttempt.attempt_id}}),
  rpc('assisted_access_reconcile',{p_actor_id:actor,p_attempt_id:raceAttempt.attempt_id}),
 ]);
 const raceStatus=await rpc('assisted_access_status',{p_actor_id:actor,p_employee_id:eid});
 if(raceMutation.error){assert.equal(raceReconciled,false);assert.equal(raceStatus.state,'BLOCKED');assert.equal(raceStatus.pending_attempt_id,null);}
 else{assert.equal(raceReconciled,true);assert.equal(raceStatus.state,'ACTIVE');}
 results.native_mutation_reconciliation_race_safe=true;assert.equal(await mailCount(),normalFlowMailCount);results.authorized_phone_password_flows_email_messages_added=0;
}finally{
 // Delete only messages for this random fixture recipient, never the mailbox.
 const cleanupMailbox=await (await fetch('http://127.0.0.1:55424/api/v1/messages')).json();
 const cleanupIds=[...new Set([...testMessageIds,...cleanupMailbox.messages.filter(item=>item.To.some(to=>to.Address===attackEmail)).map(item=>item.ID)])];
 if(cleanupIds.length){const deletedMail=await fetch('http://127.0.0.1:55424/api/v1/messages',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({IDs:cleanupIds})});assert(deletedMail.ok);}
 if(!pid)pid=sql(`select profile_id from public.employees where id=${lit(eid)}`)||undefined;
 if(!uid && pid)uid=sql(`select auth_user_id from private.assisted_access_accounts where profile_id=${lit(pid)}`)||undefined;
 if(pid)sql(`delete from private.assisted_access_recovery_requests where employee_id=${lit(eid)};delete from public.profiles where id=${lit(pid)}`);
 if(uid){const d=await admin.auth.admin.deleteUser(uid);if(d.error && d.error.code!=='user_not_found') throw new Error('Native Auth fixture cleanup failed');}
 sql(`delete from public.employees where id=${lit(eid)};delete from public.audit_logs where actor_profile_id=${lit(actor)};delete from public.profiles where id=${lit(actor)};delete from public.agencies where id=${lit(aid)};update private.assisted_access_settings set enrollment_enabled=${settings.enrollment_enabled},agency_ids=${lit('{'+settings.agency_ids.join(',')+'}')}::uuid[]`);
 results.fixtures_cleaned=true;
}
console.log(JSON.stringify(results));})().catch(()=>{console.error(JSON.stringify({error:'Local assisted Auth registry verification failed',completed_checks:Object.keys(results)}));process.exit(1)});

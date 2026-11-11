import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
const status = JSON.parse(execFileSync('supabase', ['status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
const url = status.API_URL ?? status.api?.url;
assert.equal(url, 'http://127.0.0.1:55421', 'local Salary API only');
const anon = status.ANON_KEY; const service = status.SERVICE_ROLE_KEY;
assert(anon && service, 'local status keys required');
const client = () => createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const phone = `1555${String(Date.now()).slice(-7)}`; const nextPhone = `1556${String(Date.now()).slice(-7)}`;
const password = randomBytes(24).toString('hex'); const replacement = randomBytes(24).toString('hex');
const ids = []; const results = {};
const mailCount = async () => (await (await fetch('http://127.0.0.1:55424/api/v1/messages')).json()).total;
const mailBefore = await mailCount();
function record(name, response) { results[name] = response.error ? { code: response.error.code, status: response.error.status } : 'accepted'; return response; }
try {
 const weak = record('admin_create_short_password', await admin.auth.admin.createUser({ phone, password: 'short12', phone_confirm: true }));
 if (weak.data.user) { ids.push(weak.data.user.id); await admin.auth.admin.deleteUser(weak.data.user.id); ids.pop(); }
 const allocatedId = randomUUID(); const attempt = randomUUID();
 const created = record('admin_create_unconfirmed', await admin.auth.admin.createUser({ id: allocatedId, phone, password, phone_confirm: false, app_metadata: { assisted_access_attempt_id: attempt } }));
 assert.ifError(created.error); const id = created.data.user.id; ids.push(id); assert(!created.data.user.email); assert.equal(id, allocatedId); assert.equal(created.data.user.app_metadata.assisted_access_attempt_id, attempt); results.preallocated_uuid_and_attempt = true;
 record('unconfirmed_login', await client().auth.signInWithPassword({ phone, password }));
 assert.ifError((await admin.auth.admin.updateUserById(id, { phone_confirm: true })).error);
 const signed = record('confirmed_phone_password_login', await client().auth.signInWithPassword({ phone, password }));
 assert.ifError(signed.error); assert.equal(signed.data.user.id, id); const token = signed.data.session.access_token;
 record('public_signup', await client().auth.signUp({ phone: nextPhone, password }));
 record('phone_otp', await client().auth.signInWithOtp({ phone, options: { shouldCreateUser: false } }));
 record('whatsapp_otp', await client().auth.signInWithOtp({ phone, options: { shouldCreateUser: false, channel: 'whatsapp' } }));
 record('admin_update_short_password', await admin.auth.admin.updateUserById(id, { password: 'short12' }));
 const userClient = client(); await userClient.auth.setSession(signed.data.session);
 record('direct_update_short_password', await userClient.auth.updateUser({ password: 'short12' }));
 record('direct_update_phone', await userClient.auth.updateUser({ phone: nextPhone }));
 assert.equal((await admin.auth.admin.getUserById(id)).data.user.phone, phone);
 const reset = record('admin_recovery_and_phone_change', await admin.auth.admin.updateUserById(id, { phone: nextPhone, phone_confirm: true, password: replacement, app_metadata: { assisted_access_attempt_id: 'recovery-' + attempt } }));
 assert.ifError(reset.error); assert.equal(reset.data.user.id, id); assert.equal(reset.data.user.app_metadata.assisted_access_attempt_id, 'recovery-' + attempt); results.recovery_attempt_marker_atomic_response = true;
 record('old_password', await client().auth.signInWithPassword({ phone: nextPhone, password }));
 const renewed = record('new_phone_and_password', await client().auth.signInWithPassword({ phone: nextPhone, password: replacement })); assert.ifError(renewed.error); assert.equal(renewed.data.user.id, id);
 const cookies = []; const ssr = createServerClient(url, anon, { cookies: { getAll: () => [], setAll: (values) => cookies.push(...values) } });
 assert.ifError((await ssr.auth.signInWithPassword({ phone: nextPhone, password: replacement })).error); assert(cookies.length > 0); results.ssr_cookie_written = true;
 const freshToken = renewed.data.session.access_token;
 record('global_signout_fresh_session', await admin.auth.admin.signOut(freshToken, 'global'));
 record('fresh_jwt_get_user_after_signout', await admin.auth.getUser(freshToken));
 record('old_jwt_get_user_after_signout', await admin.auth.getUser(token));
 record('old_jwt_get_claims_after_signout', await client().auth.getClaims(token));
 const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url')); results.old_jwt_still_unexpired = claims.exp > Date.now()/1000;
 const remaining = execFileSync('docker', ['exec', 'supabase_db_salary-platform', 'psql', '-U', 'postgres', '-d', 'postgres', '-Atc', `select count(*) from auth.sessions where id='${claims.session_id}'::uuid;`], { encoding: 'utf8' }).trim(); results.old_session_row_after_signout = Number(remaining);
 assert.equal(results.unconfirmed_login.code, 'phone_not_confirmed');
 assert.equal(results.public_signup.code, 'signup_disabled');
 assert.equal(results.direct_update_short_password.code, 'weak_password');
 assert.equal(results.admin_update_short_password.code, 'weak_password');
 assert.equal(results.old_password.code, 'invalid_credentials');
 assert.equal(results.old_session_row_after_signout, 0);
 assert.equal(results.old_jwt_get_claims_after_signout, 'accepted');
} finally {
 for (const id of ids) { const deleted = await admin.auth.admin.deleteUser(id); assert.ifError(deleted.error); }
 results.fixture_users_deleted = ids.length;
 results.email_messages_added = (await mailCount()) - mailBefore;
 assert.equal(results.email_messages_added, 0);
 console.log(JSON.stringify(results, null, 2));
}

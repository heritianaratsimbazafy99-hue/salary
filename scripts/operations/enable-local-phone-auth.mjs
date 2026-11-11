#!/usr/bin/env node
// CLI workaround only: no hosted configuration, provider, credentials or volumes changed.
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const NAME = 'supabase_auth_salary-platform';
const BACKUP = `${NAME}_original`;
const PHONE = 'GOTRUE_EXTERNAL_PHONE_ENABLED=';

export function dockerApi(method, path, body) {
  return new Promise((resolve, reject) => {
    const request = http.request({ socketPath: '/var/run/docker.sock', path: `/v1.47${path}`, method,
      headers: { 'Content-Type': 'application/json' } }, (response) => {
      let result = '';
      response.on('data', (chunk) => { result += chunk; });
      response.on('end', () => {
        // Never expose Docker error bodies: they can contain container configuration.
        if (response.statusCode >= 300) {
          const error = new Error(`Local Docker request failed (${response.statusCode})`);
          error.status = response.statusCode;
          reject(error);
        } else {
          try { resolve(result ? JSON.parse(result) : null); }
          catch { reject(new Error('Invalid local Docker response')); }
        }
      });
    });
    request.setTimeout(30_000, () => request.destroy(new Error('Local Docker request timed out')));
    request.on('error', () => reject(new Error('Local Docker socket unavailable')));
    request.end(body ? JSON.stringify(body) : undefined);
  });
}

async function inspect(api, name) {
  try { return await api('GET', `/containers/${name}/json`); }
  catch (error) { if (error.status === 404) return null; throw error; }
}

function assertLocal(container) {
  if (!container || container.Config?.Labels?.['com.supabase.cli.project'] !== 'salary-platform' ||
      !container.Config.Env?.some((value) => value.startsWith('GOTRUE_DB_DATABASE_URL=') &&
        /@supabase_db_salary-platform(?::5432)?\//.test(value))) {
    throw new Error('Refusing container outside the verified local salary-platform project');
  }
  if (!container.Config.Env.includes('GOTRUE_DISABLE_SIGNUP=true')) {
    throw new Error('Local Auth must keep global signup disabled');
  }
}

export async function configureLocalPhone(api, { restore = false } = {}) {
  const current = await inspect(api, NAME);
  const original = await inspect(api, BACKUP);
  if (current) assertLocal(current);
  if (original) assertLocal(original);

  if (restore) {
    if (!original) return 'No saved local Auth container to restore';
    if (current) {
      if (current.State.Running) await api('POST', `/containers/${NAME}/stop`);
      // No v=true: never delete volumes.
      await api('DELETE', `/containers/${NAME}`);
    }
    await api('POST', `/containers/${BACKUP}/rename?name=${NAME}`);
    await api('POST', `/containers/${NAME}/start`);
    return 'Restored original local Auth container';
  }

  if (!current) throw new Error('Start the local salary-platform Supabase stack first');
  if (current.Config.Env.includes(`${PHONE}true`)) return 'Local phone Auth already enabled';
  if (original) throw new Error('Saved original exists; run --restore before enabling again');

  const env = current.Config.Env.filter((value) => !value.startsWith(PHONE));
  env.push(`${PHONE}true`);
  const config = {
    ...current.Config,
    Env: env,
    HostConfig: current.HostConfig,
    NetworkingConfig: { EndpointsConfig: Object.fromEntries(
      Object.entries(current.NetworkSettings.Networks).map(([network, settings]) =>
        [network, { Aliases: settings.Aliases }])) },
  };
  const wasRunning = current.State.Running;
  if (wasRunning) await api('POST', `/containers/${NAME}/stop`);
  try { await api('POST', `/containers/${NAME}/rename?name=${BACKUP}`); }
  catch (error) {
    if (wasRunning) await api('POST', `/containers/${NAME}/start`);
    throw error;
  }
  let created = false;
  try {
    await api('POST', `/containers/create?name=${NAME}`, config);
    created = true;
    await api('POST', `/containers/${NAME}/start`);
  } catch {
    // Restore the saved container if creating/starting the override failed.
    if (created) await api('DELETE', `/containers/${NAME}?force=true`);
    await api('POST', `/containers/${BACKUP}/rename?name=${NAME}`);
    if (wasRunning) await api('POST', `/containers/${NAME}/start`);
    throw new Error('Local phone Auth override failed; original container restored');
  }
  return 'Enabled local phone Auth; original container retained for --restore';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (!args.includes('--local-only') || args.some((arg) => !['--local-only', '--restore'].includes(arg))) {
    console.error('Usage: node scripts/operations/enable-local-phone-auth.mjs --local-only [--restore]');
    process.exitCode = 1;
  } else {
    try { console.log(await configureLocalPhone(dockerApi, { restore: args.includes('--restore') })); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
  }
}

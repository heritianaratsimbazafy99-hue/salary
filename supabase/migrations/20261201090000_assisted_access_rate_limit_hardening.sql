-- Rate limiting for assisted employee access, revised before the pilot opens.
-- 1. The shared-IP bucket is evaluated first: once an IP is over quota, no
--    per-identifier key is created, so random identifiers cannot grow the table.
-- 2. Shared-IP quotas fit an operator CGNAT or an office network on payday
--    (initial Airtel headcount 300). Per-account protection stays at 5 attempts
--    per 15 minutes; login identifiers carry 64 random bits.
-- 3. Purging leaves the request path; the daily assisted-access-retention job
--    already deletes keys older than one day, now through an index.
create index if not exists assisted_access_rate_limits_window_start
 on private.assisted_access_rate_limits(window_start);

create or replace function public.assisted_access_rate_limit(p_identifier_hash text,p_ip_hash text,p_action text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare id_count integer; ip_count integer; ip_limit integer; win timestamptz; retry integer;
begin
 if p_identifier_hash is null or p_ip_hash is null or p_identifier_hash !~ '^[a-f0-9]{64}$' or p_ip_hash !~ '^[a-f0-9]{64}$' or p_action is null or p_action not in ('LOGIN','TICKET') then raise exception 'invalid_input' using errcode='22023'; end if;
 -- Fixed 15 minute windows prevent a third party extending a lock indefinitely.
 win:=to_timestamp(floor(extract(epoch from clock_timestamp())/900)*900);
 retry:=900-mod(floor(extract(epoch from clock_timestamp()))::bigint,900)::integer;
 ip_limit:=case p_action when 'LOGIN' then 1000 else 300 end;
 insert into private.assisted_access_rate_limits(key,window_start,attempts) values(p_action||':ip:'||p_ip_hash,win,1)
 on conflict(key) do update set attempts=case when private.assisted_access_rate_limits.window_start=excluded.window_start then private.assisted_access_rate_limits.attempts+1 else 1 end,window_start=excluded.window_start
 returning attempts into ip_count;
 if ip_count>ip_limit then return jsonb_build_object('allowed',false,'retry_after_seconds',retry); end if;
 insert into private.assisted_access_rate_limits(key,window_start,attempts) values(p_action||':id:'||p_identifier_hash,win,1)
 on conflict(key) do update set attempts=case when private.assisted_access_rate_limits.window_start=excluded.window_start then private.assisted_access_rate_limits.attempts+1 else 1 end,window_start=excluded.window_start
 returning attempts into id_count;
 if id_count>5 then return jsonb_build_object('allowed',false,'retry_after_seconds',retry); end if;
 return jsonb_build_object('allowed',true,'retry_after_seconds',0);
end $$;
-- create or replace keeps existing privileges; restate them for clarity.
revoke all on function public.assisted_access_rate_limit(text,text,text) from public,anon,authenticated;
grant execute on function public.assisted_access_rate_limit(text,text,text) to service_role;

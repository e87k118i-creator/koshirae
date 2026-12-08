-- Apply after ai-quota-v2.sql. Preserve data, grants and finalization.
create or replace function koshirae.reserve_ai_request_v2(p_request_id uuid,p_owner_id uuid,p_environment text,p_input_hash text)
returns text language plpgsql security invoker set search_path='' as $$
declare existing koshirae.ai_requests; day_start timestamptz := date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
begin
 if p_owner_id is null or p_request_id is null or p_environment is null or p_input_hash is null or p_environment not in ('production','preview') or length(p_input_hash) <> 64 then raise exception 'invalid request'; end if;
 -- Same lock as v1 for safe rolling deployment and atomic reserve/finish.
 perform pg_advisory_xact_lock(hashtextextended('koshirae-ai-admission',0));
 select * into existing from koshirae.ai_requests where request_id=p_request_id;
 if found then
  if existing.owner_id<>p_owner_id or existing.environment<>p_environment or existing.input_hash<>p_input_hash then return 'conflict'; end if;
  return 'duplicate';
 end if;
 -- A terminated worker cannot leave a quota slot held indefinitely.
 update koshirae.ai_requests set outcome='failed',completed_at=now()
 where environment=p_environment and outcome='pending' and created_at<=now()-interval '3 minutes';
 if (select count(*) from koshirae.ai_requests where environment=p_environment and owner_id=p_owner_id and created_at>=day_start and outcome in ('pending','succeeded'))>=100 then return 'limited'; end if;
 -- Separate attempt-based circuit breaker protects the provider's free quota.
 -- Failures do NOT consume the 100-success allowance. Each environment is independent.
 if (select count(*) from koshirae.ai_requests where environment=p_environment and created_at>=day_start)>=200 then return 'attempt_limited'; end if;
 if exists(select 1 from koshirae.ai_requests where environment=p_environment and owner_id=p_owner_id and outcome='pending') then return 'busy'; end if;
 if (select count(*) from koshirae.ai_requests where environment=p_environment and owner_id=p_owner_id and created_at>now()-interval '1 minute')>=10 then return 'rate_limited'; end if;
 insert into koshirae.ai_requests(request_id,owner_id,environment,input_hash,outcome) values(p_request_id,p_owner_id,p_environment,p_input_hash,'pending');
 return 'accepted';
end $$;

create table koshirae.ai_requests (
 request_id uuid primary key, owner_id uuid not null,
 environment text not null check(environment in ('production','preview')),
 input_hash text not null check(length(input_hash)=64), created_at timestamptz not null default now()
);
alter table koshirae.ai_requests enable row level security;
revoke all on koshirae.ai_requests from public,anon,authenticated;
grant usage on schema koshirae to service_role;
grant select,insert,delete on koshirae.ai_requests to service_role;
create index ai_requests_owner_time on koshirae.ai_requests(owner_id,created_at);
create function koshirae.reserve_ai_request(p_request_id uuid,p_owner_id uuid,p_environment text,p_input_hash text)
returns text language plpgsql security invoker set search_path='' as $$
declare existing koshirae.ai_requests; day_start timestamptz := date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
begin
 if p_owner_id is null or p_request_id is null or p_environment is null or p_input_hash is null or p_environment not in ('production','preview') or length(p_input_hash) <> 64 then raise exception 'invalid request'; end if;
 perform pg_advisory_xact_lock(hashtextextended('koshirae-ai-admission',0));
 delete from koshirae.ai_requests where created_at < now()-interval '7 days';
 select * into existing from koshirae.ai_requests where request_id=p_request_id;
 if found then
  if existing.owner_id<>p_owner_id or existing.environment<>p_environment or existing.input_hash<>p_input_hash then return 'conflict'; end if;
  return 'duplicate';
 end if;
 if (select count(*) from koshirae.ai_requests where created_at>=day_start)>=100 or
    (select count(*) from koshirae.ai_requests where created_at>=day_start and owner_id=p_owner_id)>=20 then return 'limited'; end if;
 insert into koshirae.ai_requests(request_id,owner_id,environment,input_hash) values(p_request_id,p_owner_id,p_environment,p_input_hash);
 return 'accepted';
end $$;
revoke all on function koshirae.reserve_ai_request(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function koshirae.reserve_ai_request(uuid,uuid,text,text) to service_role;

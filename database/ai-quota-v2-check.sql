begin;
set local role service_role;
do $$
declare u uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); r2 uuid; n integer; h text:=repeat('a',64);
begin
 if has_table_privilege('authenticated','koshirae.ai_requests','SELECT') or has_function_privilege('authenticated','koshirae.finish_ai_request(uuid,uuid,text,boolean)','EXECUTE') or has_function_privilege('anon','koshirae.reserve_ai_request_v2(uuid,uuid,text,text)','EXECUTE') then raise exception 'public access'; end if;
 if koshirae.reserve_ai_request_v2(r,u,'production',h)<>'accepted' then raise exception 'first reserve'; end if;
 if koshirae.reserve_ai_request_v2(r,u,'production',h)<>'duplicate' then raise exception 'duplicate'; end if;
 if koshirae.reserve_ai_request_v2(r,u,'preview',h)<>'conflict' then raise exception 'environment conflict'; end if;
 if koshirae.reserve_ai_request_v2(gen_random_uuid(),u,'production',h)<>'busy' then raise exception 'concurrent reserve'; end if;
 if koshirae.finish_ai_request(r,v,'production',true) then raise exception 'wrong owner'; end if;
 if koshirae.finish_ai_request(r,u,'preview',true) then raise exception 'wrong environment'; end if;
 if not koshirae.finish_ai_request(r,u,'production',false) then raise exception 'release failed'; end if;
 if (select count(*) from koshirae.ai_requests where owner_id=u and outcome in ('succeeded','pending'))<>0 then raise exception 'failed charged'; end if;
 r2:=gen_random_uuid();
 if koshirae.reserve_ai_request_v2(r2,u,'production',h)<>'accepted' then raise exception 'failed slot not returned'; end if;
 if not koshirae.finish_ai_request(r2,u,'production',true) or not koshirae.finish_ai_request(r2,u,'production',true) then raise exception 'idempotent finish'; end if;
 if koshirae.finish_ai_request(r2,u,'production',false) then raise exception 'success overwritten'; end if;
 insert into koshirae.ai_requests(request_id,owner_id,environment,input_hash,created_at,outcome)
 select gen_random_uuid(),u,'production',h,now()-interval '2 minutes','succeeded' from generate_series(1,98);
 r:=gen_random_uuid();
 if koshirae.reserve_ai_request_v2(r,u,'production',h)<>'accepted' then raise exception '100th success not admitted'; end if;
 perform koshirae.finish_ai_request(r,u,'production',true);
 if koshirae.reserve_ai_request_v2(gen_random_uuid(),u,'production',h)<>'limited' then raise exception 'success limit'; end if;
 r:=gen_random_uuid();
 if koshirae.reserve_ai_request_v2(r,u,'preview',h)<>'accepted' then raise exception 'environment isolation'; end if;
 perform koshirae.finish_ai_request(r,u,'preview',false);
 -- Unfinished crashed worker expires without charging success.
 r:=gen_random_uuid();
 insert into koshirae.ai_requests(request_id,owner_id,environment,input_hash,created_at,outcome) values(r,v,'production',h,now()-interval '4 minutes','pending');
 r2:=gen_random_uuid();
 if koshirae.reserve_ai_request_v2(r2,v,'production',h)<>'accepted' then raise exception 'expired lease'; end if;
 if (select outcome from koshirae.ai_requests where request_id=r)<>'failed' then raise exception 'expired state'; end if;
 if koshirae.finish_ai_request(r,v,'production',true) then raise exception 'late success'; end if;
 perform koshirae.finish_ai_request(r2,v,'production',false);
 -- Rapid failed requests throttle independently, without charging successes.
 insert into koshirae.ai_requests(request_id,owner_id,environment,input_hash,outcome)
 select gen_random_uuid(),v,'preview',h,'failed' from generate_series(1,9);
 r:=gen_random_uuid();
 if koshirae.reserve_ai_request_v2(r,v,'preview',h)<>'accepted' then raise exception '10th attempt not admitted'; end if;
 perform koshirae.finish_ai_request(r,v,'preview',false);
 if koshirae.reserve_ai_request_v2(gen_random_uuid(),v,'preview',h)<>'rate_limited' then raise exception 'rate guard'; end if;
 select count(*) into n from koshirae.ai_requests where environment='production' and created_at >= date_trunc('day',now() at time zone 'UTC') at time zone 'UTC';
 insert into koshirae.ai_requests(request_id,owner_id,environment,input_hash,outcome)
 select gen_random_uuid(),gen_random_uuid(),'production',h,'failed' from generate_series(1,200-n);
 if koshirae.reserve_ai_request_v2(gen_random_uuid(),gen_random_uuid(),'production',h)<>'attempt_limited' then raise exception 'attempt guard'; end if;
 if koshirae.reserve_ai_request_v2(gen_random_uuid(),gen_random_uuid(),'preview',h)<>'accepted' then raise exception 'attempt guard crossed environments'; end if;
end $$;
rollback;

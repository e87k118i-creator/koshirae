
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',true);
do $$
declare p jsonb := '{"schemaVersion":1,"recipes":[],"ingredients":[],"products":[],"purchases":[],"shopping":[],"cooks":[],"sources":[],"taxonomy":{"categories":[],"tags":[],"units":[]}}'; a jsonb;
begin
 a:=koshirae.save_workspace('preview',0,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',p);
 if a->>'revision'<>'1' then raise exception 'initial revision failed'; end if;
 a:=koshirae.save_workspace('preview',0,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',p);
 if a->>'revision'<>'1' then raise exception 'idempotency failed'; end if;
 begin
  perform koshirae.save_workspace('preview',0,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',p);
  raise exception 'stale update allowed';
 exception when serialization_failure then null; end;
 perform koshirae.save_workspace('production',0,'cccccccc-cccc-4ccc-8ccc-cccccccccccc',p);
 if (select count(*) from koshirae.workspaces)<>2 then raise exception 'environment split failed'; end if;
 begin
  insert into koshirae.workspaces(owner_id,environment,mutation_id,payload) values ('22222222-2222-4222-8222-222222222222','preview',gen_random_uuid(),p);
  raise exception 'cross owner insert allowed';
 exception when insufficient_privilege then null; end;
 begin
  update koshirae.workspaces set owner_id='22222222-2222-4222-8222-222222222222' where environment='preview';
  raise exception 'owner reassignment allowed';
 exception when insufficient_privilege then null; end;
 begin
  delete from koshirae.workspaces where environment='preview';
  raise exception 'direct delete allowed';
 exception when insufficient_privilege then null; end;
 if (select count(*) from public.takuwae_records)<>0 then raise exception 'cross app user visibility failed'; end if;
end $$;
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select set_config('request.jwt.claims','{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}',true);
do $$ begin
 if (select count(*) from koshirae.workspaces)<>0 then raise exception 'cross owner read allowed'; end if;
 update koshirae.workspaces set revision=100 where environment='preview';
 if found then raise exception 'cross owner update allowed'; end if;
end $$;
reset role;
set local role anon;
do $$ begin
 begin
  perform * from koshirae.workspaces;
  raise exception 'anonymous access allowed';
 exception when insufficient_privilege then null; end;
end $$;
rollback;

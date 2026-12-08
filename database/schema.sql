
create schema koshirae;
revoke all on schema koshirae from public, anon;
grant usage on schema koshirae to authenticated;
create table koshirae.workspaces (
 owner_id uuid not null default auth.uid(),
 environment text not null check (environment in ('production','preview')),
 revision bigint not null default 1 check (revision>0),
 mutation_id uuid not null,
 payload jsonb not null check (jsonb_typeof(payload)='object' and payload->>'schemaVersion'='1' and octet_length(payload::text)<8388608),
 updated_at timestamptz not null default now(),
 primary key(owner_id,environment)
);
alter table koshirae.workspaces enable row level security;
create policy koshirae_read_own on koshirae.workspaces for select to authenticated using ((select auth.uid())=owner_id);
create policy koshirae_insert_own on koshirae.workspaces for insert to authenticated with check ((select auth.uid())=owner_id);
create policy koshirae_update_own on koshirae.workspaces for update to authenticated using ((select auth.uid())=owner_id) with check ((select auth.uid())=owner_id);
grant select,insert,update on koshirae.workspaces to authenticated;
create function koshirae.save_workspace(p_environment text,p_revision bigint,p_mutation_id uuid,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare current_row koshirae.workspaces; key text;
begin
 if auth.uid() is null then raise exception 'authentication required' using errcode='42501'; end if;
 if p_environment not in ('production','preview') or p_revision is null or p_revision<0 or p_mutation_id is null then raise exception 'invalid request'; end if;
 if p_payload->>'schemaVersion' is distinct from '1' then raise exception 'invalid schema'; end if;
 foreach key in array array['recipes','ingredients','products','purchases','shopping','cooks','sources'] loop
  if jsonb_typeof(p_payload->key) is distinct from 'array' then raise exception 'invalid collection'; end if;
 end loop;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':koshirae:' || p_environment,0));
 select * into current_row from koshirae.workspaces where owner_id=auth.uid() and environment=p_environment for update;
 if found then
  if current_row.mutation_id=p_mutation_id then
   if current_row.payload<>p_payload then raise exception 'mutation id reused'; end if;
   return jsonb_build_object('revision',current_row.revision,'mutation_id',current_row.mutation_id);
  end if;
  if current_row.revision<>p_revision then raise exception 'sync conflict' using errcode='40001'; end if;
  update koshirae.workspaces set payload=p_payload,revision=revision+1,mutation_id=p_mutation_id,updated_at=now()
   where owner_id=auth.uid() and environment=p_environment returning * into current_row;
 else
  if p_revision<>0 then raise exception 'sync conflict' using errcode='40001'; end if;
  insert into koshirae.workspaces(owner_id,environment,payload,mutation_id) values(auth.uid(),p_environment,p_payload,p_mutation_id) returning * into current_row;
 end if;
 return jsonb_build_object('revision',current_row.revision,'mutation_id',current_row.mutation_id);
end; $$;
revoke all on function koshirae.save_workspace(text,bigint,uuid,jsonb) from public,anon;
grant execute on function koshirae.save_workspace(text,bigint,uuid,jsonb) to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('koshirae-private','koshirae-private',false,26214400,array['image/jpeg','image/png','image/webp','application/pdf']);
create policy koshirae_media_read on storage.objects for select to authenticated using
(bucket_id='koshirae-private' and (storage.foldername(name))[1]=(select auth.uid())::text and (storage.foldername(name))[2] in ('production','preview'));
create policy koshirae_media_insert on storage.objects for insert to authenticated with check
(bucket_id='koshirae-private' and (storage.foldername(name))[1]=(select auth.uid())::text and (storage.foldername(name))[2] in ('production','preview'));
create policy koshirae_media_delete on storage.objects for delete to authenticated using
(bucket_id='koshirae-private' and (storage.foldername(name))[1]=(select auth.uid())::text and (storage.foldername(name))[2] in ('production','preview'));
-- Existing API schemas were verified as public, graphql_public immediately before this additive change.
alter role authenticator set pgrst.db_schemas = 'public, graphql_public, koshirae';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';


-- 새 Supabase 프로젝트는 Data API 권한을 자동으로 주지 않을 수 있다.
-- 행 단위 권한(RLS)이 실제 접근을 정하고, 여기서는 표를 쓸 수 있게만 연다. 삭제 권한은 주지 않는다.
grant usage on schema public to anon, authenticated;
grant select, insert, update on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to anon, authenticated;
alter default privileges in schema public grant select, insert, update on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to authenticated;

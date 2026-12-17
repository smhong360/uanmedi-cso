-- 서버 함수(create-user, login-id)는 service_role 로 표를 읽고 쓴다. 새 프로젝트는 이 권한이 자동으로 없을 수 있다.
grant usage on schema public to service_role;
grant select, insert, update on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant select, insert, update on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;

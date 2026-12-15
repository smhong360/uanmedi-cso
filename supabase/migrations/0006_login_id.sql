-- 아이디 로그인: 계정마다 아이디(영문 소문자·숫자·. _ -, 3~30자). 이메일 없이 만든 계정은 가짜 주소(@noemail.invalid)를 쓴다.
alter table profiles add column if not exists login_id text;
alter table profiles drop constraint if exists profiles_login_id_format;
alter table profiles add constraint profiles_login_id_format check (login_id is null or login_id ~ '^[a-z0-9._-]{3,30}$');
create unique index if not exists profiles_login_id_unique on profiles (login_id) where login_id is not null;

-- 거래처 등록자·수정자, 허용 구분 (보령 목록 칸). 여러 번 실행해도 안전
alter table clients add column if not exists created_by uuid references profiles(id) default auth.uid();
alter table clients add column if not exists updated_by uuid references profiles(id);
alter table clients add column if not exists allowed_type text;  -- 허용 구분

create or replace function clients_touch() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end $$;

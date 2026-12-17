-- 거래처 수정일시 (보령 목록의 '수정일시' 칸). 여러 번 실행해도 안전
alter table clients add column if not exists updated_at timestamptz;

create or replace function clients_touch() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists clients_touch on clients;
create trigger clients_touch before update on clients
  for each row execute function clients_touch();

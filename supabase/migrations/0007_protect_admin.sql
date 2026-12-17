-- 관리자 잠김 방지: 본인 역할·사용 여부는 바꿀 수 없고, 사용 중인 관리자가 0명이 되는 변경도 막는다.
create or replace function protect_admins() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.id = auth.uid()
     and (new.role is distinct from old.role or new.active is distinct from old.active) then
    raise exception '본인 계정의 역할과 사용 여부는 다른 관리자만 바꿀 수 있습니다.';
  end if;
  if old.role = 'admin' and old.active and not (new.role = 'admin' and new.active)
     and (select count(*) from profiles where role = 'admin' and active and id <> old.id) = 0 then
    raise exception '사용 중인 관리자가 최소 1명은 있어야 합니다.';
  end if;
  return new;
end $$;
drop trigger if exists profiles_protect_admins on profiles;
create trigger profiles_protect_admins before update on profiles
  for each row execute function protect_admins();

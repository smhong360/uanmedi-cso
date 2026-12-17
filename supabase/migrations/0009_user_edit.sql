-- 사용자 수정·삭제
-- 삭제 = 보관: 로그인 차단(active=false) + 목록에서 숨김(archived_at). 그 사람이 남긴 기록(입력·정산 확인 등)은 그대로 둔다.
alter table profiles add column if not exists archived_at timestamptz;
-- 담당업체 연결 해제를 관리자가 할 수 있게 (변경 기록 audit_log 에 남음)
drop policy if exists "관리자 해제" on profile_partners;
create policy "관리자 해제" on profile_partners for delete using (is_admin());
grant delete on profile_partners to authenticated;

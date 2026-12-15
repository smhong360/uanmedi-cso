-- 마감 두 가지: 딜러 통계 마감(deadline, 기본 다음 달 5영업일) / 보령 제출 마감(boryung_deadline, 보령이 정한 날)
alter table month_settings add column if not exists boryung_deadline date;
comment on column month_settings.deadline is '딜러 통계 제출 마감 (기본: 다음 달 평일 기준 5일째)';
comment on column month_settings.boryung_deadline is '보령 제출 마감 (보령이 공지한 날짜, 관리자가 입력)';

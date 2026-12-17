#!/usr/bin/env python3
"""설치된 사이트를 최신 DB 구조로 맞추는 '누적 업데이트 SQL'을 만들어요.

0005 이후의 마이그레이션은 모두 여러 번 실행해도 안전하게 짜여 있어요
(add column if not exists, drop ... if exists 등). 새 마이그레이션을 추가하면
이 스크립트를 다시 돌려서 update_latest.sql 을 갱신하고 사용자에게 전달해요.
사용: python3 scripts/build_update_sql.py OUT.sql
"""
import pathlib, re, sys

root = pathlib.Path(__file__).resolve().parent.parent / 'supabase' / 'migrations'
files = sorted(p for p in root.glob('*.sql') if int(p.name[:4]) >= 5)
out = ['-- 유안메디 CSO 최신 업데이트 (누적, 여러 번 실행해도 안전)',
       '-- Supabase SQL Editor에 전부 붙여넣고 Run → 마지막에 OK 가 나오면 끝',
       f'-- 포함: {files[0].name} ~ {files[-1].name}', '']
for p in files:
    sql = p.read_text()
    if p.name.startswith('0010'):
        # 거래처종류 제약은 0011 이 최종 목록으로 다시 걸어요 (예전 목록으로 되돌리지 않게)
        sql = re.sub(r"alter table clients add constraint clients_kind_check\s+check \([^;]*\);\n", '', sql)
    out += [f'-- ===== {p.name} =====', sql.strip(), '']
out += ["notify pgrst, 'reload schema';  -- 새 칸을 바로 인식하게", "select 'OK' as 결과;", '']
pathlib.Path(sys.argv[1]).write_text('\n'.join(out))
print('wrote', sys.argv[1], [p.name for p in files])

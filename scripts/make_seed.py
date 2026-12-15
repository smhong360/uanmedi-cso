"""지금 구글 시트에서 옮겨 온 자료(supabase/seed/*.tsv)와 보령 요율표 엑셀로 seed.sql 을 만든다.
사용: python3 scripts/make_seed.py <요율표.xlsx> > supabase/seed/seed.sql
"""
import csv, sys, re
from pathlib import Path
import openpyxl

SEED = Path(__file__).resolve().parent.parent / 'supabase' / 'seed'

def lit(v):
    if v is None or v == '':
        return 'null'
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"

def tsv(name):
    with open(SEED / name, encoding='utf-8') as f:
        return list(csv.DictReader(f, delimiter='\t'))

out = ['-- 자동 생성: scripts/make_seed.py. 시트에서 옮긴 기준정보와 2026-11 통계.', 'begin;']

out.append("insert into company(id, name, biz_no, ceo, invoice_item, invoice_email, bank, account_no) values "
           "(1, '유안메디', '672-86-03000', '손종진', '마케팅용역수수료', 'uanmedi@naver.com', '산업은행', '022-9200-4308-702') "
           "on conflict (id) do nothing;")

for p in tsv('partners.tsv'):
    out.append(
        "insert into partners(code, name, contact_name, biz_no, phone, email, bank, account_no, contract_status, edu_new_on, edu_refresh_on, "
        "doc_sales_report, doc_biz_reg, doc_bankbook, doc_resubcontract, doc_contract) values ("
        + ', '.join(lit(p[k]) for k in ['code', 'name', 'contact_name', 'biz_no', 'phone', 'email', 'bank', 'account_no', 'contract_status', 'edu_new_on', 'edu_refresh_on'])
        + ", true, true, true, true, true) on conflict (code) do nothing;")

for c in tsv('clients.tsv'):
    out.append(
        "insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) "
        f"select {lit(c['code'])}, {lit(c['kind'])}, {lit(c['name'])}, {lit(c['ceo'])}, {lit(c['biz_no'])}, {lit(c['address'])}, "
        f"{lit(c['department'])}, {lit(c['expected_items'])}, {lit(int(c['expected_amount']) if c['expected_amount'] else None)}, "
        f"(select id from partners where name = {lit(c['partner'])}), {lit(c['boryung_own_code'])} "
        "on conflict (code) do nothing;")

# 요율표
wb = openpyxl.load_workbook(sys.argv[1], data_only=True)
ws = wb.worksheets[0]
head = None
version = None
items = []
for row in ws.iter_rows(values_only=True):
    for v in row:
        m = re.search(r'(\d{4})\.(\d{2})\.(\d{2})\s*기준', str(v or ''))
        if m and not version:
            version = f'v{m[1]}.{m[2]}.{m[3]}'
    if head is None:
        if '코드' in row and '수수료(%)' in row:
            head = {h: i for i, h in enumerate(row) if h}
        continue
    code = re.sub(r'\D', '', str(row[head['코드']] or ''))
    if not code:
        continue
    g = lambda k: row[head[k]] if row[head[k]] is not None else ''
    rate = float(g('수수료(%)') or 0)
    items.append(dict(code=code, class1=g('Class-1'), class2=g('Class-2'), class3=g('Class-3'), name=g('제품명'),
                      ingredient=g('성분/함량'), pay_type=g('전문/일반'), form=g('제형'), pack=g('포장 단위'),
                      base_price=g('기준가') or None, period=g('기간'), policy=g('참고 사항'), stock=g('재고 및 입고'),
                      rate=round(rate * 100, 1) if rate <= 1 else rate))

DEALER_NOTE = {'641904560': '30T 재고 있음'}  # 시트 '딜러 안내 메모'
out.append(f"insert into rate_versions(version, effective_from, received_on, applied_at, note) values "
           f"({lit(version)}, '2026-09-01', '2026-12-01', now(), '시트에서 옮김: 2026-09 처방월부터 적용') on conflict (version) do nothing;")
vid = f"(select id from rate_versions where version = {lit(version)})"
for it in items:
    out.append(
        "insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) "
        f"select {vid}, {lit(it['code'])}, true, '보령', '보령', {lit(it['class1'])}, {lit(it['class2'])}, {lit(it['class3'])}, {lit(it['name'])}, "
        f"{lit(it['ingredient'])}, {lit(it['pay_type'])}, {lit(it['form'])}, {lit(it['pack'])}, {lit(it['base_price'])}, {lit(it['period'])}, "
        f"{lit(it['policy'])}, {lit(it['stock'])}, {lit(DEALER_NOTE.get(it['code']))} on conflict do nothing;")
    out.append(f"insert into product_rates_internal select {vid}, {lit(it['code'])}, {lit(it['rate'])} on conflict do nothing;")

out.append("insert into month_settings(rx_month, deadline) values ('2026-11-01', '2026-12-07') on conflict do nothing;")
for s in tsv('stats_2026-11.tsv'):
    out.append(
        "insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) "
        f"select '2026-11-01', (select id from clients where name = {lit(s['client'])}), {lit(s['maker'])}, {lit(s['code'])}, {lit(s['name'])}, "
        f"{s['qty']}, {s['days'] or 'null'}, {s['price']}, {s['amount']}, {lit(s['pay_type'])};")

out.append('commit;')
print('\n'.join(out))
print(f'-- 품목 {len(items)}개, 판 {version}', file=sys.stderr)

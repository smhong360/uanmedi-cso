-- 읽기 전용 점검: 최신 요율표에서 딜러 요율이 비었거나 보령 요율과 다른 품목
\pset format aligned
with v as (select id, version from rate_versions where applied_at is not null order by effective_from desc limit 1)
select v.version, p.name, p.insurance_code, p.dealer_rate, pri.boryung_rate,
       case when p.dealer_rate is null then '딜러 요율 없음' else '다름' end as 상태
from v join products p on p.rate_version_id = v.id
left join product_rates_internal pri on pri.rate_version_id = v.id and pri.insurance_code = p.insurance_code
where p.dealer_rate is distinct from pri.boryung_rate
order by p.name;
select count(*) as 전체_품목 from products p where p.rate_version_id = (select id from rate_versions where applied_at is not null order by effective_from desc limit 1);

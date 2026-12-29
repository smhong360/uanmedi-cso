\pset format aligned
with v as (select id from rate_versions where applied_at is not null order by effective_from desc limit 1)
select p.name, p.insurance_code, p.stock, p.dealer_note from v join products p on p.rate_version_id=v.id
where p.archived_at is null and (coalesce(p.stock,'') !~ '^\s*정상\s*$' or p.name like '맥스노펜%' or coalesce(p.dealer_note,'') ~ '재고|품절|입고') order by p.name;

\pset format aligned
with v as (select id from rate_versions where applied_at is not null order by effective_from desc limit 1)
select p.name, p.insurance_code, p.pack, p.stock from v join products p on p.rate_version_id=v.id
where p.archived_at is null and coalesce(p.stock,'') !~ '^\s*정상\s*$' order by p.name;
select p.name, p.insurance_code, p.stock from products p join rate_versions v on v.id=p.rate_version_id
where v.applied_at is not null and p.insurance_code in ('641906730','641906390','641904221','641907610') or p.name like '악토퀸%' order by v.effective_from desc;

-- 영역 D: 비로그인 임시 공유 링크 (토큰 해시 + 선택 PIN + 만료일 + 화이트리스트 RPC)
-- 원칙: anon 역할에 기존 업무 테이블 SELECT 권한을 절대 열지 않는다.

create table if not exists share_links (
  id             uuid primary key default gen_random_uuid(),
  token_hash     text not null unique,
  token_hint     text not null,                  -- 목록 표시용 앞 8자리
  kind           text not null check (kind in ('settlement','filtering','rate_sheet')),
  partner_id     uuid references partners(id),
  rx_month       date,
  ref_id         uuid,
  pin_hash       text,
  has_pin        boolean not null default false,
  expires_at     timestamptz not null,
  revoked_at     timestamptz,
  view_count     int not null default 0,
  last_viewed_at timestamptz,
  note           text,
  created_by     uuid references profiles(id) default auth.uid(),
  created_at     timestamptz not null default now()
);

alter table share_links enable row level security;
drop policy if exists "내부 읽기" on share_links;
drop policy if exists "내부 추가" on share_links;
drop policy if exists "내부 수정" on share_links;
create policy "내부 읽기" on share_links for select using (is_internal_reader());
create policy "내부 추가" on share_links for insert with check (is_staff());
create policy "내부 수정" on share_links for update using (is_staff());

drop trigger if exists share_links_audit on share_links;
create trigger share_links_audit after insert or update or delete on share_links
  for each row execute function audit_trigger();

-- 공유 링크 발급 RPC (내부 직원 전용, 원본 토큰은 발급 시 1회만 반환)
create or replace function create_share_link(
  p_kind text,
  p_partner_id uuid default null,
  p_rx_month date default null,
  p_ref_id uuid default null,
  p_pin text default null,
  p_days int default 7,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  raw_token text;
  thash text;
  phash text;
  clean_pin text;
  exp timestamptz;
  new_id uuid;
begin
  if not is_staff() then raise exception '권한이 없습니다.'; end if;
  if p_kind not in ('settlement','filtering','rate_sheet') then raise exception '지원하지 않는 공유 유형입니다.'; end if;
  raw_token := encode(gen_random_bytes(16), 'hex');
  thash := encode(digest(raw_token, 'sha256'), 'hex');
  clean_pin := nullif(trim(coalesce(p_pin, '')), '');
  phash := case when clean_pin is not null then encode(digest(clean_pin, 'sha256'), 'hex') else null end;
  exp := now() + make_interval(days => greatest(1, least(coalesce(p_days, 7), 30)));

  insert into share_links(token_hash, token_hint, kind, partner_id, rx_month, ref_id, pin_hash, has_pin, expires_at, note)
  values (thash, left(raw_token, 8), p_kind, p_partner_id, p_rx_month, p_ref_id, phash, (phash is not null), exp, p_note)
  returning id into new_id;

  return jsonb_build_object('id', new_id, 'token', raw_token, 'expires_at', exp);
end $$;

-- 비로그인 공유 리포트 조회 RPC (화이트리스트 필드만 반환 — 보령 원가·내부 메모 절대 미포함)
create or replace function get_shared_report(p_token text, p_pin text default null)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  sl share_links;
  pname text;
  comp jsonb;
  payload jsonb;
  rv_id uuid;
  s_rec record;
begin
  if coalesce(trim(p_token), '') = '' then
    return jsonb_build_object('status', 'invalid');
  end if;

  select * into sl from share_links
   where token_hash = encode(digest(trim(p_token), 'sha256'), 'hex');

  if sl.id is null or sl.revoked_at is not null or sl.expires_at <= now() then
    return jsonb_build_object('status', 'expired');
  end if;

  select name into pname from partners where id = sl.partner_id;

  if sl.has_pin then
    if coalesce(trim(p_pin), '') = '' then
      return jsonb_build_object(
        'status', 'pin_required',
        'kind', sl.kind,
        'partner_name', coalesce(pname, '전체 딜러'),
        'expires_at', sl.expires_at
      );
    end if;
    if encode(digest(trim(p_pin), 'sha256'), 'hex') <> sl.pin_hash then
      return jsonb_build_object('status', 'invalid_pin');
    end if;
  end if;

  update share_links
     set view_count = view_count + 1, last_viewed_at = now()
   where id = sl.id;

  select jsonb_build_object(
           'name', name, 'biz_no', biz_no,
           'invoice_item', invoice_item, 'invoice_email', invoice_email
         ) into comp
    from company where id = 1;

  if sl.kind = 'settlement' then
    select * into s_rec from settlements
     where archived_at is null
       and status <> '작성중'
       and (
         (sl.ref_id is not null and id = sl.ref_id)
         or (sl.ref_id is null and partner_id = sl.partner_id and rx_month = sl.rx_month)
       )
     order by rx_month desc
     limit 1;

    if s_rec.id is null then
      return jsonb_build_object('status', 'empty', 'message', '확정된 정산서가 아직 없습니다.');
    end if;

    select jsonb_build_object(
      'settlement', jsonb_build_object(
        'rx_month', s_rec.rx_month,
        'status', s_rec.status,
        'pay_due', s_rec.pay_due,
        'stat_total', s_rec.stat_total,
        'pay_total', s_rec.pay_total,
        'note', s_rec.note
      ),
      'lines', coalesce((
        select jsonb_agg(jsonb_build_object(
          'client_name', l.client_name,
          'maker', l.maker,
          'product_name', l.product_name,
          'unit_price', l.unit_price,
          'qty', l.qty,
          'stat_amount', l.stat_amount,
          'rate', l.rate,
          'pay_amount', l.pay_amount,
          'note', l.note
        ) order by l.sort, l.created_at)
        from settlement_lines l where l.settlement_id = s_rec.id
      ), '[]'::jsonb)
    ) into payload;

  elsif sl.kind = 'filtering' then
    select jsonb_build_object(
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
          'client_name', f.client_name,
          'biz_no', f.biz_no,
          'result', f.result,
          'blocked_items', f.blocked_items,
          'base_amount', f.base_amount,
          'boryung_note', f.boryung_note,
          'version', f.version,
          'replied_on', f.replied_on
        ) order by f.client_name)
        from filtering_latest f
        where f.partner_id = sl.partner_id
      ), '[]'::jsonb)
    ) into payload;

  elsif sl.kind = 'rate_sheet' then
    rv_id := rate_version_for(coalesce(sl.rx_month, date_trunc('month', current_date)::date));
    select jsonb_build_object(
      'version', (select version from rate_versions where id = rv_id),
      'products', coalesce((
        select jsonb_agg(jsonb_build_object(
          'name', p.name,
          'ingredient', p.ingredient,
          'class2', p.class2,
          'pack', p.pack,
          'base_price', p.base_price,
          'insurance_code', p.insurance_code,
          'stock', p.stock,
          'dealer_rate', p.dealer_rate,
          'dealer_note', p.dealer_note
        ) order by p.name)
        from products p
        where p.rate_version_id = rv_id and p.visible
      ), '[]'::jsonb)
    ) into payload;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'kind', sl.kind,
    'partner_name', coalesce(pname, '전체 딜러'),
    'expires_at', sl.expires_at,
    'view_count', sl.view_count + 1,
    'company', comp,
    'data', payload
  );
end $$;

grant select, insert, update on share_links to authenticated, service_role;
grant execute on function create_share_link(text, uuid, date, uuid, text, int, text) to authenticated, service_role;
grant execute on function get_shared_report(text, text) to anon, authenticated, service_role;

import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { q, loadClients, loadPartners } from '../lib/data'
import { downloadBlob, nextMonth } from '../lib/boryungExcel'
import DatePicker from '../components/DatePicker'
import ColumnFilter, { passes, isActive, cmp, type ColFilter, type SortDir } from '../components/ColumnFilter'

/**
 * 통계관리: 보령 '처방전 관리'처럼
 *  위 = 조회 조건, 가운데 = 거래처·처방월별 한 줄 + 합계, 아래 = 고른 줄의 품목 상세 + 합계
 */

interface Row {
  id: string
  rx_month: string
  client_id: string
  client_name: string
  partner_id: string | null
  partner_name: string | null
  maker: string
  insurance_code: string | null
  product_name: string
  total_qty: number
  days: number | null
  unit_price: number
  amount_image: number | null
  pay_type: string | null
  include: boolean
  stat_amount: number
  check_ok: boolean
  boryung_rate: number | null
  boryung_target: boolean
}

interface Group {
  key: string
  rx_month: string
  client_id: string
  client_name: string
  partner: string
  rx_type: string
  client_class: string
  biz_no: string
  own_code: string
  items: Row[]
  count: number
  amount: number
  fee: number
  targetAmount: number
  status: string
  check: string
  proof: boolean
}

const RX = ['처방(EDI)', '약국조제', '수기', '공급내역', '도매매출', '거래명세서', '기타']
const ym = (d: string) => d.slice(0, 7)
const won = (n: number) => Math.round(n).toLocaleString('ko-KR')
const num = (n: number | null | undefined, d = 0) =>
  n == null ? '' : Number(n).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d })
const feeOf = (r: Row) => (r.boryung_target && r.boryung_rate != null ? Math.round((r.stat_amount * r.boryung_rate) / 100) : 0)

function monthShift(base: Date, add: number) {
  const d = new Date(base.getFullYear(), base.getMonth() + add, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
}

export default function StatManage() {
  const today = new Date()
  const emptyQ = {
    from: monthShift(today, -1),
    to: monthShift(today, 0),
    rx: '',
    client: '',
    partner: '',
    product: '',
    maker: '',
    target: 'boryung',
    proof: '',
    status: '',
  }
  const [draft, setDraft] = useState(emptyQ)
  const [qry, setQry] = useState(emptyQ)
  const dq = <K extends keyof typeof emptyQ>(k: K, v: (typeof emptyQ)[K]) => setDraft((x) => ({ ...x, [k]: v }))
  const draftRef = useRef(draft)
  draftRef.current = draft
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault()
        setQry({ ...draftRef.current })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const [data, setData] = useState<{
    rows: Row[]
    clients: Map<string, { rx_type: string; client_class: string; biz_no: string; own: string }>
    partners: { id: string; name: string }[]
    submitted: Set<string>
    photos: Set<string>
  } | null>(null)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(false)
  const [selKey, setSelKey] = useState<string | null>(null)
  const [colFilters, setColFilters] = useState<Record<string, ColFilter | undefined>>({})
  const [sortBy, setSortBy] = useState<{ h: string; dir: 'asc' | 'desc' } | null>(null)

  // 처방월 기간이 바뀌어 조회할 때만 서버에서 다시 읽어요
  useEffect(() => {
    let alive = true
    setLoading(true)
    setErr('')
    ;(async () => {
      try {
        const [rows, clients, partners, subs, photos] = await Promise.all([
          q<Row[]>(
            supabase
              .from('stat_rows_internal')
              .select(
                'id, rx_month, client_id, client_name, partner_id, partner_name, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type, include, stat_amount, check_ok, boryung_rate, boryung_target',
              )
              .gte('rx_month', qry.from)
              .lte('rx_month', qry.to)
              .is('archived_at', null)
              .order('rx_month')
              .order('client_name')
              .limit(20000),
          ),
          loadClients(),
          loadPartners(true),
          q<{ stat_row_id: string }[]>(supabase.from('stat_rows_submission').select('stat_row_id')).catch(() => []),
          q<{ client_id: string; rx_month: string }[]>(
            supabase.from('stat_photos').select('client_id, rx_month').gte('rx_month', qry.from).lte('rx_month', qry.to).is('archived_at', null),
          ).catch(() => []),
        ])
        if (!alive) return
        setData({
          rows,
          clients: new Map(
            clients.map((c) => [
              c.id,
              { rx_type: c.rx_type ?? '처방(EDI)', client_class: c.client_class ?? '', biz_no: c.biz_no, own: c.boryung_own_code ?? '' },
            ]),
          ),
          partners,
          submitted: new Set(subs.map((s) => s.stat_row_id)),
          photos: new Set(photos.map((p) => `${p.client_id}|${ym(p.rx_month)}`)),
        })
      } catch (e) {
        if (alive) setErr(e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [qry.from, qry.to])

  const has = (v: string | null | undefined, w: string) => !w.trim() || (v ?? '').toLowerCase().includes(w.trim().toLowerCase())

  // 품목 조건(제조사·제품명·대상)으로 먼저 거른 뒤 거래처·처방월로 묶어요
  const groups: Group[] = useMemo(() => {
    if (!data) return []
    const map = new Map<string, Group>()
    for (const r of data.rows) {
      if (qry.target === 'boryung' && !r.boryung_target) continue
      if (qry.target === 'other' && r.boryung_target) continue
      if (!has(r.maker, qry.maker) || !(has(r.product_name, qry.product) || has(r.insurance_code, qry.product))) continue
      const key = `${r.client_id}|${ym(r.rx_month)}`
      let g = map.get(key)
      if (!g) {
        const c = data.clients.get(r.client_id)
        g = {
          key,
          rx_month: ym(r.rx_month),
          client_id: r.client_id,
          client_name: r.client_name,
          partner: r.partner_name ?? '',
          rx_type: c?.rx_type ?? '',
          client_class: c?.client_class ?? '',
          biz_no: c?.biz_no ?? '',
          own_code: c?.own ?? '',
          items: [],
          count: 0,
          amount: 0,
          fee: 0,
          targetAmount: 0,
          status: '',
          check: '',
          proof: data.photos.has(key),
        }
        map.set(key, g)
      }
      g.items.push(r)
    }
    for (const g of map.values()) {
      g.count = g.items.length
      g.amount = g.items.reduce((s, r) => s + Number(r.stat_amount), 0)
      g.fee = g.items.reduce((s, r) => s + feeOf(r), 0)
      const t = g.items.filter((r) => r.boryung_target)
      g.targetAmount = t.reduce((s, r) => s + Number(r.stat_amount), 0)
      const sub = t.filter((r) => data.submitted.has(r.id)).length
      g.status = t.length === 0 ? '대상 없음' : sub === 0 ? '미제출' : sub === t.length ? '보령 제출' : '일부 제출'
      g.check = g.items.every((r) => r.check_ok) ? 'OK' : '확인 필요'
    }
    return [...map.values()].filter(
      (g) =>
        (!qry.rx || g.rx_type === qry.rx) &&
        has(g.client_name, qry.client) &&
        (!qry.partner || g.partner === qry.partner) &&
        (!qry.proof || (qry.proof === 'Y') === g.proof) &&
        (!qry.status || g.status === qry.status),
    )
  }, [data, qry])

  type Col = { h: string; cls?: string; v: (g: Group, i: number) => React.ReactNode; t?: (g: Group) => string; f?: (g: Group) => string }
  const cols: Col[] = [
    { h: '순번', cls: 'num', v: (_g, i) => i + 1 },
    { h: '처방월', v: (g) => g.rx_month, f: (g) => g.rx_month },
    { h: '정산월', v: (g) => nextMonth(g.rx_month), t: (g) => nextMonth(g.rx_month) },
    { h: '처방/조제', v: (g) => g.rx_type, f: (g) => g.rx_type },
    {
      h: '상태',
      v: (g) => <span className={`badge ${g.status === '보령 제출' ? 'good' : g.status === '미제출' ? 'warn' : g.status === '일부 제출' ? 'blue' : ''}`}>{g.status}</span>,
      f: (g) => g.status,
    },
    { h: '거래처', cls: 'sticky-col', v: (g) => <b>{g.client_name}</b>, f: (g) => g.client_name },
    { h: '거래처구분', v: (g) => g.client_class, f: (g) => g.client_class },
    { h: '품목수', cls: 'num', v: (g) => g.count, t: (g) => String(g.count) },
    { h: '합계금액', cls: 'num', v: (g) => won(g.amount), t: (g) => String(Math.round(g.amount)) },
    { h: '제약 수수료', cls: 'num', v: (g) => won(g.fee), t: (g) => String(g.fee) },
    { h: '검수', v: (g) => (g.check === 'OK' ? 'OK' : <span className="badge bad">확인 필요</span>), f: (g) => g.check },
    { h: '증빙자료', v: (g) => (g.proof ? 'Y' : 'N'), f: (g) => (g.proof ? 'Y' : 'N') },
    { h: '사업자번호', v: (g) => g.biz_no, t: (g) => g.biz_no },
    { h: '자체코드', v: (g) => g.own_code, t: (g) => g.own_code },
    { h: '담당업체', v: (g) => g.partner, f: (g) => g.partner },
  ]

  let list = groups.filter((g) => cols.every((c) => !c.f || passes(colFilters[c.h], c.f(g))))
  if (sortBy) {
    const col = cols.find((c) => c.h === sortBy.h)
    const k = col?.t ?? col?.f
    if (k) {
      list = [...list].sort((a, b) => {
        const x = k(a).trim()
        const y = k(b).trim()
        if (!x || !y) return x ? -1 : y ? 1 : 0
        return sortBy.dir === 'asc' ? cmp(x, y) : cmp(y, x)
      })
    }
  }
  const setSort = (h: string, dir: SortDir) => setSortBy(dir ? { h, dir } : null)
  const cycleSort = (h: string) => setSort(h, sortBy?.h !== h ? 'asc' : sortBy.dir === 'asc' ? 'desc' : null)
  const activeCount = Object.values(colFilters).filter(isActive).length

  const sel = list.find((g) => g.key === selKey) ?? null
  const tot = {
    count: list.reduce((s, g) => s + g.count, 0),
    amount: list.reduce((s, g) => s + g.amount, 0),
    fee: list.reduce((s, g) => s + g.fee, 0),
  }

  type DCol = { h: string; cls?: string; v: (r: Row) => React.ReactNode; x: (r: Row) => string | number }
  const dcols: DCol[] = [
    { h: '제조사', v: (r) => r.maker, x: (r) => r.maker },
    { h: '보험코드', v: (r) => r.insurance_code, x: (r) => r.insurance_code ?? '' },
    { h: '제품', v: (r) => r.product_name, x: (r) => r.product_name },
    { h: '급여', v: (r) => r.pay_type, x: (r) => r.pay_type ?? '' },
    { h: '단가', cls: 'num', v: (r) => num(r.unit_price), x: (r) => Number(r.unit_price) },
    { h: '제약 수수료율', cls: 'num', v: (r) => (r.boryung_target && r.boryung_rate != null ? num(r.boryung_rate, 2) : ''), x: (r) => (r.boryung_target ? (r.boryung_rate ?? '') : '') },
    { h: '수량', cls: 'num', v: (r) => num(r.total_qty, 2), x: (r) => Number(r.total_qty) },
    { h: '일수', cls: 'num', v: (r) => num(r.days), x: (r) => r.days ?? '' },
    { h: '금액', cls: 'num', v: (r) => num(r.stat_amount), x: (r) => Number(r.stat_amount) },
    { h: '제약 수수료', cls: 'num', v: (r) => num(feeOf(r)), x: (r) => feeOf(r) },
    { h: '이미지 금액', cls: 'num', v: (r) => num(r.amount_image), x: (r) => r.amount_image ?? '' },
    { h: '검수', v: (r) => (r.check_ok ? 'OK' : <span className="badge bad">불일치</span>), x: (r) => (r.check_ok ? 'OK' : '불일치') },
    { h: '보령 대상', v: (r) => (r.boryung_target ? 'Y' : 'N'), x: (r) => (r.boryung_target ? 'Y' : 'N') },
    { h: '보령 제출', v: (r) => (data?.submitted.has(r.id) ? 'Y' : ''), x: (r) => (data?.submitted.has(r.id) ? 'Y' : '') },
    { h: '정산포함', v: (r) => (r.include ? 'Y' : 'N'), x: (r) => (r.include ? 'Y' : 'N') },
  ]

  async function exportExcel() {
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    const style = (ws: import('exceljs').Worksheet, n: number) => {
      const head = ws.getRow(1)
      head.font = { bold: true, color: { argb: 'FFFFFFFF' } }
      head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0039C8' } }
      head.alignment = { horizontal: 'center', vertical: 'middle' }
      ws.views = [{ state: 'frozen', ySplit: 1 }]
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: n } }
      ws.columns.forEach((c) => {
        let w = 6
        c.eachCell?.({ includeEmpty: false }, (cell) => {
          const t = typeof cell.value === 'number' ? cell.value.toLocaleString() : String(cell.value ?? '')
          w = Math.max(w, [...t].reduce((s, ch) => s + (ch.charCodeAt(0) > 255 ? 2 : 1), 0) + 2)
        })
        c.width = Math.min(w, 45)
      })
    }
    const ws1 = wb.addWorksheet('처방전별')
    const h1 = ['순번', '처방월', '정산월', '처방/조제', '상태', '거래처', '거래처구분', '품목수', '합계금액', '제약 수수료', '검수', '증빙자료', '사업자번호', '자체코드', '담당업체']
    ws1.addRow(h1)
    list.forEach((g, i) =>
      ws1.addRow([i + 1, g.rx_month, nextMonth(g.rx_month), g.rx_type, g.status, g.client_name, g.client_class, g.count, Math.round(g.amount), g.fee, g.check, g.proof ? 'Y' : 'N', g.biz_no, g.own_code, g.partner]),
    )
    const t1 = ws1.addRow(['합계', '', '', '', '', '', '', tot.count, Math.round(tot.amount), tot.fee])
    t1.font = { bold: true }
    ;[9, 10].forEach((c) => (ws1.getColumn(c).numFmt = '#,##0'))
    style(ws1, h1.length)

    const ws2 = wb.addWorksheet('품목 상세')
    const h2 = ['처방월', '거래처', '사업자번호', '담당업체', ...dcols.map((c) => c.h)]
    ws2.addRow(h2)
    list.forEach((g) => g.items.forEach((r) => ws2.addRow([g.rx_month, g.client_name, g.biz_no, g.partner, ...dcols.map((c) => c.x(r))])))
    ws2.getColumn(h2.indexOf('금액') + 1).numFmt = '#,##0'
    ws2.getColumn(h2.indexOf('제약 수수료') + 1).numFmt = '#,##0'
    ws2.getColumn(h2.indexOf('단가') + 1).numFmt = '#,##0'
    style(ws2, h2.length)

    const buf = await wb.xlsx.writeBuffer()
    downloadBlob(
      new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      `통계관리_${ym(qry.from)}~${ym(qry.to)}.xlsx`,
    )
  }

  const reset = () => {
    setDraft(emptyQ)
    setQry(emptyQ)
    setColFilters({})
    setSortBy(null)
  }

  return (
    <div>
      <div className="page-top" style={{ marginBottom: 16 }}>
        <h1>통계관리</h1>
      </div>

      <div className="search-box" onKeyDown={(e) => e.key === 'Enter' && setQry({ ...draft })}>
        <div className="search-grid stat-grid">
          <label>처방월</label>
          <div className="range">
            <DatePicker month value={draft.from} onChange={(v) => v && dq('from', v)} />
            <span>~</span>
            <DatePicker month value={draft.to} onChange={(v) => v && dq('to', v)} />
          </div>
          <label>처방/조제구분</label>
          <select value={draft.rx} onChange={(e) => dq('rx', e.target.value)}>
            <option value="">전체</option>
            {RX.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <label>제품명</label>
          <input value={draft.product} placeholder="제품명·보험코드" onChange={(e) => dq('product', e.target.value)} />
          <label>대상</label>
          <select value={draft.target} onChange={(e) => dq('target', e.target.value)}>
            <option value="boryung">보령 제출대상</option>
            <option value="">전체 제약사</option>
            <option value="other">보령 대상 아님</option>
          </select>
          <label>증빙자료</label>
          <select value={draft.proof} onChange={(e) => dq('proof', e.target.value)}>
            <option value="">전체</option>
            <option value="Y">등록건</option>
            <option value="N">미등록건</option>
          </select>

          <label>거래처명</label>
          <input value={draft.client} onChange={(e) => dq('client', e.target.value)} />
          <label>담당업체</label>
          <select value={draft.partner} onChange={(e) => dq('partner', e.target.value)}>
            <option value="">전체</option>
            {(data?.partners ?? []).map((p) => (
              <option key={p.id}>{p.name}</option>
            ))}
          </select>
          <label>제조사</label>
          <input value={draft.maker} onChange={(e) => dq('maker', e.target.value)} />
          <label>상태</label>
          <select value={draft.status} onChange={(e) => dq('status', e.target.value)}>
            <option value="">전체</option>
            <option>보령 제출</option>
            <option>일부 제출</option>
            <option>미제출</option>
            <option>대상 없음</option>
          </select>
          <span />
          <span />
        </div>
        <div className="search-actions">
          <button onClick={() => setQry({ ...draft })} title="F1 또는 Enter">
            조회(F1)
          </button>
          <button className="secondary" onClick={exportExcel} disabled={list.length === 0}>
            Excel
          </button>
          <button className="link muted" onClick={reset}>
            조건 지우기
          </button>
        </div>
      </div>

      {err && <div className="msg error">{err}</div>}
      <div className="row" style={{ margin: '-4px 0 8px' }}>
        <span className="muted">{loading ? '불러오는 중…' : '줄을 누르면 아래에 품목 상세가 나와요.'}</span>
        <span className="muted" style={{ marginLeft: 'auto' }}>
          {activeCount > 0 && (
            <button className="link" style={{ marginRight: 10 }} onClick={() => setColFilters({})}>
              열 필터 {activeCount}개 모두 지우기
            </button>
          )}
          {list.length}건
        </span>
      </div>

      <div className="table-wrap list-scroll stat-top">
        <table className="wide-list">
          <thead>
            <tr>
              {cols.map((col) => (
                <th key={col.h} className={col.cls}>
                  <span className="th-f">
                    {col.t || col.f ? (
                      <button type="button" className="th-sort" onClick={() => cycleSort(col.h)} title="눌러서 정렬">
                        {col.h}
                        {sortBy?.h === col.h && <span className="sort-arrow">{sortBy.dir === 'asc' ? '▲' : '▼'}</span>}
                      </button>
                    ) : (
                      col.h
                    )}
                    {col.f && (
                      <ColumnFilter
                        title={col.h}
                        values={groups.map(col.f)}
                        filter={colFilters[col.h]}
                        onChange={(f) => setColFilters((x) => ({ ...x, [col.h]: f }))}
                        sort={sortBy?.h === col.h ? sortBy.dir : null}
                        onSort={(d) => setSort(col.h, d)}
                      />
                    )}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((g, i) => (
              <tr key={g.key} className={`clickable${selKey === g.key ? ' selected' : ''}`} onClick={() => setSelKey(g.key)}>
                {cols.map((col) => (
                  <td key={col.h} className={col.cls}>
                    {col.v(g, i)}
                  </td>
                ))}
              </tr>
            ))}
            {!loading && list.length === 0 && (
              <tr>
                <td colSpan={cols.length} className="muted">
                  조건에 맞는 통계가 없어요.
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="total-row">
              {cols.map((col) => (
                <td key={col.h} className={col.cls}>
                  {col.h === '순번' ? '합계' : col.h === '품목수' ? tot.count : col.h === '합계금액' ? won(tot.amount) : col.h === '제약 수수료' ? won(tot.fee) : ''}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="detail-head">
        <b>품목 상세</b>
        {sel ? (
          <span className="muted">
            {sel.rx_month} · {sel.client_name} · {sel.partner || '미배정'}
          </span>
        ) : (
          <span className="muted">위 목록에서 줄을 골라 주세요.</span>
        )}
      </div>
      <div className="table-wrap list-scroll stat-detail">
        <table className="wide-list">
          <thead>
            <tr>
              <th className="num">순번</th>
              {dcols.map((c) => (
                <th key={c.h} className={c.cls}>
                  {c.h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(sel?.items ?? []).map((r, i) => (
              <tr key={r.id}>
                <td className="num">{i + 1}</td>
                {dcols.map((c) => (
                  <td key={c.h} className={c.cls}>
                    {c.v(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {sel && (
            <tfoot>
              <tr className="total-row">
                <td className="num">합계</td>
                {dcols.map((c) => (
                  <td key={c.h} className={c.cls}>
                    {c.h === '수량'
                      ? num(sel.items.reduce((s, r) => s + Number(r.total_qty), 0), 2)
                      : c.h === '금액'
                        ? won(sel.amount)
                        : c.h === '제약 수수료'
                          ? won(sel.fee)
                          : ''}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  )
}

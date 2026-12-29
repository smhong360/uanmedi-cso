import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, defaultRxMonth, toMonthDate, won } from '../lib/supabase'
import { useLoad, q, loadPartners } from '../lib/data'
import MonthPicker from '../components/MonthPicker'

interface ReconLine {
  id: string
  partner_id: string | null
  submitted_amount: number
  recognized_amount: number
  boryung_rate: number | null
  boryung_fee: number
  diff_type: string
  adjusted: boolean
}

interface StatRowInternal {
  id: string
  partner_id: string | null
  stat_amount: number
  boryung_rate: number | null
  boryung_target: boolean
  include: boolean
}

interface SettlementRow {
  id: string
  partner_id: string
  status: string
  pay_total: number
  pay_due: string | null
}

interface BoryungSettlement {
  status: string
  boryung_pay_due: string | null
  paid_on: string | null
  paid_amount: number | null
}

/** 관리자 전용 마진 · 손익 대시보드 (보령 수수료 vs 딜러 지급수수료) */
export default function MarginDashboard() {
  const [ym, setYm] = useState(defaultRxMonth())
  const month = toMonthDate(ym)

  const { data, error } = useLoad(async () => {
    const [partners, settles, bs, reconLines, statRows, subRows] = await Promise.all([
      loadPartners(true),
      q<SettlementRow[]>(supabase.from('settlements').select('id, partner_id, status, pay_total, pay_due').eq('rx_month', month).is('archived_at', null)).catch(() => []),
      q<BoryungSettlement | null>(supabase.from('boryung_settlements').select('status, boryung_pay_due, paid_on, paid_amount').eq('rx_month', month).maybeSingle()).catch(() => null),
      q<ReconLine[]>(supabase.from('boryung_settlement_lines').select('id, partner_id, submitted_amount, recognized_amount, boryung_rate, boryung_fee, diff_type, adjusted').eq('rx_month', month).is('archived_at', null)).catch(() => []),
      q<StatRowInternal[]>(supabase.from('stat_rows_internal').select('id, partner_id, stat_amount, boryung_rate, boryung_target, include').eq('rx_month', month).is('archived_at', null)).catch(() => []),
      q<{ stat_row_id: string }[]>(supabase.from('stat_rows_submission').select('stat_row_id')).catch(() => []),
    ])

    const subSet = new Set(subRows.map((s) => s.stat_row_id))
    const pName = new Map(partners.map((p) => [p.id, p.name]))
    const sMap = new Map(settles.map((s) => [s.partner_id, s]))

    const agg = new Map<
      string,
      { id: string; name: string; submitted: number; recognized: number; boryungFee: number; dealerPay: number; status: string; unadjDiff: number }
    >()

    const ensure = (pid: string | null) => {
      const k = pid ?? '__none__'
      let cur = agg.get(k)
      if (!cur) {
        const s = pid ? sMap.get(pid) : undefined
        cur = {
          id: k,
          name: pid ? pName.get(pid) ?? '알 수 없음' : '미배정',
          submitted: 0,
          recognized: 0,
          boryungFee: 0,
          dealerPay: Number(s?.pay_total ?? 0),
          status: s?.status ?? '정산 전',
          unadjDiff: 0,
        }
        agg.set(k, cur)
      }
      return cur
    }

    const usingRecon = reconLines.length > 0
    if (usingRecon) {
      for (const r of reconLines) {
        const cur = ensure(r.partner_id)
        cur.submitted += Number(r.submitted_amount || 0)
        cur.recognized += Number(r.recognized_amount || 0)
        cur.boryungFee += Number(r.boryung_fee || 0)
        if (r.diff_type !== '일치' && !r.adjusted) cur.unadjDiff += 1
      }
    } else {
      for (const r of statRows) {
        if (!r.boryung_target || !r.include || !subSet.has(r.id)) continue
        const cur = ensure(r.partner_id)
        const amt = Number(r.stat_amount || 0)
        cur.submitted += amt
        cur.recognized += amt
        cur.boryungFee += Math.round((amt * Number(r.boryung_rate ?? 0)) / 100)
      }
    }

    for (const s of settles) ensure(s.partner_id)

    const rows = [...agg.values()].sort((a, b) => b.boryungFee - a.boryungFee)
    return { bs, rows, usingRecon }
  }, [month])

  const rows = data?.rows ?? []
  const totSub = rows.reduce((s, r) => s + r.submitted, 0)
  const totRec = rows.reduce((s, r) => s + r.recognized, 0)
  const totBFee = rows.reduce((s, r) => s + r.boryungFee, 0)
  const totDPay = rows.reduce((s, r) => s + r.dealerPay, 0)
  const netMargin = totBFee - totDPay
  const marginPct = totRec > 0 ? ((netMargin / totRec) * 100).toFixed(1) : '0.0'
  const unadjTotal = rows.reduce((s, r) => s + r.unadjDiff, 0)
  const maxFee = Math.max(...rows.map((r) => Math.max(r.boryungFee, r.dealerPay)), 1)

  return (
    <div>
      <div className="page-top">
        <div>
          <h1>마진 · 손익 대시보드</h1>
          <div className="hint">
            관리자 전용 · 보령 수취 수수료와 딜러 지급수수료(직영·차등·조정 포함) 차이를 처방월별로 집계합니다.
          </div>
        </div>
        <div className="row">
          <MonthPicker value={ym} onChange={setYm} />
          <span className="badge blue">{data?.bs?.status ?? (data?.usingRecon ? '대사 반영' : '제출 기준 예상')}</span>
        </div>
      </div>

      {error && <div className="msg error">{error}</div>}
      {unadjTotal > 0 && (
        <div className="msg error" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <span>보령 정산 대사에서 미조정 차이 <b>{unadjTotal}건</b>이 있습니다. 정산서 확정 전에 확인해 주세요.</span>
          <Link to="/boryung-recon">보령 정산 대사 열기 →</Link>
        </div>
      )}

      <div className="stats" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', marginBottom: 16 }}>
        <div className="stat kpi">
          보령 {data?.usingRecon ? '인정 매출' : '제출 매출 (예상)'}
          <b>{won(totRec)}원</b>
          <div className="sub">제출 {won(totSub)}원 · 차이 {won(totRec - totSub)}원</div>
        </div>
        <div className="stat kpi">
          보령 수취 수수료
          <b className="blue">{won(totBFee)}원</b>
          <div className="sub">
            {data?.bs?.paid_on ? `${data.bs.paid_on} 입금 완료` : data?.bs?.boryung_pay_due ? `입금예정 ${data.bs.boryung_pay_due}` : '보령 대사 전 예상치'}
          </div>
        </div>
        <div className="stat kpi">
          딜러 지급 수수료
          <b>{won(totDPay)}원</b>
          <div className="sub">정산서 합계 기준</div>
        </div>
        <div className="stat kpi">
          유안메디 순차액 (보령 − 딜러)
          <b className={netMargin >= 0 ? 'good' : 'bad'}>{netMargin >= 0 ? `+${won(netMargin)}` : won(netMargin)}원</b>
          <div className="sub">매출 대비 {marginPct}%p (직영·조정·차등 반영)</div>
        </div>
      </div>

      <div className="home-grid">
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>담당업체별 수수료 · 차액 현황</h2>
            <Link to="/boryung-recon">보령 정산 대사 →</Link>
          </div>
          <div className="table-wrap" style={{ boxShadow: 'none', padding: 0 }}>
            <table>
              <thead>
                <tr>
                  <th>담당업체</th>
                  <th className="num">보령 인정</th>
                  <th className="num">보령 수수료</th>
                  <th className="num">딜러 지급</th>
                  <th className="num">순차액</th>
                  <th>정산 상태</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const m = r.boryungFee - r.dealerPay
                  return (
                    <tr key={r.id}>
                      <td>
                        <b>{r.name}</b>
                        {r.unadjDiff > 0 && <span className="badge warn">차이 {r.unadjDiff}</span>}
                      </td>
                      <td className="num">{won(r.recognized)}</td>
                      <td className="num" style={{ color: 'var(--brand)', fontWeight: 700 }}>{won(r.boryungFee)}</td>
                      <td className="num">{won(r.dealerPay)}</td>
                      <td className={`num ${m >= 0 ? 'good' : 'bad'}`} style={{ fontWeight: 700 }}>
                        {m >= 0 ? `+${won(m)}` : won(m)}
                      </td>
                      <td>
                        <span className={`badge ${r.status === '지급 완료' ? 'good' : r.status === '작성중' ? 'warn' : 'blue'}`}>{r.status}</span>
                      </td>
                    </tr>
                  )
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted">{ym} 처방월에 제출·대사된 내역이 없습니다.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h2>업체별 수수료 비교</h2>
          <div className="row muted" style={{ fontSize: 12, marginBottom: 12 }}>
            <span><b style={{ color: '#0039c8' }}>■</b> 보령 수수료</span>
            <span><b style={{ color: '#94a3b8' }}>■</b> 딜러 지급</span>
            <span><b style={{ color: '#1b8a4a' }}>■</b> 순차액</span>
          </div>
          {rows.length === 0 ? (
            <p className="muted">표시할 데이터가 없습니다.</p>
          ) : (
            <svg viewBox={`0 0 360 ${Math.max(120, rows.length * 58 + 16)}`} style={{ width: '100%', height: 'auto' }}>
              {rows.map((r, idx) => {
                const y = 12 + idx * 58
                const m = Math.max(0, r.boryungFee - r.dealerPay)
                const wB = Math.max(4, Math.round((r.boryungFee / maxFee) * 260))
                const wD = Math.max(0, Math.round((r.dealerPay / maxFee) * 260))
                const wM = m > 0 ? Math.max(4, Math.round((m / maxFee) * 260)) : 0
                return (
                  <g key={r.id} transform={`translate(0, ${y})`}>
                    <text x="0" y="13" fontSize="12" fontWeight="700" fill="#191f28">{r.name}</text>
                    <text x="355" y="13" fontSize="12" fontWeight="700" textAnchor="end" fill={r.boryungFee - r.dealerPay >= 0 ? '#1b8a4a' : '#e5383b'}>
                      {r.boryungFee - r.dealerPay >= 0 ? `+${won(r.boryungFee - r.dealerPay)}` : won(r.boryungFee - r.dealerPay)}원
                    </text>
                    <rect x="0" y="21" width={wB} height="9" rx="4.5" fill="#0039c8" />
                    <rect x="0" y="34" width={wD} height="9" rx="4.5" fill="#94a3b8" />
                    {wM > 0 && <rect x={wD + (wD ? 3 : 0)} y="34" width={wM} height="9" rx="4.5" fill="#1b8a4a" />}
                  </g>
                )
              })}
            </svg>
          )}
        </div>
      </div>
    </div>
  )
}

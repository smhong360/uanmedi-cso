import { useMemo, useState } from 'react'
import { supabase, defaultRxMonth, toMonthDate, won } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useLoad, q, loadPartners } from '../lib/data'
import MonthPicker from '../components/MonthPicker'

interface Row {
  id: string
  client_id: string
  client_name: string
  partner_id: string | null
  maker: string
  insurance_code: string | null
  product_name: string
  total_qty: number
  unit_price: number
  stat_amount: number
  include: boolean
  dealer_rate: number | null
  boryung_target: boolean
}

/**
 * 통계 보기: 우리가 올렸든 딜러가 올렸든 입력된 통계를 본다. 보령 요율은 없고 딜러 요율만.
 * 전체(한 표 / 거래처별 묶음) 또는 거래처 하나만 골라 볼 수 있다.
 */
export default function MyStats() {
  const { isDealer, myPartners } = useAuth()
  const [ym, setYm] = useState(defaultRxMonth())
  const [clientId, setClientId] = useState('')
  const [partnerId, setPartnerId] = useState('')
  const [mode, setMode] = useState<'grouped' | 'flat'>('grouped')
  const [showNonTarget, setShowNonTarget] = useState(false)
  const month = toMonthDate(ym)
  const { data, error } = useLoad(
    () =>
      q<Row[]>(
        supabase.from('stat_rows_dealer').select('*').eq('rx_month', month).order('client_name').order('product_name'),
      ),
    [month],
  )
  const partners = useLoad(() => (isDealer ? Promise.resolve(myPartners) : loadPartners(true)), [isDealer])
  const showPartner = !isDealer || myPartners.length > 1
  const pname = useMemo(() => new Map((partners.data ?? []).map((p) => [p.id, p.name])), [partners.data])

  const nonTargetCount = (data ?? []).filter((r) => !r.boryung_target).length
  const byPartner = (data ?? []).filter(
    (r) => (!partnerId || r.partner_id === partnerId) && (showNonTarget || r.boryung_target),
  )
  const clients = useMemo(() => {
    const m = new Map<string, string>()
    for (const r of byPartner) m.set(r.client_id, r.client_name)
    return [...m.entries()]
  }, [byPartner])
  const rows = byPartner.filter((r) => !clientId || r.client_id === clientId)

  const groups = useMemo(() => {
    const m = new Map<string, Row[]>()
    for (const r of rows) {
      if (!m.has(r.client_name)) m.set(r.client_name, [])
      m.get(r.client_name)!.push(r)
    }
    return [...m.entries()]
  }, [rows])

  const total = (rs: Row[]) => rs.filter((r) => r.include).reduce((s, r) => s + r.stat_amount, 0)
  const target = (rs: Row[]) => rs.filter((r) => r.include && r.boryung_target).reduce((s, r) => s + r.stat_amount, 0)

  const head = (withClient: boolean) => (
    <thead>
      <tr>
        {withClient && <th>거래처</th>}
        {withClient && showPartner && <th>담당업체</th>}
        <th>제약사</th>
        <th>보험코드</th>
        <th>제품명</th>
        <th className="num">총투여량</th>
        <th className="num">단가</th>
        <th className="num">금액</th>
        <th>보령 제출대상</th>
        <th className="num">딜러 요율(%)</th>
      </tr>
    </thead>
  )
  const line = (r: Row, withClient: boolean) => (
    <tr key={r.id} style={r.include ? undefined : { opacity: 0.45 }}>
      {withClient && <td>{r.client_name}</td>}
      {withClient && showPartner && <td>{r.partner_id ? pname.get(r.partner_id) : ''}</td>}
      <td>{r.maker}</td>
      <td>{r.insurance_code}</td>
      <td>{r.product_name}</td>
      <td className="num">{won(r.total_qty)}</td>
      <td className="num">{won(r.unit_price)}</td>
      <td className="num">{won(r.stat_amount)}</td>
      <td>{r.boryung_target ? 'Y' : 'N'}</td>
      <td className="num">{r.dealer_rate ?? ''}</td>
    </tr>
  )

  return (
    <div>
      <h1>{isDealer ? '내 통계' : '통계 보기'}</h1>
      <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
        <MonthPicker value={ym} onChange={setYm} />
        {showPartner && (
          <select
            value={partnerId}
            onChange={(e) => {
              setPartnerId(e.target.value)
              setClientId('')
            }}
          >
            <option value="">전체 담당업체</option>
            {(partners.data ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
          <option value="">전체 거래처 ({clients.length}곳)</option>
          {clients.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        {!clientId && (
          <>
            <button className={mode === 'grouped' ? '' : 'secondary'} onClick={() => setMode('grouped')}>
              거래처별로 묶어 보기
            </button>
            <button className={mode === 'flat' ? '' : 'secondary'} onClick={() => setMode('flat')}>
              한 표로 보기
            </button>
          </>
        )}
        {nonTargetCount > 0 && (
          <label className="row muted">
            <input type="checkbox" checked={showNonTarget} onChange={(e) => setShowNonTarget(e.target.checked)} />
            제출대상 아닌 품목 {nonTargetCount}줄도 보기
          </label>
        )}
      </div>
      {error && <div className="msg error">{error}</div>}
      <div className="stats" style={{ marginBottom: 16 }}>
        <div className="stat">
          거래처<b>{groups.length}곳</b>
        </div>
        <div className="stat">
          통계금액<b>{won(total(rows))}</b>
        </div>
        <div className="stat">
          보령 제출대상<b>{won(target(rows))}</b>
        </div>
      </div>
      {rows.length === 0 && <div className="msg">{ym} 처방월에 입력된 통계가 아직 없습니다.</div>}

      {rows.length > 0 && !clientId && mode === 'flat' && (
        <div className="card table-wrap">
          <table>
            {head(true)}
            <tbody>{rows.map((r) => line(r, true))}</tbody>
          </table>
        </div>
      )}

      {rows.length > 0 && !clientId && mode === 'grouped' && (
        <div className="card table-wrap">
          <b>거래처별 합계</b>
          <table style={{ marginTop: 8 }}>
            <thead>
              <tr>
                <th>거래처</th>
                {showPartner && <th>담당업체</th>}
                <th className="num">품목 수</th>
                <th className="num">통계금액</th>
                <th className="num">보령 제출대상</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {groups.map(([name, rs]) => (
                <tr key={name}>
                  <td>{name}</td>
                  {showPartner && <td>{rs[0].partner_id ? pname.get(rs[0].partner_id) : ''}</td>}
                  <td className="num">{rs.length}</td>
                  <td className="num">{won(total(rs))}</td>
                  <td className="num">{won(target(rs))}</td>
                  <td>
                    <button className="link" onClick={() => setClientId(rs[0].client_id)}>
                      자세히
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(clientId || mode === 'grouped') &&
        groups.map(([name, rs]) => (
          <div key={name} className="card table-wrap">
            <b>{name}</b> <span className="muted">통계 {won(total(rs))}{isDealer ? '' : ` · 보령 제출대상 ${won(target(rs))}`}</span>
            <table style={{ marginTop: 8 }}>
              {head(false)}
              <tbody>{rs.map((r) => line(r, false))}</tbody>
            </table>
          </div>
        ))}
    </div>
  )
}

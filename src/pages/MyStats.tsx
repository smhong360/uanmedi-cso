import { useMemo, useState } from 'react'
import { supabase, defaultRxMonth, toMonthDate, won } from '../lib/supabase'
import { useLoad, q } from '../lib/data'
import MonthPicker from '../components/MonthPicker'

interface Row {
  id: string
  client_id: string
  client_name: string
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

/** 딜러용: 우리가 올렸든 딜러가 올렸든 자기 거래처의 입력된 통계를 본다. 보령 요율은 없다. */
export default function MyStats() {
  const [ym, setYm] = useState(defaultRxMonth())
  const month = toMonthDate(ym)
  const { data } = useLoad(
    () => q<Row[]>(supabase.from('stat_rows_dealer').select('*').eq('rx_month', month).order('client_name')),
    [month],
  )

  const groups = useMemo(() => {
    const m = new Map<string, Row[]>()
    for (const r of data ?? []) {
      if (!m.has(r.client_name)) m.set(r.client_name, [])
      m.get(r.client_name)!.push(r)
    }
    return [...m.entries()]
  }, [data])

  const total = (rows: Row[]) => rows.filter((r) => r.include).reduce((s, r) => s + r.stat_amount, 0)
  const target = (rows: Row[]) => rows.filter((r) => r.include && r.boryung_target).reduce((s, r) => s + r.stat_amount, 0)
  const all = data ?? []

  return (
    <div>
      <h1>내 통계</h1>
      <div className="row" style={{ marginBottom: 12 }}>
        <MonthPicker value={ym} onChange={setYm} />
      </div>
      <div className="stats" style={{ marginBottom: 16 }}>
        <div className="stat">
          거래처<b>{groups.length}곳</b>
        </div>
        <div className="stat">
          통계금액<b>{won(total(all))}</b>
        </div>
        <div className="stat">
          보령 제출대상<b>{won(target(all))}</b>
        </div>
      </div>
      {groups.length === 0 && <div className="msg">{ym} 처방월에 입력된 통계가 아직 없습니다.</div>}
      {groups.map(([name, rows]) => (
        <div key={name} className="card">
          <b>{name}</b> <span className="muted">통계 {won(total(rows))} · 보령 제출대상 {won(target(rows))}</span>
          <table style={{ marginTop: 8 }}>
            <thead>
              <tr>
                <th>제약사</th>
                <th>제품명</th>
                <th className="num">총투여량</th>
                <th className="num">단가</th>
                <th className="num">금액</th>
                <th>보령 제출대상</th>
                <th className="num">딜러 요율(%)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.maker}</td>
                  <td>{r.product_name}</td>
                  <td className="num">{won(r.total_qty)}</td>
                  <td className="num">{won(r.unit_price)}</td>
                  <td className="num">{won(r.stat_amount)}</td>
                  <td>{r.boryung_target ? 'Y' : 'N'}</td>
                  <td className="num">{r.dealer_rate ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  )
}

import { useMemo, useState } from 'react'
import { supabase, defaultRxMonth, toMonthDate, won } from '../lib/supabase'
import { useLoad, q } from '../lib/data'
import MonthPicker from '../components/MonthPicker'

interface Row {
  rx_month: string
  seq: number
  submitted_on: string
  client_id: string
  client_name: string
  insurance_code: string | null
  product_name: string | null
  qty: number
  unit_price: number
  amount: number
}

/** 보령 제출현황: 보령에 실제로 올린 내 거래처 줄 (요율 없음) */
export default function MySubmitted() {
  const [ym, setYm] = useState(defaultRxMonth())
  const [clientId, setClientId] = useState('')
  const month = toMonthDate(ym)
  const { data, error } = useLoad(
    () =>
      q<Row[]>(
        supabase.from('boryung_submitted_dealer').select('*').eq('rx_month', month).order('client_name').order('seq'),
      ),
    [month],
  )
  const all = data ?? []
  const clients = useMemo(() => [...new Map(all.map((r) => [r.client_id, r.client_name])).entries()], [all])
  const rows = all.filter((r) => !clientId || r.client_id === clientId)
  const sum = rows.reduce((s, r) => s + Number(r.amount), 0)
  const dates = [...new Set(rows.map((r) => `${r.seq}차 ${r.submitted_on}`))]

  return (
    <div>
      <h1>보령 제출현황</h1>
      <p className="muted">보령 프로그램에 실제로 올린 내역입니다. 통계를 넣었어도 아직 올리기 전이면 여기에 없습니다.</p>
      <div className="row" style={{ marginBottom: 12 }}>
        <MonthPicker value={ym} onChange={setYm} />
        <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
          <option value="">전체 거래처 ({clients.length}곳)</option>
          {clients.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>
      {error && <div className="msg error">{error}</div>}
      <div className="stats" style={{ marginBottom: 16 }}>
        <div className="stat">
          제출 금액<b>{won(sum)}</b>
        </div>
        <div className="stat">
          제출 줄<b>{rows.length}줄</b>
        </div>
        <div className="stat">
          제출일<b style={{ fontSize: 16 }}>{dates.join(', ') || '-'}</b>
        </div>
      </div>
      {rows.length === 0 && <div className="msg">{ym} 처방월에 보령에 제출된 내역이 아직 없습니다.</div>}
      {rows.length > 0 && (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>거래처</th>
                <th>차수·제출일</th>
                <th>보험코드</th>
                <th>제품명</th>
                <th className="num">수량</th>
                <th className="num">단가</th>
                <th className="num">금액</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td>{r.client_name}</td>
                  <td>
                    {r.seq}차 {r.submitted_on}
                  </td>
                  <td>{r.insurance_code}</td>
                  <td>{r.product_name}</td>
                  <td className="num">{won(r.qty)}</td>
                  <td className="num">{won(r.unit_price)}</td>
                  <td className="num">{won(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { supabase, won, errText } from '../lib/supabase'

interface ReportResponse {
  status: 'ok' | 'pin_required' | 'invalid_pin' | 'expired' | 'invalid' | 'empty'
  kind?: 'settlement' | 'filtering' | 'rate_sheet'
  partner_name?: string
  expires_at?: string
  view_count?: number
  message?: string
  company?: { name: string; biz_no: string; invoice_item: string | null; invoice_email: string | null }
  data?: any
}

const KIND_LABEL: Record<string, string> = {
  settlement: '확정 정산서',
  filtering: '거래처 필터링 현황',
  rate_sheet: '딜러용 제품·요율표',
}

/** 영역 D: 비로그인 임시 공유 리포트 (/share/:token) — 화이트리스트 RPC(get_shared_report) 경유 */
export default function PublicShare() {
  const { token } = useParams()
  const [res, setRes] = useState<ReportResponse | null>(null)
  const [pin, setPin] = useState('')
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)

  async function fetchReport(inputPin?: string) {
    setLoading(true)
    setErr('')
    const r = await supabase.rpc('get_shared_report', { p_token: token ?? '', p_pin: inputPin ?? null })
    setLoading(false)
    if (r.error) return setErr(errText(r.error))
    const body = r.data as ReportResponse
    if (body.status === 'invalid_pin') {
      setErr('PIN 번호가 맞지 않습니다. 다시 확인해 주세요.')
      return
    }
    setRes(body)
  }

  useEffect(() => {
    void fetchReport()
  }, [token])

  if (loading && !res) return <div className="center-box">불러오는 중…</div>
  if (err && !res) return <div className="center-box"><div className="msg error">{err}</div></div>

  if (!res || res.status === 'expired' || res.status === 'invalid') {
    return (
      <div className="center-box" style={{ textAlign: 'center' }}>
        <h2>만료되었거나 유효하지 않은 링크입니다</h2>
        <p className="muted">링크가 폐기되었거나 유효기간이 지났습니다. 유안메디 담당자에게 새 링크를 요청해 주세요.</p>
      </div>
    )
  }

  if (res.status === 'pin_required') {
    return (
      <form
        className="center-box"
        onSubmit={(e) => {
          e.preventDefault()
          void fetchReport(pin)
        }}
      >
        <span className="badge blue">유안메디 보안 공유 링크</span>
        <h2 style={{ marginTop: 12 }}>{res.partner_name} · {KIND_LABEL[res.kind ?? ''] ?? '공유 자료'}</h2>
        <p className="muted">로그인 없이 확인할 수 있습니다. 본인 확인 PIN(사업자번호 뒤 4자리)을 입력해 주세요.</p>
        <input
          type="password"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          placeholder="PIN 입력"
          style={{ width: '100%', textAlign: 'center', fontSize: 18, letterSpacing: 6, marginBottom: 10 }}
        />
        {err && <div className="msg error">{err}</div>}
        <button style={{ width: '100%' }} disabled={loading}>확인 후 열기</button>
        {res.expires_at && <div className="muted" style={{ marginTop: 12, textAlign: 'center' }}>유효기간: ~{res.expires_at.slice(0, 10)}</div>}
      </form>
    )
  }

  if (res.status === 'empty') {
    return (
      <div className="center-box" style={{ textAlign: 'center' }}>
        <h2>공유할 내역이 없습니다</h2>
        <p className="muted">{res.message ?? '아직 확정된 자료가 없습니다.'}</p>
      </div>
    )
  }

  const co = res.company

  return (
    <div style={{ maxWidth: 900, margin: '24px auto', padding: '0 16px' }}>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
          <div>
            <span className="badge good">✓ 유안메디 보안 공유 리포트</span>{' '}
            {res.expires_at && <span className="muted">유효 ~{res.expires_at.slice(0, 10)}</span>}
            <h1 style={{ margin: '8px 0 0' }}>{res.partner_name} · {KIND_LABEL[res.kind ?? '']}</h1>
          </div>
          <button className="secondary no-print" onClick={() => window.print()}>인쇄 / PDF</button>
        </div>

        {res.kind === 'settlement' && res.data?.settlement && (
          <>
            <div className="stats" style={{ marginBottom: 14 }}>
              <div className="stat">처방월<b>{String(res.data.settlement.rx_month).slice(0, 7)}</b></div>
              <div className="stat">정산 통계<b>{won(res.data.settlement.stat_total)}원</b></div>
              <div className="stat">지급수수료(=계산서 금액)<b className="blue">{won(res.data.settlement.pay_total)}원</b></div>
              <div className="stat">지급예정일<b>{res.data.settlement.pay_due || '-'}</b></div>
            </div>
            {co && (
              <div className="msg">
                <b>계산서 발행 정보:</b> 사업자번호 {co.biz_no} / {co.name} / {co.invoice_item ?? ''} / {co.invoice_email ?? ''}
              </div>
            )}
            <div className="table-wrap" style={{ boxShadow: 'none', padding: 0 }}>
              <table>
                <thead>
                  <tr>
                    <th>거래처</th>
                    <th>제품명</th>
                    <th className="num">수량</th>
                    <th className="num">수수료율(%)</th>
                    <th className="num">통계금액</th>
                    <th className="num">지급금액</th>
                  </tr>
                </thead>
                <tbody>
                  {(res.data.lines ?? []).map((l: any, idx: number) => (
                    <tr key={idx}>
                      <td>{l.client_name}</td>
                      <td>{l.product_name}</td>
                      <td className="num">{won(l.qty)}</td>
                      <td className="num">{l.rate ?? ''}</td>
                      <td className="num">{won(l.stat_amount)}</td>
                      <td className="num"><b>{won(l.pay_amount)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {res.kind === 'filtering' && (
          <div className="table-wrap" style={{ boxShadow: 'none', padding: 0 }}>
            <table>
              <thead>
                <tr>
                  <th>거래처명</th>
                  <th>사업자번호</th>
                  <th>최신 결과</th>
                  <th>불가품목</th>
                  <th>보령 비고</th>
                  <th>회신일</th>
                </tr>
              </thead>
              <tbody>
                {(res.data?.rows ?? []).map((r: any, idx: number) => (
                  <tr key={idx}>
                    <td><b>{r.client_name}</b></td>
                    <td>{r.biz_no}</td>
                    <td><span className={`badge ${r.result === '거래가능' ? 'good' : r.result === '불가' ? 'bad' : 'warn'}`}>{r.result}</span></td>
                    <td>{r.blocked_items || '-'}</td>
                    <td className="muted">{r.boryung_note || '-'}</td>
                    <td>{r.replied_on || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {res.kind === 'rate_sheet' && (
          <div className="table-wrap" style={{ boxShadow: 'none', padding: 0 }}>
            {res.data?.version && <p className="muted">적용 요율표 판: {res.data.version}</p>}
            <table>
              <thead>
                <tr>
                  <th>제품명</th>
                  <th>성분/함량</th>
                  <th>보험코드</th>
                  <th className="num">기준가</th>
                  <th>재고/입고</th>
                  <th className="num">딜러 요율(%)</th>
                </tr>
              </thead>
              <tbody>
                {(res.data?.products ?? []).map((p: any, idx: number) => (
                  <tr key={idx}>
                    <td><b>{p.name}</b></td>
                    <td className="muted">{p.ingredient}</td>
                    <td>{p.insurance_code}</td>
                    <td className="num">{won(p.base_price)}</td>
                    <td className={/품절|중단/.test(p.stock ?? '') ? 'bad' : ''}>{p.stock}</td>
                    <td className="num" style={{ color: 'var(--brand)', fontWeight: 700 }}>{p.dealer_rate ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

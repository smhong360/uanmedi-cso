import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, defaultRxMonth, toMonthDate, won, errText } from '../lib/supabase'
import { useLoad, q, loadPartners } from '../lib/data'
import MonthPicker from '../components/MonthPicker'

interface BoryungSettlement {
  id: string
  rx_month: string
  status: string
  boryung_pay_due: string | null
  invoice_issued_on: string | null
  paid_on: string | null
  paid_amount: number | null
  note: string | null
}

interface ReconLine {
  id: string
  boryung_settlement_id: string
  partner_id: string | null
  client_id: string | null
  biz_no: string | null
  client_name: string | null
  insurance_code: string | null
  product_name: string | null
  submitted_amount: number
  recognized_amount: number
  boryung_rate: number | null
  boryung_fee: number
  diff_type: string
  reason: string | null
  adjusted: boolean
}

const FLOW = ['대기', '보령명세 대사중', '대사 완료', '보령 계산서 발행', '보령 입금 완료'] as const
const DIFFS = ['일치', '보령반려', '수량차이', '단가차이', '요율차이', '미제출인정'] as const

/** 영역 A: 보령 정산 대사 · 수금 관리 */
export default function BoryungRecon() {
  const { isStaff } = useAuth()
  const [ym, setYm] = useState(defaultRxMonth())
  const [filter, setFilter] = useState<'all' | 'issue'>('all')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const month = toMonthDate(ym)

  const { data, reload } = useLoad(async () => {
    const [bs, lines, partners] = await Promise.all([
      q<BoryungSettlement | null>(supabase.from('boryung_settlements').select('*').eq('rx_month', month).maybeSingle()),
      q<ReconLine[]>(
        supabase
          .from('boryung_settlement_lines')
          .select('*')
          .eq('rx_month', month)
          .is('archived_at', null)
          .order('client_name')
          .order('product_name'),
      ),
      loadPartners(true),
    ])
    return { bs, lines, pName: new Map(partners.map((p) => [p.id, p.name])) }
  }, [month])

  async function initRecon() {
    setErr('')
    setMsg('')
    setBusy(true)
    const r = await supabase.rpc('init_boryung_recon', { p_month: month })
    setBusy(false)
    if (r.error) return setErr(errText(r.error))
    setMsg('이 처방월에 보령 제출된 내역으로 대사 표를 불러왔습니다.')
    void reload()
  }

  async function updateMeta(patch: Partial<BoryungSettlement>) {
    if (!data?.bs) return
    setErr('')
    const r = await supabase.from('boryung_settlements').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', data.bs.id)
    if (r.error) return setErr(errText(r.error))
    setMsg('보령 정산 수금 상태를 저장했습니다.')
    void reload()
  }

  async function updateLine(id: string, patch: Partial<ReconLine>) {
    setErr('')
    const r = await supabase.from('boryung_settlement_lines').update(patch).eq('id', id)
    if (r.error) return setErr(errText(r.error))
    void reload()
  }

  /** 반려·차감 차액을 해당 담당업체의 작성중 정산서 조정 줄에 바로 반영 */
  async function pushAdjustment(l: ReconLine) {
    if (!l.partner_id) return setErr('담당업체가 없는 거래처입니다.')
    setErr('')
    const s = await supabase
      .from('settlements')
      .select('id, status')
      .eq('rx_month', month)
      .eq('partner_id', l.partner_id)
      .is('archived_at', null)
      .maybeSingle()
    if (s.error) return setErr(errText(s.error))
    if (!s.data) return setErr('해당 업체의 정산서가 아직 없습니다. 먼저 정산서를 만들어 주세요.')
    if (s.data.status !== '작성중') return setErr(`이미 '${s.data.status}' 상태인 정산서입니다. 확정 취소 후 반영하거나 다음 달 정산에 조정해 주세요.`)

    const diffAmt = Math.round(((Number(l.recognized_amount) - Number(l.submitted_amount)) * Number(l.boryung_rate ?? 0)) / 100)
    const ins = await supabase.from('settlement_lines').insert({
      settlement_id: s.data.id,
      client_id: l.client_id,
      client_name: l.client_name,
      maker: '보령대사조정',
      insurance_code: l.insurance_code,
      product_name: `${l.product_name ?? ''} (${l.diff_type})`,
      stat_amount: 0,
      pay_amount: diffAmt,
      note: l.reason || `보령 대사 차이 (${won(l.submitted_amount)} → ${won(l.recognized_amount)})`,
      sort: 9999,
    })
    if (ins.error) return setErr(errText(ins.error))
    await updateLine(l.id, { adjusted: true })
    setMsg(`${data?.pName.get(l.partner_id) ?? ''} 정산서에 조정 줄(${won(diffAmt)}원)을 반영했습니다.`)
  }

  /** 보령 정산서 엑셀 업로드 → 사업자번호/거래처명 + 보험코드 기준 인정금액 자동 매칭 */
  async function importExcel(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    if (!f || !data?.lines.length) return
    setErr('')
    setBusy(true)
    try {
      const ExcelJS = (await import('exceljs')).default
      const wb = new ExcelJS.Workbook()
      await wb.xlsx.load(await f.arrayBuffer())
      const ws = wb.worksheets[0]
      if (!ws) throw new Error('시트를 찾을 수 없습니다.')

      const headers: string[] = []
      ws.getRow(1).eachCell((cell, col) => {
        headers[col] = String(cell.value ?? '').replace(/\s/g, '')
      })
      const colOf = (kws: string[]) => headers.findIndex((h) => h && kws.some((k) => h.includes(k)))
      const cBiz = colOf(['사업자'])
      const cName = colOf(['거래처'])
      const cCode = colOf(['보험코드', '자사코드', '품목코드'])
      const cAmt = colOf(['인정금액', '정산금액', '처방금액', '금액'])
      if (cCode < 0 || cAmt < 0) throw new Error('엑셀 첫 줄에서 보험코드·금액 열을 찾지 못했습니다.')

      const recMap = new Map<string, number>()
      ws.eachRow((row, rIdx) => {
        if (rIdx === 1) return
        const code = String(row.getCell(cCode).value ?? '').replace(/\D/g, '')
        const biz = cBiz > 0 ? String(row.getCell(cBiz).value ?? '').replace(/\D/g, '') : ''
        const cname = cName > 0 ? String(row.getCell(cName).value ?? '').trim() : ''
        const amt = Number(String(row.getCell(cAmt).value ?? '0').replace(/[^0-9.-]/g, '')) || 0
        if (!code) return
        const k = `${biz || cname}|${code}`
        recMap.set(k, (recMap.get(k) ?? 0) + amt)
      })

      let matched = 0
      let diffs = 0
      for (const l of data.lines) {
        const code = (l.insurance_code ?? '').replace(/\D/g, '')
        const biz = (l.biz_no ?? '').replace(/\D/g, '')
        const k1 = `${biz}|${code}`
        const k2 = `${(l.client_name ?? '').trim()}|${code}`
        const rec = recMap.has(k1) ? recMap.get(k1)! : recMap.has(k2) ? recMap.get(k2)! : 0
        const sub = Number(l.submitted_amount)
        const diff_type = rec === sub ? '일치' : rec === 0 ? '보령반려' : '수량차이'
        if (diff_type !== '일치') diffs += 1
        matched += 1
        await supabase.from('boryung_settlement_lines').update({ recognized_amount: rec, diff_type }).eq('id', l.id)
      }
      setMsg(`보령 정산 엑셀 대사 완료: ${matched}줄 비교, 차이·반려 ${diffs}줄을 표시했습니다.`)
      void reload()
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
      e.target.value = ''
    }
  }

  const allLines = data?.lines ?? []
  const lines = allLines.filter((l) => filter === 'all' || l.diff_type !== '일치')
  const issueCnt = allLines.filter((l) => l.diff_type !== '일치').length
  const totSub = allLines.reduce((s, l) => s + Number(l.submitted_amount), 0)
  const totRec = allLines.reduce((s, l) => s + Number(l.recognized_amount), 0)
  const totFee = allLines.reduce((s, l) => s + Number(l.boryung_fee), 0)

  return (
    <div>
      <div className="page-top">
        <div>
          <h1>보령 정산 대사 · 수금 관리</h1>
          <div className="hint">보령 제출 내역과 보령 정산서를 비교해 반려·차감을 찾고, 딜러 정산서 조정 줄에 반영합니다.</div>
        </div>
        <MonthPicker value={ym} onChange={setYm} />
      </div>

      {msg && <div className="msg">{msg}</div>}
      {err && <div className="msg error">{err}</div>}

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div className="row">
            <b>보령 수금 상태:</b>
            {FLOW.map((st) => (
              <span key={st} className={`badge ${data?.bs?.status === st ? 'blue' : ''}`}>{st}</span>
            ))}
          </div>
          {isStaff && (
            <div className="row">
              <button disabled={busy} onClick={initRecon}>
                {allLines.length ? '제출 내역 새로고침' : '제출 내역으로 대사 표 만들기'}
              </button>
              {allLines.length > 0 && (
                <label className="secondary" style={{ padding: '8px 14px', borderRadius: 10, border: '1px solid #d6e0fb', cursor: 'pointer', fontWeight: 600, color: 'var(--brand)', background: '#fff' }}>
                  보령 정산 엑셀 대사
                  <input type="file" accept=".xlsx" style={{ display: 'none' }} onChange={importExcel} />
                </label>
              )}
            </div>
          )}
        </div>

        {data?.bs && isStaff && (
          <div className="row" style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line2)' }}>
            <label className="row">
              상태
              <select value={data.bs.status} onChange={(e) => updateMeta({ status: e.target.value })}>
                {FLOW.map((st) => <option key={st}>{st}</option>)}
              </select>
            </label>
            <label className="row">
              보령 입금예정일
              <input type="date" value={data.bs.boryung_pay_due ?? ''} onChange={(e) => updateMeta({ boryung_pay_due: e.target.value || null })} />
            </label>
            <label className="row">
              보령 실제 입금일
              <input type="date" value={data.bs.paid_on ?? ''} onChange={(e) => updateMeta({ paid_on: e.target.value || null, status: e.target.value ? '보령 입금 완료' : data.bs!.status })} />
            </label>
          </div>
        )}
      </div>

      <div className="stats" style={{ marginBottom: 14 }}>
        <div className="stat">우리 제출 합계<b>{won(totSub)}원</b></div>
        <div className="stat">보령 인정 합계<b className={totRec < totSub ? 'bad' : 'blue'}>{won(totRec)}원</b></div>
        <div className="stat">보령 수수료 합계<b className="good">{won(totFee)}원</b></div>
        <div className="stat">차이 · 반려<b className={issueCnt ? 'bad' : ''}>{issueCnt}건</b></div>
      </div>

      <div className="row" style={{ marginBottom: 10 }}>
        <button className={filter === 'all' ? '' : 'secondary'} onClick={() => setFilter('all')}>전체 ({allLines.length})</button>
        <button className={filter === 'issue' ? '' : 'secondary'} onClick={() => setFilter('issue')}>차이 · 반려만 ({issueCnt})</button>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>담당업체</th>
              <th>거래처</th>
              <th>제품명</th>
              <th className="num">제출금액</th>
              <th className="num">보령 인정금액</th>
              <th className="num">보령 수수료</th>
              <th>대사 결과</th>
              <th>사유</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td>{l.partner_id ? data?.pName.get(l.partner_id) : '미배정'}</td>
                <td><b>{l.client_name}</b></td>
                <td>
                  {l.product_name}
                  <div className="sub">{l.insurance_code} · {l.boryung_rate ?? 0}%</div>
                </td>
                <td className="num">{won(l.submitted_amount)}</td>
                <td className="num">
                  {isStaff ? (
                    <input
                      type="number"
                      defaultValue={l.recognized_amount}
                      style={{ width: 105, textAlign: 'right' }}
                      onBlur={(e) => {
                        const v = Number(e.target.value) || 0
                        if (v !== Number(l.recognized_amount)) {
                          const dt = v === Number(l.submitted_amount) ? '일치' : v === 0 ? '보령반려' : '수량차이'
                          void updateLine(l.id, { recognized_amount: v, diff_type: dt })
                        }
                      }}
                    />
                  ) : (
                    won(l.recognized_amount)
                  )}
                </td>
                <td className="num" style={{ color: 'var(--brand)', fontWeight: 700 }}>{won(l.boryung_fee)}</td>
                <td>
                  {isStaff ? (
                    <select value={l.diff_type} onChange={(e) => updateLine(l.id, { diff_type: e.target.value })}>
                      {DIFFS.map((d) => <option key={d}>{d}</option>)}
                    </select>
                  ) : (
                    <span className={`badge ${l.diff_type === '일치' ? 'good' : l.diff_type === '보령반려' ? 'bad' : 'warn'}`}>{l.diff_type}</span>
                  )}
                </td>
                <td>
                  {isStaff ? (
                    <input
                      defaultValue={l.reason ?? ''}
                      placeholder="차이 사유"
                      onBlur={(e) => e.target.value !== (l.reason ?? '') && updateLine(l.id, { reason: e.target.value || null })}
                    />
                  ) : (
                    l.reason
                  )}
                </td>
                <td>
                  {l.diff_type !== '일치' &&
                    (l.adjusted ? (
                      <span className="badge good">반영 완료</span>
                    ) : isStaff ? (
                      <button className="small" onClick={() => pushAdjustment(l)}>정산 조정 반영</button>
                    ) : null)}
                </td>
              </tr>
            ))}
            {lines.length === 0 && (
              <tr>
                <td colSpan={9} className="muted">
                  {allLines.length === 0 ? "위 '제출 내역으로 대사 표 만들기' 버튼을 눌러 시작하세요." : '차이·반려 내역이 없습니다.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

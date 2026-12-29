import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { supabase, defaultRxMonth, toMonthDate, fromMonthDate, won, errText } from '../lib/supabase'
import { useLoad, q, loadPartners } from '../lib/data'
import MonthPicker from '../components/MonthPicker'
import { buildSettlementWorkbook, settlementFileName, shortCorp, type SettlementForExcel } from '../lib/settlementExcel'
import { downloadBlob } from '../lib/boryungExcel'

export const FLOW = ['작성중', '확정', '딜러 확인', '계산서 발행', '수취 확인', '지급 완료'] as const

interface Settlement {
  id: string
  rx_month: string
  partner_id: string
  status: (typeof FLOW)[number]
  pay_due: string | null
  stat_total: number
  pay_total: number
  note: string | null
  confirmed_at: string | null
  dealer_checked_at: string | null
  dealer_comment: string | null
  invoice_issued_on: string | null
  invoice_approval_no: string | null
  invoice_amount: number | null
  received_at: string | null
  paid_on: string | null
}

interface Line {
  id: string
  stat_row_id: string | null
  client_name: string | null
  maker: string | null
  insurance_code: string | null
  product_name: string | null
  unit_price: number | null
  qty: number | null
  stat_amount: number
  rate: number | null
  rate_source: string | null
  pay_amount: number
  note: string | null
  sort: number
}

interface Company {
  name: string
  biz_no: string
  invoice_item: string | null
  invoice_email: string | null
}

const invoiceLineOf = (c: Company | null) =>
  c ? `* 계산서정보 : 사업자번호 ${c.biz_no} / ${shortCorp(c.name)} / ${c.invoice_item ?? ''} / ${c.invoice_email ?? ''}` : ''

const toExcelLines = (lines: Line[]) =>
  lines.map((l) => ({
    clientName: l.client_name ?? '',
    maker: l.maker ?? '',
    productName: l.product_name ?? '',
    unitPrice: l.unit_price == null ? null : Number(l.unit_price),
    rate: l.rate == null ? null : Number(l.rate),
    qty: l.qty == null ? null : Number(l.qty),
    statAmount: Number(l.stat_amount),
    payAmount: Number(l.pay_amount),
    note: l.note,
  }))

const statusClass = (s: string) =>
  s === '지급 완료' ? 'badge good' : s === '작성중' ? 'badge' : s === '확정' ? 'badge warn' : 'badge'

/** 정산서 목록: 내부는 처방월별 업체 목록, 딜러는 자기 정산서 전체 */
export default function Settlements() {
  const { isDealer } = useAuth()
  return isDealer ? <DealerList /> : <InternalList />
}

function InternalList() {
  const { isStaff, isAdmin } = useAuth()
  const nav = useNavigate()
  const [ym, setYm] = useState(defaultRxMonth())
  const month = toMonthDate(ym)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')

  const data = useLoad(async () => {
    const [partners, sets, submitted] = await Promise.all([
      loadPartners(),
      q<Settlement[]>(supabase.from('settlements').select('*').eq('rx_month', month).is('archived_at', null)),
      q<{ partner_id: string; amount: number }[]>(
        supabase.from('boryung_submitted_dealer').select('partner_id, amount').eq('rx_month', month),
      ),
    ])
    const sub = new Map<string, number>()
    for (const r of submitted) sub.set(r.partner_id, (sub.get(r.partner_id) ?? 0) + Number(r.amount))
    return { partners, sets: new Map(sets.map((s) => [s.partner_id, s])), sub }
  }, [month])

  async function build(partnerId: string) {
    setMsg('')
    setBusy(partnerId)
    const r = await supabase.rpc('build_settlement', { p_month: month, p_partner: partnerId })
    setBusy('')
    if (r.error) return setMsg(errText(r.error))
    nav(`/settlements/${r.data as string}`)
  }

  const rows = (data.data?.partners ?? []).filter((p) => data.data?.sets.get(p.id) || data.data?.sub.get(p.id))

  /** 관리자: 이 처방월 정산서 전체를 한 파일로 (첫 시트 = 전체, 다음 시트 = 업체별) */
  async function excelAll() {
    if (!data.data) return
    setMsg('')
    setBusy('all')
    try {
      const sets = rows.map((p) => ({ p, s: data.data!.sets.get(p.id) })).filter((x) => x.s) as {
        p: (typeof rows)[number]
        s: Settlement
      }[]
      if (!sets.length) throw new Error('이 처방월에 만들어진 정산서가 없습니다.')
      const [lines, company] = await Promise.all([
        q<(Line & { settlement_id: string })[]>(
          supabase
            .from('settlement_lines')
            .select('*')
            .in('settlement_id', sets.map((x) => x.s.id))
            .order('sort')
            .order('created_at'),
        ),
        q<Company | null>(supabase.from('company').select('name, biz_no, invoice_item, invoice_email').maybeSingle()),
      ])
      const invoiceLine = invoiceLineOf(company)
      const payDue = sets.map((x) => x.s.pay_due).find(Boolean) ?? null
      const all = sets.flatMap((x) => lines.filter((l) => l.settlement_id === x.s.id))
      const co = shortCorp(company?.name ?? '유안메디')
      const sheets: SettlementForExcel[] = [
        {
          month: ym,
          partnerName: co,
          contactName: null,
          payDue,
          statTotal: sets.reduce((a, x) => a + Number(x.s.stat_total), 0),
          payTotal: sets.reduce((a, x) => a + Number(x.s.pay_total), 0),
          invoiceLine,
          lines: toExcelLines(all),
          title: undefined,
          ownerLabel: `${co}(보령 전체)`,
          sheetName: '전체',
        },
        ...sets.map((x) => ({
          month: ym,
          partnerName: x.p.name,
          contactName: x.p.contact_name ?? null,
          payDue: x.s.pay_due,
          statTotal: Number(x.s.stat_total),
          payTotal: Number(x.s.pay_total),
          invoiceLine,
          lines: toExcelLines(lines.filter((l) => l.settlement_id === x.s.id)),
        })),
      ]
      sheets[0].title = `${co}(보령) ${sheets[0].payDue ? Number(sheets[0].payDue.slice(5, 7)) : ((Number(ym.slice(5)) + 1) % 12) + 1}월 정산서`
      downloadBlob(await buildSettlementWorkbook(sheets), settlementFileName(`${co}보령전체`, ym, payDue))
      const missing = rows.length - sets.length
      if (missing > 0) setMsg(`정산서를 아직 만들지 않은 업체 ${missing}곳은 빠졌어요.`)
    } catch (e) {
      setMsg(errText(e))
    } finally {
      setBusy('')
    }
  }
  const totalPay = rows.reduce((s, p) => s + (data.data?.sets.get(p.id)?.pay_total ?? 0), 0)

  return (
    <div>
      <h1>정산서</h1>
      <p className="muted">
        보령에 제출한 통계로 담당업체별 정산서를 만듭니다. 흐름: {FLOW.join(' → ')}. 딜러는 확정된 정산서부터 볼 수
        있어요. 딜러 요율이 빈 품목은 보령 요율로 계산합니다.
      </p>
      <div className="row" style={{ marginBottom: 12 }}>
        <MonthPicker value={ym} onChange={setYm} />
        <span className="muted">지급수수료 합계 {won(totalPay)}원</span>
        {isAdmin && rows.length > 0 && (
          <button className="secondary" style={{ marginLeft: 'auto' }} disabled={busy === 'all'} onClick={excelAll}>
            {busy === 'all' ? '만드는 중…' : '전체 수수료 엑셀'}
          </button>
        )}
      </div>
      {msg && <div className="msg error">{msg}</div>}
      {data.error && <div className="msg error">{data.error}</div>}
      {rows.length === 0 && <div className="msg">{ym} 처방월에 보령에 제출된 통계가 없습니다.</div>}
      {rows.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>담당업체</th>
              <th className="num">보령 제출금액</th>
              <th className="num">정산 통계</th>
              <th className="num">지급수수료</th>
              <th>지급예정일</th>
              <th>상태</th>
              <th>계산서 발행일</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const s = data.data!.sets.get(p.id)
              const sub = data.data!.sub.get(p.id) ?? 0
              return (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td className="num">{won(sub)}</td>
                  <td className="num">
                    {s ? won(s.stat_total) : ''}
                    {s && Math.round(s.stat_total) !== Math.round(sub) && <span className="badge warn">제출금액과 다름</span>}
                  </td>
                  <td className="num">{s ? won(s.pay_total) : ''}</td>
                  <td>{s?.pay_due}</td>
                  <td>{s ? <span className={statusClass(s.status)}>{s.status}</span> : <span className="muted">없음</span>}</td>
                  <td>{s?.invoice_issued_on}</td>
                  <td className="row">
                    {s && <Link to={`/settlements/${s.id}`}>열기</Link>}
                    {isStaff && (!s || s.status === '작성중') && (
                      <button className="secondary small" disabled={busy === p.id} onClick={() => build(p.id)}>
                        {s ? '다시 만들기' : '정산서 만들기'}
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}

function DealerList() {
  const { myPartners } = useAuth()
  const data = useLoad(
    () =>
      q<Settlement[]>(
        supabase.from('settlements').select('*').is('archived_at', null).order('rx_month', { ascending: false }),
      ),
    [],
  )
  const pname = new Map(myPartners.map((p) => [p.id, p.name]))
  const todo = (data.data ?? []).filter((s) => s.status === '확정' || s.status === '딜러 확인')
  return (
    <div>
      <h1>내 정산서</h1>
      {todo.length > 0 && (
        <div className="msg">
          확인하거나 세금계산서를 발행해야 할 정산서가 {todo.length}건 있어요. 정산서를 열어 확인한 뒤 계산서 발행일자를
          넣어 주세요.
        </div>
      )}
      {data.error && <div className="msg error">{data.error}</div>}
      {(data.data ?? []).length === 0 && <div className="msg">아직 확정된 정산서가 없습니다.</div>}
      {(data.data ?? []).length > 0 && (
        <table>
          <thead>
            <tr>
              <th>처방월</th>
              {myPartners.length > 1 && <th>업체</th>}
              <th className="num">통계</th>
              <th className="num">지급수수료</th>
              <th>지급예정일</th>
              <th>상태</th>
              <th>계산서 발행일</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.data!.map((s) => (
              <tr key={s.id}>
                <td>{fromMonthDate(s.rx_month)}</td>
                {myPartners.length > 1 && <td>{pname.get(s.partner_id)}</td>}
                <td className="num">{won(s.stat_total)}</td>
                <td className="num">{won(s.pay_total)}</td>
                <td>{s.pay_due}</td>
                <td>
                  <span className={statusClass(s.status)}>{s.status}</span>
                </td>
                <td>{s.invoice_issued_on}</td>
                <td>
                  <Link to={`/settlements/${s.id}`}>열기</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

/** 정산서 한 건 */
export function SettlementDetail() {
  const { id } = useParams()
  const { isStaff, isAdmin, isDealer } = useAuth()
  const [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null)
  const [inv, setInv] = useState({ date: new Date().toISOString().slice(0, 10), no: '' })
  const [comment, setComment] = useState('')
  const [adj, setAdj] = useState({ client_name: '', product_name: '', pay_amount: '', note: '' })

  const data = useLoad(async () => {
    const s = await q<Settlement>(supabase.from('settlements').select('*').eq('id', id!).single())
    const [lines, partner, company, memo] = await Promise.all([
      q<Line[]>(supabase.from('settlement_lines_safe').select('*').eq('settlement_id', id!).order('sort').order('created_at')),
      q<{ name: string; contact_name: string | null }>(
        supabase.from('partners').select('name, contact_name').eq('id', s.partner_id).single(),
      ),
      q<Company | null>(supabase.from('company').select('name, biz_no, invoice_item, invoice_email').maybeSingle()),
      isDealer
        ? Promise.resolve(null)
        : supabase
            .from('settlement_notes')
            .select('memo')
            .eq('settlement_id', id!)
            .maybeSingle()
            .then((r) => (r.data as { memo: string | null } | null)?.memo ?? ''),
    ])
    return { s, lines, partner, company, memo }
  }, [id, isDealer])

  const d = data.data
  const s = d?.s
  const draft = s?.status === '작성중'
  const ym = s ? fromMonthDate(s.rx_month) : ''
  const mLabel = ym ? `${Number(ym.slice(5))}월` : ''
  const invoiceLine = invoiceLineOf(d?.company ?? null)
  const missingRate = (d?.lines ?? []).filter((l) => l.stat_row_id && l.rate_source === '없음').length
  const fallbackCount = (d?.lines ?? []).filter((l) => l.rate_source === '보령 요율').length

  const byClient = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of d?.lines ?? []) m.set(l.client_name ?? '', (m.get(l.client_name ?? '') ?? 0) + Number(l.pay_amount))
    return [...m.entries()]
  }, [d])

  async function act(action: string, extra: { p_date?: string | null; p_text?: string | null; p_amount?: number | null } = {}) {
    setMsg(null)
    const r = await supabase.rpc('settlement_action', { p_id: id, p_action: action, ...extra })
    if (r.error) return setMsg({ kind: 'error', text: errText(r.error) })
    await data.reload()
    setMsg({ kind: 'ok', text: `${action} 처리했습니다.` })
  }

  async function setRate(l: Line, v: string) {
    const rate = v === '' ? null : Number(v)
    const r = await supabase
      .from('settlement_lines')
      .update({ rate, rate_source: rate == null ? '없음' : '직접 입력' })
      .eq('id', l.id)
    if (r.error) return setMsg({ kind: 'error', text: errText(r.error) })
    await data.reload()
  }
  async function setNote(l: Line, v: string) {
    const r = await supabase.from('settlement_lines').update({ note: v || null }).eq('id', l.id)
    if (r.error) setMsg({ kind: 'error', text: errText(r.error) })
  }
  async function addAdjustment() {
    const amt = Number(adj.pay_amount.replace(/[^0-9-]/g, ''))
    if (!adj.product_name || !amt) return setMsg({ kind: 'error', text: '조정 내용과 금액을 넣어 주세요.' })
    const r = await supabase.from('settlement_lines').insert({
      settlement_id: id,
      client_name: adj.client_name || null,
      product_name: adj.product_name,
      maker: '조정',
      pay_amount: amt,
      note: adj.note || null,
      sort: 9999,
    })
    if (r.error) return setMsg({ kind: 'error', text: errText(r.error) })
    setAdj({ client_name: '', product_name: '', pay_amount: '', note: '' })
    await data.reload()
  }
  async function saveMemo(v: string) {
    await supabase.from('settlement_notes').upsert({ settlement_id: id, memo: v, updated_at: new Date().toISOString() })
  }
  async function excel() {
    if (!s || !d) return
    downloadBlob(
      await buildSettlementWorkbook({
        month: ym,
        partnerName: d.partner.name,
        contactName: d.partner.contact_name,
        payDue: s.pay_due,
        statTotal: Number(s.stat_total),
        payTotal: Number(s.pay_total),
        invoiceLine,
        lines: toExcelLines(d.lines),
      }),
      settlementFileName(d.partner.name, ym, s.pay_due),
    )
  }

  if (data.error) return <div className="msg error">{data.error}</div>
  if (!s || !d) return <div className="muted">불러오는 중…</div>
  const step = FLOW.indexOf(s.status)

  return (
    <div className="settlement">
      <div className="row no-print" style={{ marginBottom: 8 }}>
        <Link to="/settlements">← 정산서 목록</Link>
        <span style={{ marginLeft: 'auto' }} />
        {isStaff && s.status !== '작성중' && (
          <>
            <button
              className="secondary"
              onClick={() => {
                const txt = `[유안메디] ${d.partner.name} 담당자님, ${ym} 정산서가 확정되었습니다.\n• 정산 통계: ${won(s.stat_total)}원\n• 지급수수료(=계산서 발행금액): ${won(s.pay_total)}원\n• 지급예정일: ${s.pay_due ?? ''}\n${invoiceLine}`
                void navigator.clipboard?.writeText(txt).catch(() => {})
                setMsg({ kind: 'ok', text: `${d.partner.name} 정산서 확정 카톡 안내문을 복사했습니다.` })
              }}
            >
              카톡 안내 복사
            </button>
            <Link to="/shares" style={{ padding: '8px 12px', borderRadius: 10, border: '1px solid #d6e0fb', background: '#fff', fontWeight: 600 }}>
              임시 공유링크
            </Link>
          </>
        )}
        <button className="secondary" onClick={excel}>
          엑셀 내려받기
        </button>
        <button className="secondary" onClick={() => window.print()}>
          인쇄 / PDF
        </button>
      </div>

      <h1>
        {d.partner.name} {mLabel} 정산서
      </h1>
      <div className="row no-print" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
        {FLOW.map((f, i) => (
          <span key={f} className={i < step ? 'badge good' : i === step ? 'badge warn' : 'badge'}>
            {i < step ? '✓ ' : ''}
            {f}
          </span>
        ))}
      </div>
      {msg && <div className={`msg ${msg.kind === 'error' ? 'error' : ''} no-print`}>{msg.text}</div>}

      <p>
        ■ 담당자 : {d.partner.name}
        {d.partner.contact_name ? `(${d.partner.contact_name})` : ''}
      </p>
      <div className="card">
        <b>■ 수수료지급</b> <span className="bad">★계산서발행금액 = 지급수수료</span>
        <table style={{ marginTop: 8 }}>
          <thead>
            <tr>
              <th>월</th>
              <th className="num">통계</th>
              <th>지급예정일</th>
              <th className="num">지급수수료</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{mLabel}</td>
              <td className="num">{won(s.stat_total)}</td>
              <td>
                {isStaff && s.status !== '지급 완료' ? (
                  <input type="date" value={s.pay_due ?? ''} onChange={(e) => act('지급예정일', { p_date: e.target.value })} />
                ) : (
                  s.pay_due
                )}
              </td>
              <td className="num">
                <b>{won(s.pay_total)}</b>
              </td>
            </tr>
          </tbody>
        </table>
        <p className="muted" style={{ marginTop: 8 }}>
          {invoiceLine}{' '}
          <Link className="no-print" to="/company">
            사업자등록증 보기
          </Link>
        </p>
      </div>

      {/* 해야 할 일 */}
      <div className="card no-print">
        {isStaff && draft && (
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {missingRate > 0 && <span className="bad">수수료율이 없는 줄 {missingRate}개: 요율을 넣어야 확정할 수 있어요.</span>}
            {fallbackCount > 0 && <span className="warn">딜러 요율이 없어 보령 요율로 계산한 줄 {fallbackCount}개</span>}
            <button onClick={() => window.confirm('확정하면 딜러에게 정산서가 보이고, 줄을 고칠 수 없어요. 확정할까요?') && act('확정')}>
              정산서 확정 (딜러에게 공개)
            </button>
          </div>
        )}
        {s.status === '확정' && (isDealer || isStaff) && (
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <span>정산 내역을 확인해 주세요. 다른 점이 있으면 의견을 남겨 주세요.</span>
            <input placeholder="의견 (선택)" value={comment} onChange={(e) => setComment(e.target.value)} style={{ minWidth: 240 }} />
            <button onClick={() => act('딜러 확인', { p_text: comment || null })}>정산서 확인</button>
            {comment && (
              <button className="secondary" onClick={() => act('의견', { p_text: comment })}>
                의견만 남기기
              </button>
            )}
          </div>
        )}
        {(s.status === '딜러 확인' || s.status === '계산서 발행') && (isDealer || isStaff) && (
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <span>
              <b>{won(s.pay_total)}원</b>으로 세금계산서를 발행한 뒤 발행일자를 넣어 주세요.
            </span>
            <label className="row">
              발행일자
              <input type="date" value={inv.date} onChange={(e) => setInv({ ...inv, date: e.target.value })} />
            </label>
            <input placeholder="승인번호 (선택)" value={inv.no} onChange={(e) => setInv({ ...inv, no: e.target.value })} />
            <button onClick={() => act('계산서 발행', { p_date: inv.date, p_text: inv.no || null, p_amount: null })}>
              {s.status === '계산서 발행' ? '발행 정보 고치기' : '계산서 발행 완료'}
            </button>
          </div>
        )}
        {isStaff && s.status === '계산서 발행' && (
          <div className="row" style={{ marginTop: 8 }}>
            <button onClick={() => act('수취 확인')}>계산서 받음 (수취 확인)</button>
          </div>
        )}
        {isStaff && s.status === '수취 확인' && (
          <div className="row">
            <button onClick={() => window.confirm('지급 완료로 처리할까요?') && act('지급', { p_date: new Date().toISOString().slice(0, 10) })}>
              오늘 지급 완료
            </button>
          </div>
        )}
        {isAdmin && (s.status === '확정' || s.status === '딜러 확인') && (
          <div className="row" style={{ marginTop: 8 }}>
            <button
              className="secondary small"
              onClick={() => {
                const why = window.prompt('확정을 취소하는 이유를 적어 주세요. 딜러 화면에서 다시 사라집니다.')
                if (why) void act('확정 취소', { p_text: why })
              }}
            >
              확정 취소
            </button>
          </div>
        )}
        {s.status === '지급 완료' && <span className="good">{s.paid_on} 지급 완료</span>}
        <div className="muted" style={{ marginTop: 8 }}>
          {s.dealer_checked_at && <>딜러 확인 {s.dealer_checked_at.slice(0, 10)} · </>}
          {s.invoice_issued_on && (
            <>
              계산서 발행일 {s.invoice_issued_on}
              {s.invoice_approval_no ? ` (승인번호 ${s.invoice_approval_no})` : ''} ·{' '}
            </>
          )}
          {s.received_at && <>수취 확인 {s.received_at.slice(0, 10)} · </>}
          {s.dealer_comment && <>딜러 의견: {s.dealer_comment}</>}
        </div>
      </div>

      {!isDealer && (
        <div className="card no-print">
          <b>내부 메모</b> <span className="muted">(딜러에게 안 보여요)</span>
          <textarea
            rows={2}
            style={{ width: '100%', marginTop: 6 }}
            defaultValue={d.memo ?? ''}
            disabled={!isStaff}
            onBlur={(e) => saveMemo(e.target.value)}
          />
        </div>
      )}

      <div className="card table-wrap">
        <b>■ 정산내역</b>
        <table style={{ marginTop: 8 }}>
          <thead>
            <tr>
              <th>월</th>
              <th>거래처</th>
              <th>제약사</th>
              <th>제품</th>
              <th className="num">약가</th>
              <th className="num">수수료율</th>
              <th className="num">수량</th>
              <th className="num">통계</th>
              <th className="num">지급금액</th>
              <th>비고</th>
            </tr>
          </thead>
          <tbody>
            {d.lines.map((l) => (
              <tr key={l.id}>
                <td>{mLabel}</td>
                <td>{l.client_name}</td>
                <td>{l.maker}</td>
                <td>{l.product_name}</td>
                <td className="num">{won(l.unit_price)}</td>
                <td className="num">
                  {isStaff && draft && l.stat_row_id ? (
                    <input
                      defaultValue={l.rate ?? ''}
                      style={{ width: 60, textAlign: 'right' }}
                      onBlur={(e) => e.target.value !== String(l.rate ?? '') && setRate(l, e.target.value)}
                    />
                  ) : (
                    l.rate ?? ''
                  )}
                  {!isDealer && l.rate_source === '보령 요율' && <span className="badge warn no-print">보령</span>}
                  {l.rate_source === '없음' && l.stat_row_id && <span className="badge bad">없음</span>}
                </td>
                <td className="num">{won(l.qty)}</td>
                <td className="num">{won(l.stat_amount)}</td>
                <td className="num">{won(l.pay_amount)}</td>
                <td>
                  {isStaff && draft ? (
                    <input defaultValue={l.note ?? ''} onBlur={(e) => e.target.value !== (l.note ?? '') && setNote(l, e.target.value)} />
                  ) : (
                    l.note
                  )}
                </td>
              </tr>
            ))}
            <tr>
              <td colSpan={7}>
                <b>합계</b>
              </td>
              <td className="num">
                <b>{won(s.stat_total)}</b>
              </td>
              <td className="num">
                <b>{won(s.pay_total)}</b>
              </td>
              <td />
            </tr>
          </tbody>
        </table>
        {isStaff && draft && (
          <div className="row no-print" style={{ marginTop: 8, flexWrap: 'wrap' }}>
            <span className="muted">조정 줄 추가 (지난달 차감 등, 금액은 음수 가능)</span>
            <input placeholder="거래처 (선택)" value={adj.client_name} onChange={(e) => setAdj({ ...adj, client_name: e.target.value })} />
            <input placeholder="내용" value={adj.product_name} onChange={(e) => setAdj({ ...adj, product_name: e.target.value })} />
            <input placeholder="금액" value={adj.pay_amount} onChange={(e) => setAdj({ ...adj, pay_amount: e.target.value })} style={{ width: 100 }} />
            <input placeholder="비고" value={adj.note} onChange={(e) => setAdj({ ...adj, note: e.target.value })} />
            <button className="secondary" onClick={addAdjustment}>
              추가
            </button>
          </div>
        )}
      </div>

      {byClient.length > 1 && (
        <div className="card no-print">
          <b>거래처별 지급금액</b>
          <div className="stats" style={{ marginTop: 8 }}>
            {byClient.map(([n, v]) => (
              <div key={n} className="stat">
                {n || '조정'}
                <b>{won(v)}</b>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

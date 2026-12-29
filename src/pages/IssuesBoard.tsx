import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, defaultRxMonth, toMonthDate, errText } from '../lib/supabase'
import { useLoad, q, loadPartners, loadClients } from '../lib/data'
import MonthPicker from '../components/MonthPicker'

interface CheckRow {
  rx_month: string
  step_key: string
  title: string
  sort: number
  done: boolean
  done_at: string | null
  note: string | null
}

interface IssueRow {
  id: string
  category: string
  partner_id: string | null
  client_id: string | null
  rx_month: string | null
  title: string
  detail: string | null
  status: string
  assignee_id: string | null
  due_on: string | null
  created_at: string
  archived_at: string | null
}

const DEFAULT_STEPS: [string, string][] = [
  ['rate_apply', '보령 신규 요율표 반영 & 변경점 확인'],
  ['dealer_notice', '딜러용 품절·정책 변경사항 공지'],
  ['stat_deadline', '카톡 통계 접수 & 미제출·반려 독촉'],
  ['stat_verify', '통계 입력 및 금액 불일치 검수 완료'],
  ['boryung_submit', '보령 엑셀 일괄등록 제출 완료'],
  ['boryung_recon', '보령 정산서 접수 & 반려/차액 대사'],
  ['settle_confirm', '딜러 정산서 확정 및 카톡/링크 공유'],
  ['invoice_check', '딜러 세금계산서 수취 확인'],
  ['payout_done', '보령 입금 확인 → 딜러 수수료 지급 완료'],
]

const CATS = ['필터링', '통계·EDI', '정산·이의', '서류·교육', '보령문의', '기타'] as const
const STATUSES = ['접수', '진행중', '보령회신대기', '딜러회신대기', '완료'] as const

/** 영역 B: 월별 표준 체크리스트 & 내부 이슈 트래킹 */
export default function IssuesBoard() {
  const { isStaff, profile } = useAuth()
  const [ym, setYm] = useState(defaultRxMonth())
  const month = toMonthDate(ym)
  const [cat, setCat] = useState<string>('필터링')
  const [partnerId, setPartnerId] = useState('')
  const [clientId, setClientId] = useState('')
  const [title, setTitle] = useState('')
  const [dueOn, setDueOn] = useState('')
  const [filterSt, setFilterSt] = useState('')
  const [err, setErr] = useState('')

  const { data, reload } = useLoad(async () => {
    const [checks, issues, partners, clients, people] = await Promise.all([
      q<CheckRow[]>(supabase.from('monthly_checklist').select('*').eq('rx_month', month).order('sort')),
      q<IssueRow[]>(supabase.from('internal_issues').select('*').is('archived_at', null).order('created_at', { ascending: false })),
      loadPartners(true),
      loadClients(),
      q<{ id: string; name: string; login_id: string | null }[]>(supabase.from('profiles').select('id, name, login_id')),
    ])
    return {
      checks: new Map(checks.map((c) => [c.step_key, c])),
      issues,
      partners,
      clients: clients.filter((c) => !c.archived_at),
      pName: new Map(partners.map((p) => [p.id, p.name])),
      cName: new Map(clients.map((c) => [c.id, c.name])),
      uName: new Map(people.map((u) => [u.id, u.name || u.login_id || ''])),
    }
  }, [month])

  async function toggleStep(key: string, label: string, sort: number, next: boolean) {
    if (!isStaff) return
    setErr('')
    const r = await supabase.from('monthly_checklist').upsert({
      rx_month: month,
      step_key: key,
      title: label,
      sort,
      done: next,
      done_by: next ? profile?.id : null,
      done_at: next ? new Date().toISOString() : null,
    })
    if (r.error) return setErr(errText(r.error))
    void reload()
  }

  async function addIssue(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim()) return
    setErr('')
    const r = await supabase.from('internal_issues').insert({
      category: cat,
      partner_id: partnerId || null,
      client_id: clientId || null,
      rx_month: month,
      title: title.trim(),
      assignee_id: profile?.id ?? null,
      due_on: dueOn || null,
    })
    if (r.error) return setErr(errText(r.error))
    setTitle('')
    setDueOn('')
    void reload()
  }

  async function setIssueStatus(id: string, status: string) {
    setErr('')
    const r = await supabase
      .from('internal_issues')
      .update({ status, resolved_at: status === '완료' ? new Date().toISOString() : null })
      .eq('id', id)
    if (r.error) return setErr(errText(r.error))
    void reload()
  }

  async function archiveIssue(id: string) {
    if (!window.confirm('이 이슈를 삭제할까요?')) return
    const r = await supabase.from('internal_issues').update({ archived_at: new Date().toISOString() }).eq('id', id)
    if (r.error) return setErr(errText(r.error))
    void reload()
  }

  const doneCnt = DEFAULT_STEPS.filter(([k]) => data?.checks.get(k)?.done).length
  const pct = Math.round((doneCnt / DEFAULT_STEPS.length) * 100)
  const issues = (data?.issues ?? []).filter((i) => !filterSt || i.status === filterSt)

  return (
    <div>
      <div className="page-top">
        <div>
          <h1>업무 체크리스트 · 내부 이슈</h1>
          <div className="hint">내부 전용(딜러 비공개) · 월별 CSO 표준 업무와 딜러 정산 의견·필터링·서류 이슈를 관리합니다.</div>
        </div>
        <MonthPicker value={ym} onChange={setYm} />
      </div>
      {err && <div className="msg error">{err}</div>}

      <div className="home-grid">
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>내부 이슈 트래킹 ({issues.length}건)</h2>
            <select value={filterSt} onChange={(e) => setFilterSt(e.target.value)}>
              <option value="">전체 상태</option>
              {STATUSES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>

          {isStaff && (
            <form onSubmit={addIssue} className="row" style={{ marginBottom: 14, padding: 12, background: '#f6f7f9', borderRadius: 12 }}>
              <select value={cat} onChange={(e) => setCat(e.target.value)}>
                {CATS.map((c) => <option key={c}>{c}</option>)}
              </select>
              <select value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
                <option value="">담당업체 (선택)</option>
                {(data?.partners ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
                <option value="">거래처 (선택)</option>
                {(data?.clients ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} title="목표 기한" />
              <input placeholder="이슈 내용을 입력하세요" value={title} onChange={(e) => setTitle(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
              <button>등록</button>
            </form>
          )}

          <table>
            <thead>
              <tr>
                <th>분류</th>
                <th>업체 · 거래처</th>
                <th>내용</th>
                <th>기한</th>
                <th>상태</th>
                {isStaff && <th />}
              </tr>
            </thead>
            <tbody>
              {issues.map((i) => (
                <tr key={i.id}>
                  <td><span className="badge">{i.category}</span></td>
                  <td>
                    <b>{i.partner_id ? data?.pName.get(i.partner_id) : '전체'}</b>
                    {i.client_id && <div className="sub">{data?.cName.get(i.client_id)}</div>}
                  </td>
                  <td>
                    {i.title}
                    <div className="sub">
                      {i.assignee_id ? `담당: ${data?.uName.get(i.assignee_id)} · ` : ''}
                      등록 {i.created_at.slice(0, 10)}
                    </div>
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{i.due_on || '-'}</td>
                  <td>
                    {isStaff ? (
                      <select value={i.status} onChange={(e) => setIssueStatus(i.id, e.target.value)}>
                        {STATUSES.map((s) => <option key={s}>{s}</option>)}
                      </select>
                    ) : (
                      <span className={`badge ${i.status === '완료' ? 'good' : 'warn'}`}>{i.status}</span>
                    )}
                  </td>
                  {isStaff && (
                    <td>
                      <button className="link" style={{ color: 'var(--bad)' }} onClick={() => archiveIssue(i.id)}>삭제</button>
                    </td>
                  )}
                </tr>
              ))}
              {issues.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">등록된 내부 이슈가 없습니다.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>{ym} 표준 체크리스트</h2>
            <b style={{ color: 'var(--brand)' }}>{doneCnt}/{DEFAULT_STEPS.length} ({pct}%)</b>
          </div>
          <div style={{ height: 8, background: '#eceef1', borderRadius: 99, overflow: 'hidden', marginBottom: 14 }}>
            <div style={{ width: `${pct}%`, height: '100%', background: 'var(--brand)', transition: 'width 0.2s' }} />
          </div>
          {DEFAULT_STEPS.map(([key, label], idx) => {
            const row = data?.checks.get(key)
            const done = Boolean(row?.done)
            return (
              <label key={key} className="todo" style={{ cursor: isStaff ? 'pointer' : 'default' }}>
                <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                  <input
                    type="checkbox"
                    checked={done}
                    disabled={!isStaff}
                    onChange={(e) => toggleStep(key, label, idx + 1, e.target.checked)}
                    style={{ marginTop: 3 }}
                  />
                  <div>
                    <div className="tl" style={done ? { textDecoration: 'line-through', color: 'var(--muted)' } : undefined}>
                      {idx + 1}. {label}
                    </div>
                    {row?.done_at && <div className="ts">완료 {row.done_at.slice(0, 10)}</div>}
                  </div>
                </div>
              </label>
            )
          })}
        </div>
      </div>
    </div>
  )
}

import { Link } from 'react-router-dom'
import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, defaultRxMonth, toMonthDate, won } from '../lib/supabase'
import { useLoad, loadMonthSetting, defaultDeadline, daysUntil, q, loadPartners } from '../lib/data'
import MonthPicker from '../components/MonthPicker'

interface Settle {
  id: string
  partner_id: string
  status: string
  pay_total: number
}

const WEEK = ['일', '월', '화', '수', '목', '금', '토']
const fmtDate = (d: string) => {
  const x = new Date(`${d}T00:00:00`)
  return `${x.getMonth() + 1}월 ${x.getDate()}일 (${WEEK[x.getDay()]})`
}
function ddayBadge(d: string) {
  const n = daysUntil(d)
  if (n > 0) return <span className={n <= 2 ? 'badge bad' : 'badge blue'}>D-{n}</span>
  if (n === 0) return <span className="badge bad">오늘 마감</span>
  return <span className="badge bad">{-n}일 지남</span>
}
const doneBadge = <span className="badge good">완료</span>
const settleBadge = (s?: Settle) =>
  !s ? (
    <span className="badge">정산 전</span>
  ) : (
    <span className={s.status === '지급 완료' ? 'badge good' : s.status === '작성중' ? 'badge warn' : 'badge blue'}>{s.status}</span>
  )

export default function Home() {
  const auth = useAuth()
  const [ym, setYm] = useState(defaultRxMonth())
  const month = toMonthDate(ym)
  const mLabel = `${Number(ym.slice(5))}월`

  const { data } = useLoad(async () => {
    const [setting, missing, waiting, rejected, submitted, settles, partners, clients] = await Promise.all([
      loadMonthSetting(month),
      q<{ partner_id: string }[]>(supabase.rpc('missing_stats', { month })),
      q<unknown[]>(supabase.from('stat_photos').select('id').eq('rx_month', month).eq('status', '대기').is('archived_at', null)),
      q<unknown[]>(supabase.from('stat_photos').select('id').eq('rx_month', month).eq('status', '반려').is('archived_at', null)),
      q<{ partner_id: string; amount: number }[]>(
        supabase.from('boryung_submitted_dealer').select('partner_id, amount').eq('rx_month', month),
      ).catch(() => []),
      q<Settle[]>(supabase.from('settlements').select('id, partner_id, status, pay_total').eq('rx_month', month).is('archived_at', null)).catch(
        () => [] as Settle[],
      ),
      auth.isDealer ? Promise.resolve(auth.myPartners) : loadPartners(),
      q<{ partner_id: string | null }[]>(supabase.from('clients').select('partner_id').is('archived_at', null)),
    ])
    let boryungLeft = -1
    let openIssues = 0
    let reconDiffs = 0
    if (!auth.isDealer) {
      const [targets, subRows, issues, recon] = await Promise.all([
        q<{ id: string }[]>(supabase.from('stat_rows_internal').select('id').eq('rx_month', month).eq('boryung_target', true).is('archived_at', null)).catch(() => []),
        q<{ stat_row_id: string }[]>(supabase.from('stat_rows_submission').select('stat_row_id')).catch(() => []),
        q<{ id: string }[]>(supabase.from('internal_issues').select('id').neq('status', '완료').is('archived_at', null)).catch(() => []),
        q<{ id: string }[]>(supabase.from('boryung_settlement_lines').select('id').eq('rx_month', month).neq('diff_type', '일치').eq('adjusted', false).is('archived_at', null)).catch(() => []),
      ])
      const done = new Set(subRows.map((r) => r.stat_row_id))
      boryungLeft = targets.length === 0 ? -1 : targets.filter((t) => !done.has(t.id)).length
      openIssues = issues.length
      reconDiffs = recon.length
    }
    const eduAlerts = auth.isDealer
      ? 0
      : partners.filter((p) => {
          const base = p.edu_refresh_on
          if (!base) return true
          const d = new Date(`${base}T00:00:00`)
          d.setFullYear(d.getFullYear() + 1)
          return (d.getTime() - Date.now()) / 86400000 <= 30
        }).length

    const sum = new Map<string, number>()
    for (const r of submitted) sum.set(r.partner_id, (sum.get(r.partner_id) ?? 0) + Number(r.amount))
    const cnt = new Map<string, number>()
    for (const c of clients) if (c.partner_id) cnt.set(c.partner_id, (cnt.get(c.partner_id) ?? 0) + 1)
    const miss = new Map<string, number>()
    for (const r of missing) miss.set(r.partner_id, (miss.get(r.partner_id) ?? 0) + 1)
    return {
      setting,
      missing: missing.length,
      miss,
      waiting: waiting.length,
      rejected: rejected.length,
      submittedTotal: submitted.reduce((s, r) => s + Number(r.amount), 0),
      sum,
      cnt,
      settles: new Map(settles.map((s) => [s.partner_id, s])),
      payTotal: settles.reduce((s, r) => s + Number(r.pay_total), 0),
      drafts: settles.filter((s) => s.status === '작성중').length,
      settleCount: settles.length,
      boryungLeft,
      openIssues,
      reconDiffs,
      eduAlerts,
      toCheck: settles.filter((s) => s.status === '확정').length,
      partners,
    }
  }, [month, auth.isDealer])

  const deadline = data?.setting?.deadline ?? defaultDeadline(ym)
  const boryungDeadline = data?.setting?.boryung_deadline ?? null
  const name = auth.profile?.name || '사용자'
  const rows = (data?.partners ?? []).filter((p) => auth.isDealer || data?.cnt.get(p.id))

  return (
    <div>
      <section className="hero">
        <div className="hero-in">
          <div>
            <h1>{mLabel} 처방, 정산까지 한눈에</h1>
            <div className="hint">
              {name}님, 딜러 통계 마감은 {fmtDate(deadline)}
              {!auth.isDealer && boryungDeadline ? `, 보령 제출 마감은 ${fmtDate(boryungDeadline)}` : ''}이에요.
            </div>
          </div>
          <MonthPicker value={ym} onChange={setYm} />
        </div>
      </section>

      <div className="stats hero-stats">
        <Link to="/missing" className="stat kpi">
          {auth.isDealer ? '통계 미제출·반려 거래처' : '딜러 통계 미제출(반려 포함)'}
          <b className={data && data.missing > 0 ? 'bad' : ''}>{data ? `${data.missing}곳` : '…'}</b>
          <div className="sub">{data && data.rejected > 0 ? `반려 재전송 대기 ${data.rejected}건` : '거래처'}</div>
        </Link>
        <Link to="/photos" className="stat kpi">
          입력 대기 사진·PDF<b>{data ? `${data.waiting}건` : '…'}</b>
          <div className="sub">통계 사진·PDF</div>
        </Link>
        <Link to={auth.isDealer ? '/my-stats' : '/submitted'} className="stat kpi">
          {auth.isDealer ? '확정 통계 금액' : '보령 제출 금액'}
          <b className="blue">{data ? won(data.submittedTotal) : '…'}</b>
          <div className="sub">원 · {mLabel}</div>
        </Link>
        <Link to="/settlements" className="stat kpi">
          정산 지급수수료<b>{data ? won(data.payTotal) : '…'}</b>
          <div className="sub">원{data && data.drafts > 0 ? ' · 확정 전 포함' : ''}</div>
        </Link>
      </div>

      {!auth.isDealer && data && (
        <div className="stats" style={{ marginTop: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          {auth.isAdmin && (
            <Link to="/margin" className="stat">
              마진 · 손익 대시보드
              <div className="sub">관리자 전용 · 보령 vs 딜러 수수료 비교</div>
            </Link>
          )}
          <Link to="/boryung-recon" className="stat">
            보령 정산 대사 {data.reconDiffs > 0 && <span className="badge warn">{data.reconDiffs}건</span>}
            <div className="sub">반려 · 차감 대사 및 수금 관리</div>
          </Link>
          <Link to="/partners" className="stat">
            서류 · 교육 만료 {data.eduAlerts > 0 && <span className="badge bad">{data.eduAlerts}곳</span>}
            <div className="sub">30일 이내 교육 만료·서류 점검</div>
          </Link>
          <Link to="/issues" className="stat">
            업무 체크 · 내부 이슈 {data.openIssues > 0 && <span className="badge blue">{data.openIssues}건</span>}
            <div className="sub">월별 체크리스트 · 딜러 정산 의견 연동</div>
          </Link>
        </div>
      )}

      <div className="home-grid">
        <div className="card">
          <h2>{auth.isDealer ? '내 업체 현황' : '담당업체별 현황'}</h2>
          <table>
            <thead>
              <tr>
                <th>담당업체</th>
                <th className="num">거래처</th>
                <th className="num">미제출</th>
                <th className="num">{auth.isDealer ? '확정 통계' : '보령 제출'}</th>
                <th className="num">지급수수료</th>
                <th>정산</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const s = data?.settles.get(p.id)
                const miss = data?.miss.get(p.id) ?? 0
                return (
                  <tr key={p.id}>
                    <td>
                      <b>{p.name}</b>
                      {p.contact_name && <div className="sub">{p.contact_name}</div>}
                    </td>
                    <td className="num">{data?.cnt.get(p.id) ?? 0}곳</td>
                    <td className={`num ${miss ? 'bad' : ''}`}>{miss ? `${miss}곳` : '-'}</td>
                    <td className="num">{won(data?.sum.get(p.id) ?? 0)}</td>
                    <td className="num">{s ? won(s.pay_total) : '-'}</td>
                    <td>{s ? <Link to={`/settlements/${s.id}`}>{settleBadge(s)}</Link> : settleBadge(s)}</td>
                  </tr>
                )
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    표시할 업체가 없습니다.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h2>이번 달 할 일</h2>
          <Link to="/missing" className="todo" style={{ color: 'inherit', textDecoration: 'none' }}>
            <div>
              <div className="tl">딜러 통계 마감</div>
              <div className="ts">
                {fmtDate(deadline)}
                {data?.setting?.deadline ? '' : ' · 5영업일'}
              </div>
            </div>
            {data && data.missing === 0 ? doneBadge : ddayBadge(deadline)}
          </Link>
          {!auth.isDealer && (
            <Link to="/missing" className="todo" style={{ color: 'inherit', textDecoration: 'none' }}>
              <div>
                <div className="tl">보령 제출 마감</div>
                <div className="ts">
                  {boryungDeadline ? fmtDate(boryungDeadline) : '보령 공지 날짜를 넣어 주세요'}
                  {data && data.boryungLeft > 0 ? ` · 미제출 ${data.boryungLeft}건` : ''}
                </div>
              </div>
              {data && data.boryungLeft === 0 ? doneBadge : boryungDeadline ? ddayBadge(boryungDeadline) : <span className="badge warn">미입력</span>}
            </Link>
          )}
          {!auth.isDealer && data && (
            <Link to="/settlements" className="todo" style={{ color: 'inherit', textDecoration: 'none' }}>
              <div>
                <div className="tl">정산서 확정</div>
                <div className="ts">
                  {data.settleCount === 0 ? '아직 만든 정산서가 없어요' : data.drafts > 0 ? '작성중인 정산서' : `정산서 ${data.settleCount}건 모두 확정`}
                </div>
              </div>
              {data.settleCount > 0 && data.drafts === 0 ? (
                doneBadge
              ) : data.drafts > 0 ? (
                <span className="badge blue">{data.drafts}건</span>
              ) : (
                <span className="badge">미작성</span>
              )}
            </Link>
          )}
          {!auth.isDealer && (
            <Link to="/shares" className="todo" style={{ color: 'inherit', textDecoration: 'none' }}>
              <div>
                <div className="tl">딜러 외부 공유 · 임시 링크</div>
                <div className="ts">카톡 안내문 복사 · 비로그인 공유 링크 관리</div>
              </div>
              <span className="badge blue">열기</span>
            </Link>
          )}
          {auth.isDealer && (data?.toCheck ?? 0) > 0 && (
            <Link to="/settlements" className="todo" style={{ color: 'inherit', textDecoration: 'none' }}>
              <div>
                <div className="tl">정산서 확인·계산서 발행</div>
                <div className="ts">확정된 정산서가 있어요</div>
              </div>
              <span className="badge blue">{data!.toCheck}건</span>
            </Link>
          )}
          {auth.isDealer && (
            <p className="muted" style={{ marginTop: 12 }}>
              통계 사진·PDF는 <Link to="/photos">통계 사진</Link>에 직접 올리거나 카톡·메일로 보내 주세요. 누가 올렸든{' '}
              <Link to="/my-stats">내 통계</Link>에서 볼 수 있어요.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

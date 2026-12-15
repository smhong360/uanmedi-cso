import { Link } from 'react-router-dom'
import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, defaultRxMonth, toMonthDate } from '../lib/supabase'
import { useLoad, loadMonthSetting, defaultDeadline, daysUntil, q } from '../lib/data'
import MonthPicker from '../components/MonthPicker'

export default function Home() {
  const auth = useAuth()
  const [ym, setYm] = useState(defaultRxMonth())
  const month = toMonthDate(ym)

  const { data } = useLoad(async () => {
    const [setting, missing, waiting, rows] = await Promise.all([
      loadMonthSetting(month),
      q<unknown[]>(supabase.rpc('missing_stats', { month })),
      q<unknown[]>(supabase.from('stat_photos').select('id').eq('rx_month', month).eq('status', '대기').is('archived_at', null)),
      q<unknown[]>(supabase.from('stat_rows').select('id').eq('rx_month', month).is('archived_at', null)),
    ])
    return { setting, missing: missing.length, waiting: waiting.length, rows: rows.length }
  }, [month])

  const deadline = data?.setting?.deadline ?? defaultDeadline(ym)
  const boryungDeadline = data?.setting?.boryung_deadline ?? null
  const dday = (d: string) => {
    const n = daysUntil(d)
    return n > 0 ? `D-${n}` : n === 0 ? <span className="bad">오늘 마감</span> : <span className="bad">마감 {-n}일 지남</span>
  }

  return (
    <div>
      <h1>이번 달 할 일</h1>
      <div className="row" style={{ marginBottom: 16 }}>
        <MonthPicker value={ym} onChange={setYm} />
        <span className="muted">
          딜러 통계 마감 {deadline}
          {data?.setting?.deadline ? '' : ' (기본: 5영업일)'} · {dday(deadline)}
        </span>
        {!auth.isDealer && (
          <span className="muted">
            보령 제출 마감 {boryungDeadline ? <>{boryungDeadline} · {dday(boryungDeadline)}</> : <Link to="/missing">미입력</Link>}
          </span>
        )}
      </div>
      <div className="stats">
        <Link to="/missing" className="stat" style={{ textDecoration: 'none', color: 'inherit' }}>
          통계 미제출 거래처
          <b className={data && data.missing > 0 ? 'bad' : 'good'}>{data?.missing ?? '…'}곳</b>
        </Link>
        <Link to="/photos" className="stat" style={{ textDecoration: 'none', color: 'inherit' }}>
          입력 대기 사진<b>{data?.waiting ?? '…'}장</b>
        </Link>
        <div className="stat">
          입력된 통계 행<b>{data?.rows ?? '…'}줄</b>
        </div>
      </div>
      {auth.isDealer && (
        <div className="card" style={{ marginTop: 16 }}>
          통계 사진은 <Link to="/photos">통계 사진</Link> 메뉴에서 직접 올리셔도 되고, 지금처럼 카톡·메일로 보내 주셔도 됩니다.
          누가 올렸든 <Link to="/my-stats">내 통계</Link>에서 확인할 수 있습니다.
        </div>
      )}
    </div>
  )
}

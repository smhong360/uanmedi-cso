import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { supabase, errText, defaultRxMonth, toMonthDate } from '../lib/supabase'
import { useLoad, q, loadMonthSetting, defaultDeadline, loadPartners } from '../lib/data'
import MonthPicker from '../components/MonthPicker'

interface MissingRow {
  client_id: string
  client_name: string
  partner_id: string
  partner_name: string
  deadline: string | null
  overdue: boolean
  last_reminded_at: string | null
}
interface Reminder {
  id: string
  partner_id: string
  method: string
  client_ids: string[]
  sent_at: string
  note: string | null
}

export default function Missing() {
  const auth = useAuth()
  const [ym, setYm] = useState(defaultRxMonth())
  const month = toMonthDate(ym)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  const setting = useLoad(() => loadMonthSetting(month), [month])
  const missing = useLoad(() => q<MissingRow[]>(supabase.rpc('missing_stats', { month })), [month])
  const reminders = useLoad(
    () => q<Reminder[]>(supabase.from('reminders').select('*').eq('rx_month', month).order('sent_at', { ascending: false })),
    [month],
  )
  const noRx = useLoad(
    () => q<{ client_id: string; note: string | null }[]>(supabase.from('client_month_status').select('client_id, note').eq('rx_month', month).eq('no_rx', true)),
    [month],
  )

  const partners = useLoad(() => loadPartners(true))
  const pName = useMemo(() => new Map((partners.data ?? []).map((p) => [p.id, p.name])), [partners.data])
  const deadline = setting.data?.deadline ?? defaultDeadline(ym)
  const overdue = new Date() > new Date(`${deadline}T23:59:59`)
  const groups = useMemo(() => {
    const m = new Map<string, { name: string; rows: MissingRow[] }>()
    for (const r of missing.data ?? []) {
      if (!m.has(r.partner_id)) m.set(r.partner_id, { name: r.partner_name, rows: [] })
      m.get(r.partner_id)!.rows.push(r)
    }
    return [...m.entries()]
  }, [missing.data])

  function kakaoText(partnerName: string, rows: MissingRow[]) {
    const [y, mo] = ym.split('-')
    return [
      `[유안메디] ${partnerName} 담당자님, ${y}년 ${Number(mo)}월 처방 통계 제출 안내드립니다.`,
      `제출 마감: ${deadline}${overdue ? ' (마감 지남)' : ''}`,
      `아직 통계가 없는 거래처 ${rows.length}곳:`,
      ...rows.map((r, i) => `${i + 1}. ${r.client_name}`),
      '',
      `통계 사진을 카톡으로 보내 주시거나 프로그램에 직접 올려 주세요. 처방이 없는 곳은 '이번 달 없음'으로 알려 주세요.`,
    ].join('\n')
  }

  async function copyAndLog(partnerId: string, partnerName: string, rows: MissingRow[]) {
    await navigator.clipboard.writeText(kakaoText(partnerName, rows))
    const { error } = await supabase
      .from('reminders')
      .insert({ rx_month: month, partner_id: partnerId, method: '카톡', client_ids: rows.map((r) => r.client_id) })
    if (error) return setErr(errText(error))
    setMsg(`${partnerName} 안내문을 복사했습니다. 카톡에 붙여 넣어 보내 주세요. 안내 기록도 남겼습니다.`)
    void reminders.reload()
    void missing.reload()
  }

  async function markNoRx(clientId: string, on: boolean) {
    const { error } = await supabase
      .from('client_month_status')
      .upsert({ client_id: clientId, rx_month: month, no_rx: on, set_at: new Date().toISOString() })
    if (error) return setErr(errText(error))
    void missing.reload()
    void noRx.reload()
  }

  async function saveSetting(patch: { deadline?: string; boryung_deadline?: string | null; stats_locked?: boolean; unlock_reason?: string }) {
    const me = (await supabase.auth.getUser()).data.user?.id
    const row = {
      rx_month: month,
      deadline: patch.deadline ?? deadline,
      boryung_deadline: patch.boryung_deadline !== undefined ? patch.boryung_deadline : setting.data?.boryung_deadline ?? null,
      stats_locked: patch.stats_locked ?? setting.data?.stats_locked ?? false,
      ...(patch.stats_locked ? { locked_at: new Date().toISOString(), locked_by: me } : {}),
      ...(patch.unlock_reason ? { unlock_reason: patch.unlock_reason } : {}),
    }
    const { error } = await supabase.from('month_settings').upsert(row)
    if (error) return setErr(errText(error))
    void setting.reload()
  }

  return (
    <div>
      <h1>마감 · 미제출처</h1>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="msg error">{err}</div>}
      <div className="card">
        <div className="row">
          <MonthPicker value={ym} onChange={setYm} />
          <span>
            딜러 통계 마감{' '}
            {auth.isAdmin ? (
              <input type="date" value={deadline} onChange={(e) => saveSetting({ deadline: e.target.value })} />
            ) : (
              <b>{deadline}</b>
            )}
            {!setting.data?.deadline && <span className="muted"> (기본: 다음 달 5영업일)</span>}
          </span>
          {overdue && <span className="badge bad">딜러 마감 지남</span>}
          {!auth.isDealer && (
            <span>
              보령 제출 마감{' '}
              {auth.isAdmin ? (
                <input
                  type="date"
                  value={setting.data?.boryung_deadline ?? ''}
                  onChange={(e) => saveSetting({ boryung_deadline: e.target.value || null })}
                />
              ) : (
                <b>{setting.data?.boryung_deadline ?? '미입력'}</b>
              )}
              {!setting.data?.boryung_deadline && <span className="muted"> (보령 공지 날짜를 넣어 주세요)</span>}
            </span>
          )}
          {setting.data?.stats_locked && <span className="badge">통계 확정됨</span>}
          {auth.isAdmin &&
            (setting.data?.stats_locked ? (
              <button
                className="secondary"
                onClick={() => {
                  const reason = prompt('확정을 해제하는 이유를 적어 주세요 (기록에 남습니다).')
                  if (reason) void saveSetting({ stats_locked: false, unlock_reason: reason })
                }}
              >
                확정 해제
              </button>
            ) : (
              <button className="secondary" onClick={() => saveSetting({ stats_locked: true })}>
                이 달 통계 확정
              </button>
            ))}
        </div>
        {!auth.isDealer && (
          <p className="muted" style={{ marginBottom: 0 }}>
            미제출처 = 담당업체가 있는 거래 중 거래처 중 이 처방월 통계 사진이 아직 없고 '이번 달 없음'도 아닌 곳.
          </p>
        )}
      </div>

      {groups.length === 0 && <div className="msg">미제출 거래처가 없습니다.</div>}
      {groups.map(([pid, g]) => (
        <div key={pid} className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <b>
              {g.name} · {g.rows.length}곳
            </b>
            {auth.isStaff && (
              <button onClick={() => copyAndLog(pid, g.name, g.rows)}>카톡 안내문 복사 + 안내 기록</button>
            )}
            {auth.isDealer && <Link to="/photos">통계 사진 올리러 가기</Link>}
          </div>
          <table style={{ marginTop: 8 }}>
            <tbody>
              {g.rows.map((r) => (
                <tr key={r.client_id}>
                  <td>{r.client_name}</td>
                  <td className="muted">
                    {r.last_reminded_at ? `안내 ${r.last_reminded_at.slice(5, 16).replace('T', ' ')}` : '안내 전'}
                  </td>
                  <td>
                    <button className="link" onClick={() => markNoRx(r.client_id, true)}>
                      이번 달 없음
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      {(noRx.data?.length ?? 0) > 0 && (
        <>
          <h2>'이번 달 없음' 표시한 거래처</h2>
          <NoRxList ids={noRx.data!.map((x) => x.client_id)} onUndo={(id) => markNoRx(id, false)} />
        </>
      )}

      <h2>안내 기록</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>시각</th>
              <th>담당업체</th>
              <th>방법</th>
              <th className="num">거래처 수</th>
            </tr>
          </thead>
          <tbody>
            {reminders.data?.map((r) => (
              <tr key={r.id}>
                <td>{r.sent_at.slice(0, 16).replace('T', ' ')}</td>
                <td>{pName.get(r.partner_id) ?? ''}</td>
                <td>{r.method}</td>
                <td className="num">{r.client_ids.length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function NoRxList({ ids, onUndo }: { ids: string[]; onUndo: (id: string) => void }) {
  const { data } = useLoad(() => q<{ id: string; name: string }[]>(supabase.from('clients').select('id, name').in('id', ids)), [ids.join()])
  return (
    <div className="card">
      {data?.map((c) => (
        <span key={c.id} className="row" style={{ display: 'inline-flex', marginRight: 16 }}>
          {c.name}
          <button className="link" onClick={() => onUndo(c.id)}>
            되돌리기
          </button>
        </span>
      ))}
    </div>
  )
}

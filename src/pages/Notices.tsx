import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, errText } from '../lib/supabase'
import { useLoad, q } from '../lib/data'
import DatePicker from '../components/DatePicker'

export interface Notice {
  id: string
  title: string
  body: string
  audience: 'all' | 'dealer' | 'internal'
  start_on: string
  end_on: string | null
  popup: boolean
  created_at: string
  archived_at: string | null
}

export const AUD: Record<Notice['audience'], string> = { all: '전체', dealer: '딜러만', internal: '내부만' }
const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const isLive = (n: Notice) => !n.archived_at && n.start_on <= today() && (!n.end_on || n.end_on >= today())

/** 공지사항: 관리자·사무직원이 쓰고, 로그인하면 팝업으로 떠요 */
export default function Notices() {
  const { isStaff } = useAuth()
  const [edit, setEdit] = useState<Partial<Notice> | null>(null)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [showOld, setShowOld] = useState(false)
  const { data, reload } = useLoad(() => q<Notice[]>(supabase.from('notices').select('*').order('start_on', { ascending: false }).order('created_at', { ascending: false })), [])

  async function save() {
    if (!edit) return
    setErr('')
    if (!edit.title?.trim()) return setErr('제목을 넣어 주세요.')
    const row = {
      title: edit.title.trim(),
      body: edit.body ?? '',
      audience: edit.audience ?? 'all',
      start_on: edit.start_on ?? today(),
      end_on: edit.end_on || null,
      popup: edit.popup ?? true,
    }
    const r = edit.id
      ? await supabase.from('notices').update({ ...row, updated_at: new Date().toISOString() }).eq('id', edit.id)
      : await supabase.from('notices').insert(row)
    if (r.error) return setErr(errText(r.error))
    setEdit(null)
    setMsg('공지를 저장했습니다.')
    void reload()
  }

  async function remove(n: Notice, on: boolean) {
    if (on && !window.confirm(`'${n.title}' 공지를 삭제할까요?`)) return
    const r = await supabase.from('notices').update({ archived_at: on ? new Date().toISOString() : null }).eq('id', n.id)
    if (r.error) return setErr(errText(r.error))
    void reload()
  }

  const list = (data ?? []).filter((n) => showOld || isLive(n) || (n.start_on > today() && !n.archived_at))

  return (
    <div>
      <div className="page-top" style={{ marginBottom: 16 }}>
        <h1>공지사항</h1>
        {isStaff && !edit && (
          <button onClick={() => setEdit({ audience: 'all', start_on: today(), popup: true, body: '' })}>+ 공지 쓰기</button>
        )}
      </div>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="msg error">{err}</div>}

      {edit && (
        <div className="card notice-form">
          <div className="form4">
            <label>제목</label>
            <div className="span3">
              <input value={edit.title ?? ''} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
            </div>
            <label>대상</label>
            <select value={edit.audience} onChange={(e) => setEdit({ ...edit, audience: e.target.value as Notice['audience'] })}>
              {Object.entries(AUD).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <label>팝업</label>
            <label className="row" style={{ justifyContent: 'flex-start' }}>
              <input type="checkbox" style={{ width: 'auto' }} checked={edit.popup ?? true} onChange={(e) => setEdit({ ...edit, popup: e.target.checked })} />
              로그인하면 팝업으로 띄우기
            </label>
            <label>시작일</label>
            <DatePicker value={edit.start_on} onChange={(v) => setEdit({ ...edit, start_on: v ?? today() })} />
            <label>종료일</label>
            <DatePicker value={edit.end_on} onChange={(v) => setEdit({ ...edit, end_on: v })} placeholder="비우면 계속" />
            <label style={{ alignSelf: 'start', paddingTop: 6 }}>내용</label>
            <div className="span3">
              <textarea rows={8} value={edit.body ?? ''} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
            </div>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button onClick={save}>저장</button>
            <button className="secondary" onClick={() => setEdit(null)}>
              취소
            </button>
          </div>
        </div>
      )}

      <div className="row" style={{ margin: '12px 0 8px' }}>
        <label className="row muted">
          <input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} />
          지난 공지·삭제한 공지도 보기
        </label>
      </div>
      <div className="notice-list">
        {list.map((n) => (
          <div key={n.id} className={`card notice-item${n.archived_at ? ' archived' : ''}`}>
            <div className="row" style={{ alignItems: 'baseline' }}>
              <b style={{ fontSize: 15 }}>{n.title}</b>
              {isLive(n) ? <span className="badge good">게시 중</span> : n.archived_at ? <span className="badge bad">삭제됨</span> : n.start_on > today() ? <span className="badge blue">예정</span> : <span className="badge">지남</span>}
              {isStaff && <span className="badge">{AUD[n.audience]}</span>}
              {isStaff && n.popup && <span className="badge blue">팝업</span>}
              <span className="muted" style={{ marginLeft: 'auto' }}>
                {n.start_on}
                {n.end_on ? ` ~ ${n.end_on}` : ''}
              </span>
            </div>
            <div className="notice-body">{n.body}</div>
            {isStaff && (
              <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                {!n.archived_at && (
                  <button className="secondary small" onClick={() => setEdit(n)}>
                    수정
                  </button>
                )}
                <button className="secondary small" style={{ color: n.archived_at ? undefined : 'var(--bad)' }} onClick={() => remove(n, !n.archived_at)}>
                  {n.archived_at ? '되살리기' : '삭제'}
                </button>
              </div>
            )}
          </div>
        ))}
        {list.length === 0 && <div className="card muted">게시 중인 공지가 없어요.</div>}
      </div>
    </div>
  )
}

import { useMemo, useState } from 'react'
import { supabase, errText, ROLE_LABEL, type Profile, type Role } from '../lib/supabase'
import { useLoad, q, loadPartners } from '../lib/data'
import { useAuth } from '../lib/auth'
import MultiSelect from '../components/MultiSelect'

interface Link {
  profile_id: string
  partner_id: string
}
type P = Profile & { archived_at?: string | null }

const ROLES = Object.keys(ROLE_LABEL) as Role[]
const NOEMAIL = '@noemail.invalid'
const idOk = (s: string) => /^[a-z0-9._-]{3,30}$/.test(s)

export default function Users() {
  const { profile: me } = useAuth()
  const [form, setForm] = useState({ email: '', loginId: '', password: '', name: '', role: 'dealer' as Role, partnerIds: [] as string[] })
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [search, setSearch] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)

  const { data, reload } = useLoad(async () => {
    const [profiles, links, partners] = await Promise.all([
      q<P[]>(supabase.from('profiles').select('*').order('role').order('name')),
      q<Link[]>(supabase.from('profile_partners').select('*')),
      loadPartners(),
    ])
    return { profiles, links, partners }
  })
  const partnerOpts = useMemo(() => (data?.partners ?? []).map((p) => ({ value: p.id, label: p.name })), [data])
  const pname = useMemo(() => new Map(partnerOpts.map((o) => [o.value, o.label])), [partnerOpts])
  const partnersOf = (pid: string) => (data?.links ?? []).filter((l) => l.profile_id === pid).map((l) => l.partner_id)

  const say = (m: string) => {
    setErr('')
    setMsg(m)
  }
  const fail = (e: unknown) => {
    setMsg('')
    setErr(typeof e === 'string' ? e : errText(e))
  }

  async function invite(e: React.FormEvent) {
    e.preventDefault()
    setErr('')
    setMsg('')
    if (!form.email && !form.loginId) return fail('이메일이나 아이디 중 하나는 꼭 넣어 주세요.')
    if (form.loginId && !idOk(form.loginId)) return fail('아이디는 영문 소문자·숫자·. _ - 로 3~30자여야 합니다.')
    if (form.password && form.password.length < 8) return fail('비밀번호는 8자 이상으로 넣어 주세요.')
    const { data: res, error } = await supabase.functions.invoke('create-user', { body: form })
    if (error || res?.error) return fail(res?.error ?? error)
    say(
      `계정을 만들었습니다. 아래 내용을 본인에게 전달해 주세요 (이 화면을 벗어나면 다시 볼 수 없습니다).\n` +
        `주소: ${window.location.origin}\n아이디: ${form.loginId || form.email}\n비밀번호: ${res.password}\n로그인 후 오른쪽 위 이름 → '비밀번호 변경'에서 바꿀 수 있어요.`,
    )
    setForm({ email: '', loginId: '', password: '', name: '', role: 'dealer', partnerIds: [] })
    void reload()
  }

  async function archive(p: P, on: boolean) {
    const who = p.name || p.login_id || p.email
    if (on && !window.confirm(`${who} 계정을 삭제할까요?\n바로 로그인할 수 없게 되고 목록에서 사라져요. 이 사람이 남긴 기록(통계 입력, 정산 확인 등)은 그대로 남아요.`))
      return
    const { error } = await supabase
      .from('profiles')
      .update(on ? { active: false, archived_at: new Date().toISOString() } : { active: true, archived_at: null })
      .eq('id', p.id)
    if (error) return fail(error)
    say(on ? `${who} 계정을 삭제했습니다. '삭제한 사용자 보기'에서 되살릴 수 있어요.` : `${who} 계정을 되살렸습니다.`)
    setEditId(null)
    void reload()
  }

  const rows = (data?.profiles ?? []).filter(
    (p) =>
      (showArchived ? Boolean(p.archived_at) : !p.archived_at) &&
      (!search ||
        [p.name, p.login_id ?? '', p.email, ...partnersOf(p.id).map((x) => pname.get(x) ?? '')].some((s) => s.includes(search))),
  )

  return (
    <div>
      <h1>사용자 · 권한</h1>
      {msg && <div className="msg" style={{ whiteSpace: 'pre-line' }}>{msg}</div>}
      {err && <div className="msg error">{err}</div>}

      <form className="card" onSubmit={invite}>
        <h2>사용자 만들기</h2>
        <div className="grid2">
          <span className="muted">아이디</span>
          <input
            placeholder="영문 소문자·숫자 3~30자 (예: medical01)"
            value={form.loginId}
            onChange={(e) => setForm({ ...form, loginId: e.target.value.toLowerCase() })}
          />
          <span className="muted">비밀번호</span>
          <input
            type="text"
            autoComplete="new-password"
            placeholder="8자 이상. 비워 두면 임시 비밀번호를 만들어 드려요"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
          <span className="muted">이메일</span>
          <input
            type="email"
            placeholder="없으면 비워 두세요 (비밀번호 찾기 메일은 못 받아요)"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
          <span className="muted">이름</span>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <span className="muted">역할</span>
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
          <span className="muted">담당업체</span>
          <MultiSelect
            options={partnerOpts}
            value={form.partnerIds}
            onChange={(v) => setForm({ ...form, partnerIds: v })}
            placeholder={form.role === 'dealer' ? '업체명 검색 (여러 개 선택 가능)' : '업체명 검색 · 전체 선택 가능 (관리자·사무직원은 비워도 전체를 봐요)'}
            allOption
          />
        </div>
        <div style={{ marginTop: 14 }}>
          <button>계정 만들기</button>
        </div>
      </form>

      <div className="row" style={{ margin: '20px 0 10px' }}>
        <input placeholder="이름·아이디·이메일·업체 검색" value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 260 }} />
        <label className="row muted">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          삭제한 사용자 보기
        </label>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>이름</th>
              <th>아이디</th>
              <th>이메일</th>
              <th>역할</th>
              <th>담당업체</th>
              <th>상태</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const linked = partnersOf(p.id)
              const mine = p.id === me?.id
              return [
                <tr key={p.id}>
                  <td>
                    <b>{p.name || '-'}</b>
                    {mine && <span className="badge blue">나</span>}
                  </td>
                  <td>{p.login_id ?? <span className="muted">없음</span>}</td>
                  <td>{p.email.endsWith(NOEMAIL) ? <span className="muted">(이메일 없음)</span> : p.email}</td>
                  <td>{ROLE_LABEL[p.role]}</td>
                  <td>
                    {partnerOpts.length > 0 && partnerOpts.every((o) => linked.includes(o.value)) ? (
                      <span className="badge blue">전체</span>
                    ) : linked.length ? (
                      linked.map((x) => (
                        <span key={x} className="badge blue">
                          {pname.get(x)}
                        </span>
                      ))
                    ) : p.role !== 'dealer' ? (
                      <span className="muted">전체 (권한)</span>
                    ) : (
                      <span className="muted">없음</span>
                    )}
                  </td>
                  <td>
                    {p.archived_at ? (
                      <span className="badge bad">삭제됨</span>
                    ) : p.active ? (
                      <span className="badge good">사용</span>
                    ) : (
                      <span className="badge">중지</span>
                    )}
                  </td>
                  <td className="actions">
                    {p.archived_at ? (
                      <button className="secondary small" onClick={() => archive(p, false)}>
                        되살리기
                      </button>
                    ) : (
                      <>
                        <button className="secondary small" onClick={() => setEditId(editId === p.id ? null : p.id)}>
                          {editId === p.id ? '닫기' : '수정'}
                        </button>
                        <button
                          className="secondary small"
                          style={{ color: mine ? undefined : 'var(--bad)' }}
                          disabled={mine}
                          title={mine ? '내 계정은 삭제할 수 없어요 (다른 관리자가 삭제할 수 있어요)' : '삭제'}
                          onClick={() => archive(p, true)}
                        >
                          삭제
                        </button>
                      </>
                    )}
                  </td>
                </tr>,
                editId === p.id && (
                  <tr key={p.id + '-edit'} className="edit-row">
                    <td colSpan={7}>
                      <EditUser
                        p={p}
                        mine={mine}
                        linked={linked}
                        partnerOpts={partnerOpts}
                        onDone={(m) => {
                          say(m)
                          void reload()
                        }}
                        onError={fail}
                      />
                    </td>
                  </tr>
                ),
              ]
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="muted">
                  {showArchived ? '삭제한 사용자가 없어요.' : '사용자가 없어요.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function EditUser(props: {
  p: P
  mine: boolean
  linked: string[]
  partnerOpts: { value: string; label: string }[]
  onDone: (msg: string) => void
  onError: (e: unknown) => void
}) {
  const { p, mine } = props
  const [f, setF] = useState({
    name: p.name,
    loginId: p.login_id ?? '',
    email: p.email.endsWith(NOEMAIL) ? '' : p.email,
    role: p.role,
    active: p.active,
    partners: props.linked,
    password: '',
  })
  const [busy, setBusy] = useState(false)

  async function save() {
    const loginId = f.loginId.trim().toLowerCase()
    if (loginId && !idOk(loginId)) return props.onError('아이디는 영문 소문자·숫자·. _ - 로 3~30자여야 합니다.')
    if (!loginId && !f.email) return props.onError('이메일이나 아이디 중 하나는 있어야 해요.')
    if (f.password && f.password.length < 8) return props.onError('비밀번호는 8자 이상으로 넣어 주세요.')
    setBusy(true)
    try {
      const patch: Partial<Profile> = { name: f.name, login_id: loginId || null }
      if (!mine) Object.assign(patch, { role: f.role, active: f.active })
      const u = await supabase.from('profiles').update(patch).eq('id', p.id)
      if (u.error) throw u.error.message.includes('unique') ? '이미 쓰고 있는 아이디입니다.' : u.error

      // 담당업체: 새로 고른 것 추가, 뺀 것 해제
      const add = f.partners.filter((x) => !props.linked.includes(x))
      const remove = props.linked.filter((x) => !f.partners.includes(x))
      if (add.length) {
        const r = await supabase.from('profile_partners').insert(add.map((partner_id) => ({ profile_id: p.id, partner_id })))
        if (r.error) throw r.error
      }
      if (remove.length) {
        const r = await supabase.from('profile_partners').delete().eq('profile_id', p.id).in('partner_id', remove)
        if (r.error) throw r.error
      }

      // 이메일 바꾸기 (아이디만 있는 계정은 가짜 주소)
      const oldEmail = p.email.endsWith(NOEMAIL) ? '' : p.email
      if (f.email.trim() !== oldEmail || (!f.email && loginId !== (p.login_id ?? ''))) {
        const { data: res, error } = await supabase.functions.invoke('create-user', {
          body: { action: 'update-email', userId: p.id, email: f.email.trim() },
        })
        if (error || res?.error) throw res?.error ?? error
      }

      let extra = ''
      if (f.password) {
        const { data: res, error } = await supabase.functions.invoke('create-user', {
          body: { action: 'reset-password', userId: p.id, password: f.password },
        })
        if (error || res?.error) throw res?.error ?? error
        extra = `\n새 비밀번호: ${f.password} (본인에게 전달해 주세요)`
      }
      props.onDone(`${f.name || loginId || f.email} 계정을 저장했습니다.${extra}`)
    } catch (e) {
      props.onError(e)
    } finally {
      setBusy(false)
    }
  }

  async function tempPw() {
    if (!window.confirm('임시 비밀번호를 새로 만들까요? 지금 비밀번호는 더 이상 쓸 수 없어요.')) return
    const { data: res, error } = await supabase.functions.invoke('create-user', { body: { action: 'reset-password', userId: p.id } })
    if (error || res?.error) return props.onError(res?.error ?? error)
    props.onDone(`임시 비밀번호를 만들었습니다. 본인에게 전달해 주세요.\n아이디: ${p.login_id || p.email}\n임시 비밀번호: ${res.password}`)
  }

  return (
    <div style={{ padding: '6px 4px' }}>
      <div className="grid2">
        <span className="muted">이름</span>
        <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <span className="muted">아이디</span>
        <input value={f.loginId} onChange={(e) => setF({ ...f, loginId: e.target.value.toLowerCase() })} placeholder="영문 소문자·숫자 3~30자" />
        <span className="muted">이메일</span>
        <input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="없으면 비워 두세요" />
        <span className="muted">새 비밀번호</span>
        <div className="row">
          <input
            type="text"
            autoComplete="new-password"
            value={f.password}
            onChange={(e) => setF({ ...f, password: e.target.value })}
            placeholder="바꿀 때만 입력 (8자 이상)"
            style={{ minWidth: 260 }}
          />
          <button type="button" className="secondary small" onClick={tempPw}>
            임시 비밀번호 만들기
          </button>
        </div>
        <span className="muted">역할</span>
        <select value={f.role} disabled={mine} title={mine ? '본인 역할은 다른 관리자만 바꿀 수 있어요' : undefined} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
        <span className="muted">담당업체</span>
        <MultiSelect options={props.partnerOpts} value={f.partners} onChange={(v) => setF({ ...f, partners: v })} placeholder="업체명 검색 · 전체 선택 가능" allOption />
        <span className="muted">로그인 허용</span>
        <label className="row">
          <input type="checkbox" checked={f.active} disabled={mine} onChange={(e) => setF({ ...f, active: e.target.checked })} />
          {f.active ? '사용' : '중지 (로그인 못 함)'}
        </label>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button disabled={busy} onClick={save}>
          {busy ? '저장 중…' : '저장'}
        </button>
      </div>
    </div>
  )
}

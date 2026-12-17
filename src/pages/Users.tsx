import { useState } from 'react'
import { supabase, errText, ROLE_LABEL, type Profile, type Role } from '../lib/supabase'
import { useLoad, q, loadPartners } from '../lib/data'
import { useAuth } from '../lib/auth'

interface Link {
  profile_id: string
  partner_id: string
}

export default function Users() {
  const { profile: me } = useAuth()
  const [form, setForm] = useState({ email: '', loginId: '', password: '', name: '', role: 'dealer' as Role, partnerIds: [] as string[] })
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  const { data, reload } = useLoad(async () => {
    const [profiles, links, partners] = await Promise.all([
      q<Profile[]>(supabase.from('profiles').select('*').order('role').order('name')),
      q<Link[]>(supabase.from('profile_partners').select('*')),
      loadPartners(),
    ])
    return { profiles, links, partners }
  })

  async function invite(e: React.FormEvent) {
    e.preventDefault()
    setErr('')
    setMsg('')
    if (!form.email && !form.loginId) return setErr('이메일이나 아이디 중 하나는 꼭 넣어 주세요.')
    if (form.password && form.password.length < 8) return setErr('비밀번호는 8자 이상으로 넣어 주세요.')
    const { data: res, error } = await supabase.functions.invoke('create-user', { body: form })
    if (error || res?.error) return setErr(res?.error ?? errText(error))
    setMsg(
      `계정을 만들었습니다. 아래 내용을 본인에게 전달해 주세요 (이 화면을 벗어나면 다시 볼 수 없습니다).\n` +
        `주소: ${window.location.origin}\n아이디: ${form.loginId || form.email}\n비밀번호: ${res.password}\n로그인 후 왼쪽 아래 '비밀번호 변경'에서 바꿔 주세요.`,
    )
    setForm({ email: '', loginId: '', password: '', name: '', role: 'dealer', partnerIds: [] })
    void reload()
  }

  async function update(id: string, patch: Partial<Profile>) {
    const { error } = await supabase.from('profiles').update(patch).eq('id', id)
    if (error) setErr(errText(error))
    void reload()
  }

  async function resetPassword(p: Profile) {
    if (!window.confirm(`${p.name || p.login_id || p.email}의 임시 비밀번호를 새로 만들까요? 지금 비밀번호는 더 이상 쓸 수 없어요.`)) return
    setErr('')
    setMsg('')
    const { data: res, error } = await supabase.functions.invoke('create-user', { body: { action: 'reset-password', userId: p.id } })
    if (error || res?.error) return setErr(res?.error ?? errText(error))
    setMsg(
      `임시 비밀번호를 새로 만들었습니다. 본인에게 전달해 주세요 (이 화면을 벗어나면 다시 볼 수 없습니다).\n` +
        `아이디: ${p.login_id || p.email}\n임시 비밀번호: ${res.password}`,
    )
  }

  async function setLoginId(p: Profile, v: string) {
    const id = v.trim().toLowerCase()
    if (id === (p.login_id ?? '')) return
    if (id && !/^[a-z0-9._-]{3,30}$/.test(id)) return setErr('아이디는 영문 소문자·숫자·. _ - 로 3~30자여야 합니다.')
    const { error } = await supabase.from('profiles').update({ login_id: id || null }).eq('id', p.id)
    if (error) return setErr(error.message.includes('unique') ? '이미 쓰고 있는 아이디입니다.' : errText(error))
    setMsg('아이디를 저장했습니다.')
    void reload()
  }

  async function toggleLink(profileId: string, partnerId: string, on: boolean) {
    // 연결 해제는 삭제 대신 하지 않는다: 연결은 추가만, 해제는 관리자가 계정 비활성화로 처리
    if (!on) return setErr('업체 연결 해제는 데이터베이스에서 관리자에게 요청해 주세요 (기록 보존).')
    const { error } = await supabase.from('profile_partners').insert({ profile_id: profileId, partner_id: partnerId })
    if (error) setErr(errText(error))
    void reload()
  }

  const partnersOf = (pid: string) => new Set((data?.links ?? []).filter((l) => l.profile_id === pid).map((l) => l.partner_id))

  return (
    <div>
      <h1>사용자 · 권한</h1>
      {msg && <div className="msg" style={{ whiteSpace: 'pre-line' }}>{msg}</div>}
      {err && <div className="msg error">{err}</div>}

      <form className="card" onSubmit={invite}>
        <h2 style={{ marginTop: 0 }}>사용자 만들기</h2>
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
            {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
          {form.role === 'dealer' && (
            <>
              <span className="muted">담당업체 (여러 개 가능)</span>
              <div className="row">
                {data?.partners.map((p) => (
                  <label key={p.id} className="row">
                    <input
                      type="checkbox"
                      checked={form.partnerIds.includes(p.id)}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          partnerIds: e.target.checked ? [...form.partnerIds, p.id] : form.partnerIds.filter((x) => x !== p.id),
                        })
                      }
                    />
                    {p.name}
                  </label>
                ))}
              </div>
            </>
          )}
        </div>
        <div style={{ marginTop: 12 }}>
          <button>계정 만들기</button>
        </div>
      </form>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>이름</th>
              <th>아이디</th>
              <th>이메일</th>
              <th>역할</th>
              <th>담당업체</th>
              <th>사용</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data?.profiles.map((p) => {
              const linked = partnersOf(p.id)
              return (
                <tr key={p.id} className={p.active ? '' : 'archived'}>
                  <td>{p.name}</td>
                  <td>
                    <input
                      defaultValue={p.login_id ?? ''}
                      placeholder="없음"
                      style={{ width: 120 }}
                      onBlur={(e) => setLoginId(p, e.target.value)}
                    />
                  </td>
                  <td>{p.email.endsWith('@noemail.invalid') ? <span className="muted">(이메일 없음)</span> : p.email}</td>
                  <td>
                    <select value={p.role} disabled={p.id === me?.id} title={p.id === me?.id ? '본인 역할은 바꿀 수 없어요' : undefined} onChange={(e) => update(p.id, { role: e.target.value as Role })}>
                      {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABEL[r]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    {p.role === 'dealer' &&
                      data.partners.map((pt) => (
                        <label key={pt.id} className="row" style={{ display: 'inline-flex', marginRight: 8 }}>
                          <input type="checkbox" checked={linked.has(pt.id)} onChange={(e) => toggleLink(p.id, pt.id, e.target.checked)} />
                          {pt.name}
                        </label>
                      ))}
                  </td>
                  <td>
                    <input type="checkbox" checked={p.active} disabled={p.id === me?.id} title={p.id === me?.id ? '본인 계정은 끌 수 없어요' : undefined} onChange={(e) => update(p.id, { active: e.target.checked })} />
                  </td>
                  <td>
                    <button className="secondary small" onClick={() => resetPassword(p)}>
                      임시 비밀번호
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

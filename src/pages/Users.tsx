import { useState } from 'react'
import { supabase, errText, ROLE_LABEL, type Profile, type Role } from '../lib/supabase'
import { useLoad, q, loadPartners } from '../lib/data'

interface Link {
  profile_id: string
  partner_id: string
}

export default function Users() {
  const [form, setForm] = useState({ email: '', name: '', role: 'dealer' as Role, partnerIds: [] as string[] })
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
    const { data: res, error } = await supabase.functions.invoke('create-user', { body: form })
    if (error || res?.error) return setErr(res?.error ?? errText(error))
    setMsg(
      `계정을 만들었습니다. 아래 내용을 본인에게 전달해 주세요 (이 화면을 벗어나면 다시 볼 수 없습니다).\n` +
        `주소: ${window.location.origin}\n아이디: ${form.email}\n임시 비밀번호: ${res.password}\n로그인 후 왼쪽 아래 '비밀번호 변경'에서 바꿔 주세요.`,
    )
    setForm({ email: '', name: '', role: 'dealer', partnerIds: [] })
    void reload()
  }

  async function update(id: string, patch: Partial<Profile>) {
    const { error } = await supabase.from('profiles').update(patch).eq('id', id)
    if (error) setErr(errText(error))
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
          <span className="muted">이메일 *</span>
          <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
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
              <th>이메일</th>
              <th>역할</th>
              <th>담당업체</th>
              <th>사용</th>
            </tr>
          </thead>
          <tbody>
            {data?.profiles.map((p) => {
              const linked = partnersOf(p.id)
              return (
                <tr key={p.id} className={p.active ? '' : 'archived'}>
                  <td>{p.name}</td>
                  <td>{p.email}</td>
                  <td>
                    <select value={p.role} onChange={(e) => update(p.id, { role: e.target.value as Role })}>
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
                    <input type="checkbox" checked={p.active} onChange={(e) => update(p.id, { active: e.target.checked })} />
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

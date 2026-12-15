import { useState } from 'react'
import { supabase, errText } from '../lib/supabase'

export default function SetPassword() {
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [err, setErr] = useState('')

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (pw.length < 8) return setErr('비밀번호는 8자 이상으로 정해 주세요.')
    if (pw !== pw2) return setErr('두 비밀번호가 다릅니다.')
    const { error } = await supabase.auth.updateUser({ password: pw })
    if (error) return setErr(errText(error))
    window.location.replace('/')
  }

  return (
    <form className="center-box" onSubmit={save}>
      <h1>비밀번호 정하기</h1>
      <div style={{ display: 'grid', gap: 8 }}>
        <input type="password" placeholder="새 비밀번호 (8자 이상)" value={pw} onChange={(e) => setPw(e.target.value)} />
        <input type="password" placeholder="한 번 더" value={pw2} onChange={(e) => setPw2(e.target.value)} />
        <button>저장하고 시작하기</button>
      </div>
      {err && <div className="msg error">{err}</div>}
    </form>
  )
}

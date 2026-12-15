import { useState } from 'react'
import { supabase, errText } from '../lib/supabase'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  async function login(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr('')
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    setBusy(false)
    if (error) setErr('이메일 또는 비밀번호가 맞지 않습니다.')
  }

  async function reset() {
    if (!email) return setErr('이메일을 먼저 입력해 주세요.')
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/set-password`,
    })
    if (error) setErr(errText(error))
    else setMsg('비밀번호 재설정 메일을 보냈습니다.')
  }

  return (
    <form className="center-box" onSubmit={login}>
      <h1>(보령)유안메디 CSO</h1>
      <div style={{ display: 'grid', gap: 8 }}>
        <input type="email" placeholder="이메일" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input type="password" placeholder="비밀번호" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <button disabled={busy}>로그인</button>
        <button type="button" className="link" onClick={reset}>
          비밀번호를 잊으셨나요?
        </button>
      </div>
      {err && <div className="msg error">{err}</div>}
      {msg && <div className="msg">{msg}</div>}
      <p className="muted">계정은 관리자가 만들어 드립니다. 받은 임시 비밀번호로 로그인한 뒤 바꿔 주세요.</p>
    </form>
  )
}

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
    const id = email.trim()
    if (id.includes('@')) {
      const { error } = await supabase.auth.signInWithPassword({ email: id, password })
      setBusy(false)
      if (error) setErr('이메일 또는 비밀번호가 맞지 않습니다.')
      return
    }
    // 아이디 로그인: 서버에서 이메일을 찾아 로그인하고 세션만 받는다
    const { data, error } = await supabase.functions.invoke('login-id', { body: { login_id: id, password } })
    if (error || !data?.access_token) {
      setBusy(false)
      return setErr('아이디 또는 비밀번호가 맞지 않습니다.')
    }
    const r = await supabase.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token })
    setBusy(false)
    if (r.error) setErr(errText(r.error))
  }

  async function reset() {
    if (!email.includes('@'))
      return setErr('비밀번호 찾기 메일은 이메일로 가입한 계정만 받을 수 있어요. 이메일을 입력하거나, 아이디 계정은 관리자에게 임시 비밀번호를 요청해 주세요.')
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/set-password`,
    })
    if (error) setErr(errText(error))
    else setMsg('비밀번호 재설정 메일을 보냈습니다.')
  }

  return (
    <form className="center-box" onSubmit={login}>
      <h1 className="brand" style={{ justifyContent: 'center', fontSize: 22 }}>
        <img className="brand-mark" src="/logo.svg" alt="" style={{ width: 40, height: 40 }} />
        유안메디 CSO
      </h1>
      <div style={{ display: 'grid', gap: 8 }}>
        <input placeholder="이메일 또는 아이디" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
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

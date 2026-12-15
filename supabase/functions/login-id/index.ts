// 아이디로 로그인: 아이디 → 계정 이메일을 서버 안에서만 찾고, 로그인 결과(세션)만 돌려준다. 이메일은 밖으로 나가지 않는다.
// Supabase 대시보드 → Edge Functions → Deploy a new function → Via Editor, 이름 login-id 로 붙여 넣고 Deploy.
// 로그인 전에 부르는 기능이라 함수 설정에서 "Verify JWT"(Enforce JWT verification)를 꺼야 한다.
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
  const fail = () => json({ error: '아이디 또는 비밀번호가 맞지 않습니다.' }, 400)

  let body: { login_id?: string; password?: string }
  try {
    body = await req.json()
  } catch {
    return fail()
  }
  const loginId = String(body.login_id ?? '').trim().toLowerCase()
  const password = String(body.password ?? '')
  if (!/^[a-z0-9._-]{3,30}$/.test(loginId) || !password) return fail()

  const url = Deno.env.get('SUPABASE_URL')!
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data: p } = await admin.from('profiles').select('email, active').eq('login_id', loginId).maybeSingle()
  if (!p || !p.active) return fail()

  // 로그인 전용 클라이언트 (위의 조회용과 분리)
  const signer = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data, error } = await signer.auth.signInWithPassword({ email: p.email, password })
  if (error || !data.session) return fail()
  return json({ access_token: data.session.access_token, refresh_token: data.session.refresh_token })
})

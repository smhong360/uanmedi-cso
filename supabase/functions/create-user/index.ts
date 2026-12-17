// 관리자만 호출 가능.
//  - 새 사용자 만들기: 관리자가 정한 비밀번호(8자 이상)로, 비우면 임시 비밀번호를 만들어 돌려준다 (메일 발송 설정 없이 사용, 관리자가 카톡 등으로 전달)
//    이메일 없이 아이디만으로도 만들 수 있다 (가짜 주소 아이디@noemail.invalid, 비밀번호 찾기 메일 불가)
//  - action: 'reset-password' → 비밀번호 바꾸기 (password 를 주면 그걸로, 없으면 임시 비밀번호)
//  - action: 'update-email'   → 로그인 이메일 바꾸기
// Supabase 대시보드 → Edge Functions → create-user → Code 에 통째로 붙여 넣고 Deploy.
import { createClient } from 'npm:@supabase/supabase-js@2'

// 브라우저 사전 요청(CORS): supabase-js 가 보내는 헤더가 버전마다 늘어나서 요청한 헤더를 그대로 허용한다
const corsFor = (req: Request) => ({
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers':
    req.headers.get('Access-Control-Request-Headers') ?? 'authorization, x-client-info, apikey, content-type',
})

function tempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
  const a = crypto.getRandomValues(new Uint32Array(10))
  return Array.from(a, (n) => chars[n % chars.length]).join('') + '!'
}

Deno.serve(async (req) => {
  const cors = corsFor(req)
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  const url = Deno.env.get('SUPABASE_URL')!
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const admin = createClient(url, service)

  // 호출한 사람이 관리자인지 확인
  const token = (req.headers.get('Authorization') ?? '').replace('Bearer ', '')
  const { data: who } = await admin.auth.getUser(token)
  if (!who?.user) return json({ error: '로그인이 필요합니다.' }, 401)
  const { data: me } = await admin.from('profiles').select('role, active').eq('id', who.user.id).maybeSingle()
  if (!me || me.role !== 'admin' || !me.active) return json({ error: '관리자만 할 수 있습니다.' }, 403)

  const body = await req.json()

  const given = body.password ? String(body.password) : ''
  if (given && given.length < 8) return json({ error: '비밀번호는 8자 이상이어야 합니다.' }, 400)

  if (body.action === 'update-email') {
    if (!body.userId) return json({ error: '사용자를 골라 주세요.' }, 400)
    const { data: prof } = await admin.from('profiles').select('login_id').eq('id', body.userId).maybeSingle()
    const email = body.email ? String(body.email).trim() : prof?.login_id ? `${prof.login_id}@noemail.invalid` : ''
    if (!email) return json({ error: '이메일이 없으면 아이디가 있어야 합니다.' }, 400)
    const { error } = await admin.auth.admin.updateUserById(body.userId, { email, email_confirm: true })
    if (error) return json({ error: error.message }, 400)
    const up = await admin.from('profiles').update({ email }).eq('id', body.userId)
    if (up.error) return json({ error: up.error.message }, 400)
    return json({ ok: true })
  }

  if (body.action === 'reset-password') {
    if (!body.userId) return json({ error: '사용자를 골라 주세요.' }, 400)
    const password = given || tempPassword()
    const { error } = await admin.auth.admin.updateUserById(body.userId, { password })
    if (error) return json({ error: error.message }, 400)
    return json({ ok: true, password })
  }

  const { name, role, partnerIds } = body
  const loginId = body.loginId ? String(body.loginId).trim().toLowerCase() : null
  if (loginId && !/^[a-z0-9._-]{3,30}$/.test(loginId))
    return json({ error: '아이디는 영문 소문자·숫자·. _ - 로 3~30자여야 합니다.' }, 400)
  if (!['admin', 'staff', 'dealer', 'viewer'].includes(role)) return json({ error: '역할을 확인해 주세요.' }, 400)
  const email = body.email ? String(body.email).trim() : loginId ? `${loginId}@noemail.invalid` : ''
  if (!email) return json({ error: '이메일이나 아이디 중 하나는 꼭 넣어 주세요.' }, 400)
  if (loginId) {
    const { data: dup } = await admin.from('profiles').select('id').eq('login_id', loginId).maybeSingle()
    if (dup) return json({ error: '이미 쓰고 있는 아이디입니다.' }, 400)
  }

  const password = given || tempPassword()
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { name, role },
  })
  if (error) return json({ error: error.message }, 400)

  const uid = data.user.id
  const up = await admin.from('profiles').upsert({ id: uid, email, name: name ?? '', role, active: true, login_id: loginId })
  if (up.error) return json({ error: up.error.message }, 400)
  if (role === 'dealer' && Array.isArray(partnerIds) && partnerIds.length) {
    await admin.from('profile_partners').upsert(partnerIds.map((pid: string) => ({ profile_id: uid, partner_id: pid })))
  }
  return json({ ok: true, id: uid, password })
})

// 관리자만 호출 가능: 새 사용자를 임시 비밀번호로 만들고 역할·담당업체를 연결한다.
// (메일 발송 설정 없이 쓸 수 있도록 초대 메일 대신 임시 비밀번호를 돌려준다. 관리자가 카톡 등으로 전달)
// Supabase 대시보드 → Edge Functions → Deploy a new function → Via Editor, 이름 create-user 로 붙여 넣고 Deploy.
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function tempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
  const a = crypto.getRandomValues(new Uint32Array(10))
  return Array.from(a, (n) => chars[n % chars.length]).join('') + '!'
}

Deno.serve(async (req) => {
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
  if (!me || me.role !== 'admin' || !me.active) return json({ error: '관리자만 사용자를 만들 수 있습니다.' }, 403)

  const { email, name, role, partnerIds } = await req.json()
  if (!email || !['admin', 'staff', 'dealer', 'viewer'].includes(role)) return json({ error: '이메일과 역할을 확인해 주세요.' }, 400)

  const password = tempPassword()
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { name, role },
  })
  if (error) return json({ error: error.message }, 400)

  const uid = data.user.id
  await admin.from('profiles').upsert({ id: uid, email, name: name ?? '', role, active: true })
  if (role === 'dealer' && Array.isArray(partnerIds) && partnerIds.length) {
    await admin.from('profile_partners').upsert(partnerIds.map((pid: string) => ({ profile_id: uid, partner_id: pid })))
  }
  return json({ ok: true, id: uid, password })
})

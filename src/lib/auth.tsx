import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, type Profile, type Partner } from './supabase'

interface AuthState {
  loading: boolean
  profileError: string | null
  session: Session | null
  profile: Profile | null
  /** 딜러: 연결된 업체. 내부 사용자: 빈 배열 */
  myPartners: Partner[]
  isStaff: boolean
  isAdmin: boolean
  isDealer: boolean
  refresh: () => Promise<void>
}

const Ctx = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [myPartners, setMyPartners] = useState<Partner[]>([])

  async function load(s: Session | null) {
    // 권한 정보를 다 읽기 전에 '권한 없음' 화면이 잠깐 보이지 않도록, 읽는 동안은 로딩 상태로 둔다
    if (s) setLoading(true)
    setSession(s)
    if (!s) {
      setProfile(null)
      setMyPartners([])
      setLoading(false)
      return
    }
    const { data: p, error: pe } = await supabase.from('profiles').select('*').eq('id', s.user.id).maybeSingle()
    setProfileError(pe ? pe.message : null)
    setProfile(p as Profile | null)
    if (p && (p as Profile).role === 'dealer') {
      const { data: links } = await supabase
        .from('profile_partners')
        .select('partners(*)')
        .eq('profile_id', s.user.id)
      setMyPartners(((links ?? []) as unknown as { partners: Partner }[]).map((l) => l.partners))
    } else {
      setMyPartners([])
    }
    setLoading(false)
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => load(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((e, s) => {
      if (e === 'TOKEN_REFRESHED' || e === 'INITIAL_SESSION') {
        setSession(s)
        return
      }
      // supabase 콜백 안에서 바로 요청하면 멈출 수 있어 한 박자 뒤에 읽는다
      setTimeout(() => void load(s), 0)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  const role = profile?.active ? profile.role : undefined
  const value: AuthState = {
    loading,
    profileError,
    session,
    profile,
    myPartners,
    isStaff: role === 'admin' || role === 'staff',
    isAdmin: role === 'admin',
    isDealer: role === 'dealer',
    refresh: async () => {
      const { data } = await supabase.auth.getSession()
      await load(data.session)
    },
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuth() {
  const v = useContext(Ctx)
  if (!v) throw new Error('AuthProvider missing')
  return v
}

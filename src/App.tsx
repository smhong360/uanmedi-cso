import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './lib/auth'
import { configured, supabase, ROLE_LABEL } from './lib/supabase'
import Login from './pages/Login'
import SetPassword from './pages/SetPassword'
import Home from './pages/Home'
import Company from './pages/Company'
import Partners from './pages/Partners'
import Clients from './pages/Clients'
import Users from './pages/Users'
import Products from './pages/Products'
import Photos from './pages/Photos'
import StatEntry from './pages/StatEntry'
import Missing from './pages/Missing'
import MyStats from './pages/MyStats'
import Audit from './pages/Audit'
import Filtering from './pages/Filtering'
import Boryung from './pages/Boryung'
import MySubmitted from './pages/MySubmitted'
import Settlements, { SettlementDetail } from './pages/Settlements'

interface MenuItem {
  to: string
  label: string
  show: 'all' | 'internal' | 'staff' | 'admin' | 'dealer'
}

const MENU: { group: string; items: MenuItem[] }[] = [
  { group: '', items: [{ to: '/', label: '홈', show: 'all' }] },
  {
    group: '00 기준정보',
    items: [
      { to: '/company', label: '회사정보·사업자등록증', show: 'all' },
      { to: '/partners', label: '담당업체', show: 'internal' },
      { to: '/clients', label: '거래처', show: 'all' },
      { to: '/users', label: '사용자·권한', show: 'admin' },
    ],
  },
  { group: '02 제품리스트', items: [{ to: '/products', label: '제품·요율표', show: 'all' }] },
  { group: '03 필터링', items: [{ to: '/filtering', label: '거래처 필터링', show: 'all' }] },
  {
    group: '04 월별통계',
    items: [
      { to: '/photos', label: '통계 사진', show: 'all' },
      { to: '/entry', label: '통계 입력·검수', show: 'internal' },
      { to: '/my-stats', label: '내 통계', show: 'dealer' },
      { to: '/my-stats', label: '통계 보기 (전체)', show: 'internal' },
      { to: '/missing', label: '마감·미제출처', show: 'all' },
    ],
  },
  {
    group: '05 보령제출',
    items: [
      { to: '/boryung', label: '보령 제출', show: 'internal' },
      { to: '/submitted', label: '보령 제출현황', show: 'all' },
    ],
  },
  {
    group: '06 정산',
    items: [
      { to: '/settlements', label: '정산서', show: 'internal' },
      { to: '/settlements', label: '내 정산서·계산서', show: 'dealer' },
    ],
  },
  { group: '기록', items: [{ to: '/audit', label: '변경 기록', show: 'admin' }] },
]

export default function App() {
  const auth = useAuth()

  if (!configured) {
    return (
      <div className="center-box">
        <h1>(보령)유안메디 CSO</h1>
        <p>데이터베이스 연결 정보가 아직 없습니다. 설치 안내(README)를 따라 .env 를 채워 주세요.</p>
      </div>
    )
  }
  if (auth.loading) return <div className="center-box">불러오는 중…</div>

  // 초대 링크로 들어온 경우 비밀번호부터 정한다
  if (auth.session && window.location.hash.includes('type=invite')) return <SetPassword />
  if (!auth.session) {
    return (
      <Routes>
        <Route path="/set-password" element={<SetPassword />} />
        <Route path="*" element={<Login />} />
      </Routes>
    )
  }
  if (!auth.profile || !auth.profile.active) {
    return (
      <div className="center-box">
        <p>이 계정은 아직 사용 권한이 없습니다. 관리자에게 문의해 주세요.</p>
        <p className="muted">
          {auth.profileError
            ? `오류: ${auth.profileError}`
            : !auth.profile
              ? '권한 정보 없음'
              : '비활성 계정'}
        </p>
        <button onClick={() => supabase.auth.signOut()}>로그아웃</button>
      </div>
    )
  }

  const can = (s: MenuItem['show']) =>
    s === 'all' ||
    (s === 'internal' && !auth.isDealer) ||
    (s === 'staff' && auth.isStaff) ||
    (s === 'admin' && auth.isAdmin) ||
    (s === 'dealer' && auth.isDealer)

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">(보령)유안메디 CSO</div>
        {MENU.map((g) => {
          const items = g.items.filter((i) => can(i.show))
          if (!items.length) return null
          return (
            <div key={g.group} className="nav-group">
              {g.group && <div className="nav-title">{g.group}</div>}
              {items.map((i) => (
                <NavLink key={i.to} to={i.to} end className="nav-link">
                  {i.label}
                </NavLink>
              ))}
            </div>
          )
        })}
        <div className="me">
          <div>{auth.profile.name || auth.profile.email}</div>
          <div className="muted">
            {ROLE_LABEL[auth.profile.role]}
            {auth.myPartners.length > 0 && ` · ${auth.myPartners.map((p) => p.name).join(', ')}`}
          </div>
          <NavLink to="/set-password" className="link" style={{ marginRight: 8 }}>
            비밀번호 변경
          </NavLink>
          <button className="link" onClick={() => supabase.auth.signOut()}>
            로그아웃
          </button>
        </div>
      </aside>
      <main className="content">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/company" element={<Company />} />
          <Route path="/clients" element={<Clients />} />
          <Route path="/products" element={<Products />} />
          <Route path="/photos" element={<Photos />} />
          <Route path="/missing" element={<Missing />} />
          {!auth.isDealer && <Route path="/partners" element={<Partners />} />}
          {!auth.isDealer && <Route path="/entry" element={<StatEntry />} />}
          <Route path="/my-stats" element={<MyStats />} />
          <Route path="/filtering" element={<Filtering />} />
          <Route path="/submitted" element={<MySubmitted />} />
          <Route path="/settlements" element={<Settlements />} />
          <Route path="/settlements/:id" element={<SettlementDetail />} />
          {!auth.isDealer && <Route path="/boryung" element={<Boryung />} />}
          {auth.isAdmin && <Route path="/users" element={<Users />} />}
          {auth.isAdmin && <Route path="/audit" element={<Audit />} />}
          <Route path="/set-password" element={<SetPassword />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  )
}

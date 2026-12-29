import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import {
  Home as HomeIcon, Building2, Users as UsersIcon, Hospital, KeyRound, Pill, ShieldCheck, Camera, PenLine,
  BarChart3, CalendarClock, Upload, ListChecks, Receipt, History, ChevronDown, LogOut, type LucideIcon,
  ClipboardList, Megaphone, TrendingUp, Scale, CheckSquare, Share2,
} from 'lucide-react'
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
import StatManage from './pages/StatManage'
import Notices from './pages/Notices'
import NoticePopup from './components/NoticePopup'
import Audit from './pages/Audit'
import SettlePolicies from './pages/SettlePolicies'
import Filtering from './pages/Filtering'
import Boryung from './pages/Boryung'
import MySubmitted from './pages/MySubmitted'
import Settlements, { SettlementDetail } from './pages/Settlements'
import MarginDashboard from './pages/MarginDashboard'
import BoryungRecon from './pages/BoryungRecon'
import IssuesBoard from './pages/IssuesBoard'
import ShareLinks from './pages/ShareLinks'
import PublicShare from './pages/PublicShare'

interface MenuItem {
  to: string
  label: string
  icon?: LucideIcon
  show: 'all' | 'internal' | 'staff' | 'admin' | 'dealer'
}

const MENU: { group: string; items: MenuItem[] }[] = [
  { group: '', items: [{ to: '/', icon: HomeIcon, label: '홈', show: 'all' }] },
  {
    group: '00 기준정보',
    items: [
      { to: '/company', icon: Building2, label: '유안메디 정보', show: 'all' },
      { to: '/notices', icon: Megaphone, label: '공지·정책·자료실', show: 'all' },
      { to: '/partners', icon: UsersIcon, label: '담당업체·서류/교육', show: 'internal' },
      { to: '/clients', icon: Hospital, label: '거래처 관리', show: 'all' },
      { to: '/issues', icon: CheckSquare, label: '업무·내부이슈', show: 'internal' },
      { to: '/users', icon: KeyRound, label: '사용자·권한', show: 'admin' },
    ],
  },
  { group: '02 제품리스트', items: [{ to: '/products', icon: Pill, label: '제품·요율표', show: 'all' }] },
  { group: '03 필터링', items: [{ to: '/filtering', icon: ShieldCheck, label: '거래처 필터링', show: 'all' }] },
  {
    group: '04 월별통계',
    items: [
      { to: '/photos', icon: Camera, label: '통계 사진·PDF', show: 'all' },
      { to: '/stats', icon: ClipboardList, label: '통계관리', show: 'internal' },
      { to: '/entry', icon: PenLine, label: '통계 입력·검수', show: 'internal' },
      { to: '/my-stats', icon: BarChart3, label: '내 통계', show: 'dealer' },
      { to: '/my-stats', icon: BarChart3, label: '통계 보기 (전체)', show: 'internal' },
      { to: '/missing', icon: CalendarClock, label: '마감·미제출처', show: 'all' },
    ],
  },
  {
    group: '05 보령제출',
    items: [
      { to: '/boryung', icon: Upload, label: '보령 제출', show: 'internal' },
      { to: '/submitted', icon: ListChecks, label: '보령 제출현황', show: 'internal' },
      { to: '/boryung-recon', icon: Scale, label: '보령 정산 대사·수금', show: 'internal' },
    ],
  },
  {
    group: '06 정산',
    items: [
      { to: '/settlements', icon: Receipt, label: '정산서', show: 'internal' },
      { to: '/settlements', icon: Receipt, label: '내 정산서·계산서', show: 'dealer' },
      { to: '/settle-policies', icon: Receipt, label: '정산 정책 (소액처·프로모션)', show: 'internal' },
      { to: '/margin', icon: TrendingUp, label: '마진·손익 대시보드', show: 'admin' },
      { to: '/shares', icon: Share2, label: '외부 공유·임시링크', show: 'internal' },
    ],
  },
  { group: '기록', items: [{ to: '/audit', icon: History, label: '변경 기록', show: 'admin' }] },
]

export default function App() {
  const auth = useAuth()
  const loc = useLocation()

  if (!configured) {
    return (
      <div className="center-box">
        <h1>유안메디 CSO</h1>
        <p>데이터베이스 연결 정보가 아직 없습니다. 설치 안내(README)를 따라 .env 를 채워 주세요.</p>
      </div>
    )
  }

  // 비로그인 임시 공유 링크는 로그인 없이 접근 (보안 RPC로 화이트리스트 항목만 조회)
  if (loc.pathname.startsWith('/share/')) {
    return (
      <Routes>
        <Route path="/share/:token" element={<PublicShare />} />
      </Routes>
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
    <div className="layout-top">
      <header className="topbar">
        <div className="topbar-in">
          <NavLink to="/" className="brand">
            <img className="brand-mark" src="/logo.svg" alt="유안메디" />유안메디 CSO
          </NavLink>
          <nav className="topnav">
            {MENU.map((g) => {
              const items = g.items.filter((i) => can(i.show))
              if (!items.length) return null
              const label = g.group ? g.group.replace(/^\d+\s*/, '') : '홈'
              const active = items.some((i) => (i.to === '/' ? loc.pathname === '/' : loc.pathname.startsWith(i.to)))
              if (items.length === 1)
                return (
                  <NavLink key={label} to={items[0].to} end={items[0].to === '/'} className={`top-link${active ? ' on' : ''}`}>
                    {label}
                  </NavLink>
                )
              return (
                <div key={label} className="top-group" tabIndex={0}>
                  <span className={`top-link${active ? ' on' : ''}`}>
                    {label} <ChevronDown size={14} />
                  </span>
                  <div className="dropdown">
                    {items.map((i) => (
                      <NavLink key={i.to + i.label} to={i.to} end className="drop-link" onClick={() => (document.activeElement as HTMLElement)?.blur()}>
                        {i.icon && <i.icon size={16} strokeWidth={1.8} />}
                        {i.label}
                      </NavLink>
                    ))}
                  </div>
                </div>
              )
            })}
          </nav>
          <div className="top-group me-menu" tabIndex={0}>
            <span className="top-link">
              {auth.profile.name || auth.profile.login_id || auth.profile.email} · {ROLE_LABEL[auth.profile.role]} <ChevronDown size={14} />
            </span>
            <div className="dropdown right">
              {auth.myPartners.length > 0 && <div className="drop-note">{auth.myPartners.map((p) => p.name).join(', ')}</div>}
              <NavLink to="/set-password" className="drop-link">
                <KeyRound size={16} strokeWidth={1.8} />
                비밀번호 변경
              </NavLink>
              <button className="drop-link" onClick={() => supabase.auth.signOut()}>
                <LogOut size={16} strokeWidth={1.8} />
                로그아웃
              </button>
            </div>
          </div>
        </div>
      </header>
      <NoticePopup isDealer={auth.isDealer} />
      <main className="content">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/company" element={<Company />} />
          <Route path="/notices" element={<Notices />} />
          <Route path="/clients" element={<Clients />} />
          <Route path="/products" element={<Products />} />
          <Route path="/photos" element={<Photos />} />
          <Route path="/missing" element={<Missing />} />
          {!auth.isDealer && <Route path="/partners" element={<Partners />} />}
          {!auth.isDealer && <Route path="/entry" element={<StatEntry />} />}
          <Route path="/my-stats" element={<MyStats />} />
          {!auth.isDealer && <Route path="/stats" element={<StatManage />} />}
          <Route path="/filtering" element={<Filtering />} />
          {!auth.isDealer && <Route path="/submitted" element={<MySubmitted />} />}
          {!auth.isDealer && <Route path="/boryung" element={<Boryung />} />}
          {!auth.isDealer && <Route path="/boryung-recon" element={<BoryungRecon />} />}
          {!auth.isDealer && <Route path="/issues" element={<IssuesBoard />} />}
          {!auth.isDealer && <Route path="/shares" element={<ShareLinks />} />}
          <Route path="/settlements" element={<Settlements />} />
          <Route path="/settlements/:id" element={<SettlementDetail />} />
          {auth.isAdmin && <Route path="/margin" element={<MarginDashboard />} />}
          {auth.isAdmin && <Route path="/users" element={<Users />} />}
          {auth.isAdmin && <Route path="/audit" element={<Audit />} />}
          {!auth.isDealer && <Route path="/settle-policies" element={<SettlePolicies />} />}
          <Route path="/set-password" element={<SetPassword />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  )
}

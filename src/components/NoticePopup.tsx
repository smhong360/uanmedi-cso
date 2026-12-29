import { useEffect, useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { isLive, type Notice } from '../pages/Notices'
import NoticeImages from './NoticeImages'

const todayKey = () => new Date().toISOString().slice(0, 10)
const HIDE_KEY = 'notice-list-hide'

/** 팝업 탭: 분류 → 탭 이름. 예전 분류도 가까운 탭으로 */
export const POPUP_TABS = ['일정 공지', '품절·입고', '프로모션', '신규거래 가이드'] as const
const tabOf = (c: string | undefined) => {
  const v = c ?? '공지'
  if (v === '공지') return '일정 공지'
  if (v === '보령 정책' || v === '요율·품목 변경') return '프로모션'
  if (v === '자료실·양식') return '신규거래 가이드'
  return v
}
interface NFile {
  id: string
  notice_id: string
  file_name: string
  storage_path: string
}

/** 접속하면 게시 중인 공지 목록을 띄우고, 분류(일정 공지·품절·프로모션·신규거래 가이드)를 골라 내용을 봐요 */
export default function NoticePopup({ isDealer }: { isDealer: boolean }) {
  const [list, setList] = useState<Notice[]>([])
  const [files, setFiles] = useState<NFile[]>([])
  const [open, setOpen] = useState(() => localStorage.getItem(HIDE_KEY) !== todayKey())
  const [tab, setTab] = useState<string>('')
  const [sel, setSel] = useState<Notice | null>(null)

  useEffect(() => {
    if (!open) return
    void supabase
      .from('notices')
      .select('*')
      .eq('popup', true)
      .is('archived_at', null)
      .order('pinned', { ascending: false })
      .order('start_on', { ascending: false })
      .then(({ data }) => {
        const rows = ((data ?? []) as Notice[]).filter(
          (n) => isLive(n) && (n.audience === 'all' || (isDealer ? n.audience === 'dealer' : n.audience === 'internal')),
        )
        setList(rows)
        if (rows.length) {
          void supabase
            .from('notice_files')
            .select('id, notice_id, file_name, storage_path')
            .in('notice_id', rows.map((r) => r.id))
            .is('archived_at', null)
            .then(({ data: f }) => setFiles((f ?? []) as NFile[]))
        }
      })
  }, [isDealer, open])

  const tabs = useMemo(() => {
    const extra = [...new Set(list.map((n) => tabOf(n.category)))].filter((t) => !(POPUP_TABS as readonly string[]).includes(t))
    return [...POPUP_TABS, ...extra].map((t) => ({ t, n: list.filter((x) => tabOf(x.category) === t).length }))
  }, [list])
  const curTab = tab || tabs.find((x) => x.n)?.t || POPUP_TABS[0]
  const shown = list.filter((n) => tabOf(n.category) === curTab)

  if (!open || !list.length) return null
  const close = () => setOpen(false)
  return (
    <div className="cf-modal-bg notice-pop-bg">
      <div className="notice-pop notice-pop-list" role="dialog" aria-label="공지">
        <div className="notice-pop-head">
          <span>공지 · 안내 {list.length}건</span>
          <button className="link" onClick={close} aria-label="닫기">
            <X size={18} />
          </button>
        </div>
        <div className="notice-tabs">
          {tabs.map(({ t, n }) => (
            <button
              key={t}
              className={`notice-tab${t === curTab ? ' on' : ''}`}
              onClick={() => {
                setTab(t)
                setSel(null)
              }}
            >
              {t}
              {n > 0 && <span className="notice-tab-n">{n}</span>}
            </button>
          ))}
        </div>
        <div className="notice-pop-body">
          {sel ? (
            <>
              <button className="link small" onClick={() => setSel(null)}>
                ← 목록으로
              </button>
              <h2 style={{ marginTop: 8 }}>{sel.title}</h2>
              <div className="muted small">
                {sel.start_on}
                {sel.end_on ? ` ~ ${sel.end_on}` : ''}
              </div>
              <div className="notice-body">{sel.body}</div>
              <NoticeImages files={files.filter((f) => f.notice_id === sel.id)} />
            </>
          ) : shown.length === 0 ? (
            <div className="muted" style={{ padding: '24px 0' }}>
              {curTab}에 게시 중인 글이 없어요.
            </div>
          ) : (
            <ul className="notice-list">
              {shown.map((n) => (
                <li key={n.id}>
                  <button className="notice-list-item" onClick={() => setSel(n)}>
                    <span className="notice-list-title">
                      {n.pinned && <span className="badge blue">고정</span>} {n.title}
                    </span>
                    <span className="muted small">{n.start_on}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="notice-pop-foot">
          <label className="row muted">
            <input
              type="checkbox"
              onChange={(e) => {
                if (e.target.checked) {
                  localStorage.setItem(HIDE_KEY, todayKey())
                  close()
                }
              }}
            />
            오늘 하루 보지 않기
          </label>
          <button onClick={close}>닫기</button>
        </div>
      </div>
    </div>
  )
}

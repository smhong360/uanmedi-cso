import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { isLive, type Notice } from '../pages/Notices'

const todayKey = () => new Date().toISOString().slice(0, 10)
const hidden = (id: string) => localStorage.getItem(`notice-hide-${id}`) === todayKey()

/** 로그인하면 게시 중인 팝업 공지를 하나씩 보여줘요. '오늘 하루 보지 않기' 가능 */
export default function NoticePopup({ isDealer }: { isDealer: boolean }) {
  const [list, setList] = useState<Notice[]>([])
  const [i, setI] = useState(0)

  useEffect(() => {
    void supabase
      .from('notices')
      .select('*')
      .eq('popup', true)
      .is('archived_at', null)
      .order('start_on', { ascending: false })
      .then(({ data }) => {
        const rows = ((data ?? []) as Notice[]).filter(
          (n) => isLive(n) && !hidden(n.id) && (n.audience === 'all' || (isDealer ? n.audience === 'dealer' : n.audience === 'internal')),
        )
        setList(rows)
      })
  }, [isDealer])

  const n = list[i]
  if (!n) return null
  const next = () => setI(i + 1)
  return (
    <div className="cf-modal-bg notice-pop-bg">
      <div className="notice-pop" role="dialog" aria-label="공지">
        <div className="notice-pop-head">
          <span>
            공지 {list.length > 1 ? `${i + 1}/${list.length}` : ''}
          </span>
          <button className="link" onClick={next} aria-label="닫기">
            <X size={18} />
          </button>
        </div>
        <div className="notice-pop-body">
          <h2>{n.title}</h2>
          <div className="muted small">
            {n.start_on}
            {n.end_on ? ` ~ ${n.end_on}` : ''}
          </div>
          <div className="notice-body">{n.body}</div>
        </div>
        <div className="notice-pop-foot">
          <label className="row muted">
            <input
              type="checkbox"
              onChange={(e) => {
                if (e.target.checked) {
                  localStorage.setItem(`notice-hide-${n.id}`, todayKey())
                  next()
                }
              }}
            />
            오늘 하루 보지 않기
          </label>
          <button onClick={next}>{i + 1 < list.length ? '다음' : '닫기'}</button>
        </div>
      </div>
    </div>
  )
}

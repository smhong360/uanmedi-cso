import { useEffect, useRef, useState } from 'react'
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react'

type View = 'day' | 'month' | 'year'

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`
const todayIso = () => {
  const t = new Date()
  return iso(t.getFullYear(), t.getMonth(), t.getDate())
}

/** 직접 입력한 글자를 날짜로 바꿔요: 2025-09-03, 2025/9/3, 20250903, 2025.09 등 */
function parse(text: string, month: boolean): string | null {
  const d = text.replace(/\s/g, '').match(/^(\d{4})[-./]?(\d{1,2})(?:[-./]?(\d{1,2}))?$/)
  if (!d) return null
  const y = +d[1]
  const m = +d[2]
  const day = month ? 1 : d[3] ? +d[3] : 1
  if (m < 1 || m > 12 || day < 1 || day > new Date(y, m, 0).getDate()) return null
  return iso(y, m - 1, day)
}

const show = (v: string | null | undefined, month: boolean) =>
  v ? (month ? v.slice(0, 7).replace('-', '/') : v.slice(0, 10)) : ''

/**
 * 보령 프로그램처럼 고르는 날짜 칸.
 * 위쪽 제목(년/월)을 누르면 한 단계씩 넓게 보여요: 일 → 월 → 년.
 */
export default function DatePicker({
  value,
  onChange,
  month = false,
  readOnly = false,
  placeholder,
}: {
  value: string | null | undefined
  onChange: (v: string | null) => void
  month?: boolean
  readOnly?: boolean
  placeholder?: string
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(show(value, month))
  const base = value ?? todayIso()
  const [y, setY] = useState(+base.slice(0, 4))
  const [m, setM] = useState(+base.slice(5, 7) - 1)
  const [view, setView] = useState<View>(month ? 'month' : 'day')
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 })

  useEffect(() => setText(show(value, month)), [value, month])

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    // 수정 창 안에서 스크롤하면 떠 있는 달력은 닫아요
    const scroll = (e: Event) => {
      if (!(e.target instanceof Node && box.current?.contains(e.target))) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    window.addEventListener('keydown', esc, true)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', scroll)
    return () => {
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', scroll)
      document.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', esc, true)
    }
  }, [open])

  const openPicker = () => {
    if (readOnly) return
    const b = value ?? todayIso()
    setY(+b.slice(0, 4))
    setM(+b.slice(5, 7) - 1)
    setView(month ? 'month' : 'day')
    // 수정 창 밖으로 잘리지 않게 화면 기준으로 띄워요
    const r = box.current!.getBoundingClientRect()
    const W = 266
    const H = month ? 250 : 320
    const left = Math.max(8, Math.min(r.left, window.innerWidth - W - 8))
    const top = r.bottom + 4 + H > window.innerHeight && r.top - 4 - H > 0 ? r.top - 4 - H : r.bottom + 4
    setPos({ top, left })
    setOpen(true)
  }

  const pick = (v: string | null) => {
    onChange(v)
    setOpen(false)
  }

  const commitText = () => {
    if (!text.trim()) return onChange(null)
    const v = parse(text, month)
    if (v) onChange(v)
    else setText(show(value, month))
  }

  const today = todayIso()
  const selY = value ? +value.slice(0, 4) : -1
  const selM = value ? +value.slice(5, 7) - 1 : -1
  const selD = value ? +value.slice(8, 10) : -1
  const startYear = Math.floor(y / 12) * 12

  const step = (dir: number) => {
    if (view === 'day') {
      const nm = m + dir
      setY(y + Math.floor(nm / 12))
      setM(((nm % 12) + 12) % 12)
    } else if (view === 'month') setY(y + dir)
    else setY(y + dir * 12)
  }

  const title =
    view === 'day' ? `${y}년 ${m + 1}월` : view === 'month' ? `${y}년` : `${startYear} ~ ${startYear + 11}`

  let cells: React.ReactNode
  if (view === 'year') {
    cells = (
      <div className="dp-grid four">
        {Array.from({ length: 12 }, (_, i) => startYear + i).map((yy) => (
          <button
            type="button"
            key={yy}
            className={`dp-cell${yy === selY ? ' on' : ''}${yy === +today.slice(0, 4) ? ' now' : ''}`}
            onClick={() => {
              setY(yy)
              setView('month')
            }}
          >
            {yy}
          </button>
        ))}
      </div>
    )
  } else if (view === 'month') {
    cells = (
      <div className="dp-grid four">
        {Array.from({ length: 12 }, (_, i) => i).map((mm) => (
          <button
            type="button"
            key={mm}
            className={`dp-cell${y === selY && mm === selM ? ' on' : ''}${
              iso(y, mm, 1).slice(0, 7) === today.slice(0, 7) ? ' now' : ''
            }`}
            onClick={() => {
              if (month) pick(iso(y, mm, 1))
              else {
                setM(mm)
                setView('day')
              }
            }}
          >
            {mm + 1}월
          </button>
        ))}
      </div>
    )
  } else {
    const first = new Date(y, m, 1).getDay()
    const days = new Date(y, m + 1, 0).getDate()
    cells = (
      <div className="dp-grid seven">
        {['일', '월', '화', '수', '목', '금', '토'].map((w, i) => (
          <span key={w} className={`dp-week${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}`}>
            {w}
          </span>
        ))}
        {Array.from({ length: first }, (_, i) => (
          <span key={`e${i}`} />
        ))}
        {Array.from({ length: days }, (_, i) => i + 1).map((d) => {
          const wd = (first + d - 1) % 7
          return (
            <button
              type="button"
              key={d}
              className={`dp-cell day${y === selY && m === selM && d === selD ? ' on' : ''}${
                iso(y, m, d) === today ? ' now' : ''
              }${wd === 0 ? ' sun' : wd === 6 ? ' sat' : ''}`}
              onClick={() => pick(iso(y, m, d))}
            >
              {d}
            </button>
          )
        })}
      </div>
    )
  }

  return (
    <div className="dp" ref={box}>
      <div className="dp-input">
        <input
          readOnly={readOnly}
          placeholder={placeholder ?? (month ? 'YYYY/MM' : 'YYYY-MM-DD')}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commitText}
          onKeyDown={(e) => e.key === 'Enter' && commitText()}
          onClick={() => !text && openPicker()}
        />
        {!readOnly && (
          <button type="button" className="dp-btn" onClick={() => (open ? setOpen(false) : openPicker())} title="날짜 고르기">
            <Calendar size={15} />
          </button>
        )}
      </div>
      {open && (
        <div className="dp-pop" style={{ top: pos.top, left: pos.left }}>
          <div className="dp-head">
            <button type="button" className="dp-nav" onClick={() => step(-1)} aria-label="이전">
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              className="dp-title"
              disabled={view === 'year'}
              onClick={() => setView(view === 'day' ? 'month' : 'year')}
              title={view === 'year' ? '' : '눌러서 넓게 보기'}
            >
              {title}
            </button>
            <button type="button" className="dp-nav" onClick={() => step(1)} aria-label="다음">
              <ChevronRight size={16} />
            </button>
          </div>
          {cells}
          <div className="dp-foot">
            <button type="button" className="dp-link" onClick={() => pick(month ? today.slice(0, 8) + '01' : today)}>
              오늘: {today}
            </button>
            {value && (
              <button type="button" className="dp-link muted" onClick={() => pick(null)}>
                지우기
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { Filter, X } from 'lucide-react'

/** 엑셀처럼 열 제목의 깔때기를 눌러 값 고르기 + 텍스트 조건으로 거르는 필터 */
export type TextOp = 'eq' | 'ne' | 'starts' | 'ends' | 'contains' | 'not'
export interface ColFilter {
  values: Set<string> | null // null = 모두 선택
  op?: TextOp
  text?: string
}

export const BLANK = '(공백)'
export const OPS: { v: TextOp; label: string }[] = [
  { v: 'contains', label: '포함' },
  { v: 'not', label: '포함 안 함' },
  { v: 'eq', label: '같음' },
  { v: 'ne', label: '같지 않음' },
  { v: 'starts', label: '(으)로 시작' },
  { v: 'ends', label: '(으)로 끝남' },
]

export function passes(f: ColFilter | undefined, raw: string): boolean {
  if (!f) return true
  const v = raw.trim()
  if (f.values && !f.values.has(v || BLANK)) return false
  if (f.op && f.text) {
    const a = v.toLowerCase()
    const b = f.text.trim().toLowerCase()
    const ok =
      f.op === 'eq' ? a === b
      : f.op === 'ne' ? a !== b
      : f.op === 'starts' ? a.startsWith(b)
      : f.op === 'ends' ? a.endsWith(b)
      : f.op === 'contains' ? a.includes(b)
      : !a.includes(b)
    if (!ok) return false
  }
  return true
}

export const isActive = (f?: ColFilter) => !!f && (f.values !== null || !!(f.op && f.text))

export default function ColumnFilter({
  title,
  values,
  filter,
  onChange,
}: {
  title: string
  values: string[] // 이 열에 있는 값들 (다른 필터 적용 전)
  filter: ColFilter | undefined
  onChange: (f: ColFilter | undefined) => void
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ top: 0, left: 0 })
  const [search, setSearch] = useState('')
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [op, setOp] = useState<TextOp>('contains')
  const [text, setText] = useState('')
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)

  const all = useMemo(() => {
    const s = new Set(values.map((v) => v.trim() || BLANK))
    return [...s].sort((a, b) => (a === BLANK ? 1 : b === BLANK ? -1 : a.localeCompare(b, 'ko', { numeric: true })))
  }, [values])
  const shown = all.filter((v) => !search || v.toLowerCase().includes(search.toLowerCase()))

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      const t = e.target as Node
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', close)
    window.addEventListener('keydown', esc, true)
    return () => {
      document.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', esc, true)
    }
  }, [open])

  function openPop(e: React.MouseEvent) {
    e.stopPropagation()
    const r = btn.current!.getBoundingClientRect()
    const W = 260
    setPos({ top: Math.min(r.bottom + 4, window.innerHeight - 420), left: Math.max(8, Math.min(r.left - 8, window.innerWidth - W - 8)) })
    setChecked(new Set(filter?.values ?? all))
    setOp(filter?.op ?? 'contains')
    setText(filter?.text ?? '')
    setSearch('')
    setOpen(true)
  }

  function apply() {
    // 검색어가 있으면 엑셀처럼 '검색된 항목 중 체크된 것'만 남겨요
    let sel = checked
    if (search) sel = new Set(shown.filter((v) => checked.has(v)))
    const values = sel.size === all.length ? null : sel
    const next: ColFilter = { values, op: text ? op : undefined, text: text || undefined }
    onChange(isActive(next) ? next : undefined)
    setOpen(false)
  }

  const allShownChecked = shown.length > 0 && shown.every((v) => checked.has(v))
  const active = isActive(filter)

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`cf-btn${active ? ' on' : ''}`}
        onClick={openPop}
        title={`${title} 필터`}
        aria-label={`${title} 필터`}
      >
        <Filter size={11} />
      </button>
      {open && (
        <div className="cf-pop" ref={pop} style={{ top: pos.top, left: pos.left }} onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="cf-clear"
            disabled={!active}
            onClick={() => {
              onChange(undefined)
              setOpen(false)
            }}
          >
            <X size={13} /> "{title}"에서 필터 지우기
          </button>
          <div className="cf-text">
            <span>텍스트 필터</span>
            <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
              <select value={op} onChange={(e) => setOp(e.target.value as TextOp)}>
                {OPS.map((o) => (
                  <option key={o.v} value={o.v}>
                    {o.label}
                  </option>
                ))}
              </select>
              <input value={text} placeholder="글자" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && apply()} />
            </div>
          </div>
          <input className="cf-search" placeholder="검색" value={search} onChange={(e) => setSearch(e.target.value)} autoFocus />
          <div className="cf-list">
            <label>
              <input
                type="checkbox"
                checked={allShownChecked}
                onChange={(e) => {
                  const n = new Set(checked)
                  shown.forEach((v) => (e.target.checked ? n.add(v) : n.delete(v)))
                  setChecked(n)
                }}
              />
              ({search ? '검색 결과 모두 선택' : '모두 선택'})
            </label>
            {shown.map((v) => (
              <label key={v}>
                <input
                  type="checkbox"
                  checked={checked.has(v)}
                  onChange={(e) => {
                    const n = new Set(checked)
                    if (e.target.checked) n.add(v)
                    else n.delete(v)
                    setChecked(n)
                  }}
                />
                {v}
              </label>
            ))}
            {shown.length === 0 && <span className="muted">없음</span>}
          </div>
          <div className="row cf-foot">
            <button type="button" onClick={apply}>
              확인
            </button>
            <button type="button" className="secondary" onClick={() => setOpen(false)}>
              취소
            </button>
          </div>
        </div>
      )}
    </>
  )
}

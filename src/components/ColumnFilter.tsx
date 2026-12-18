import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Filter, X, ArrowUpAZ, ArrowDownZA } from 'lucide-react'

/** 엑셀처럼 열 제목의 깔때기를 눌러 값 고르기 + 텍스트 조건으로 거르는 필터 */
export type TextOp = 'eq' | 'ne' | 'gt' | 'ge' | 'lt' | 'le' | 'starts' | 'ends' | 'contains' | 'not'
export interface Cond {
  op: TextOp
  text: string
}
export interface ColFilter {
  values: Set<string> | null // null = 모두 선택
  c1?: Cond
  c2?: Cond
  join?: 'and' | 'or'
}

export const BLANK = '(공백)'
// 엑셀 '사용자 지정 자동 필터'와 같은 조건들
export const OPS: { v: TextOp; label: string }[] = [
  { v: 'eq', label: '같음' },
  { v: 'ne', label: '같지 않음' },
  { v: 'gt', label: '보다 큼' },
  { v: 'ge', label: '보다 크거나 같음' },
  { v: 'lt', label: '보다 작음' },
  { v: 'le', label: '보다 작거나 같음' },
  { v: 'starts', label: '시작 문자' },
  { v: 'ends', label: '끝 문자' },
  { v: 'contains', label: '포함' },
  { v: 'not', label: '포함하지 않음' },
]

const coll = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' })
export const cmp = (a: string, b: string) => {
  const x = Number(a.replace(/,/g, ''))
  const y = Number(b.replace(/,/g, ''))
  if (a !== '' && b !== '' && !isNaN(x) && !isNaN(y)) return x - y
  return coll.compare(a, b)
}

// ? = 한 글자, * = 여러 글자 (엑셀과 같음)
const wild = (pat: string, whole: boolean, start = true, end = true) => {
  const body = pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp((whole || start ? '^' : '') + body + (whole || end ? '$' : ''), 'i')
}

function test(c: Cond, v: string): boolean {
  const t = c.text.trim()
  if (!t) return true
  switch (c.op) {
    case 'eq':
      return wild(t, true).test(v)
    case 'ne':
      return !wild(t, true).test(v)
    case 'gt':
      return cmp(v, t) > 0
    case 'ge':
      return cmp(v, t) >= 0
    case 'lt':
      return v !== '' && cmp(v, t) < 0
    case 'le':
      return v !== '' && cmp(v, t) <= 0
    case 'starts':
      return wild(t, false, true, false).test(v)
    case 'ends':
      return wild(t, false, false, true).test(v)
    case 'contains':
      return wild(t, false, false, false).test(v)
    case 'not':
      return !wild(t, false, false, false).test(v)
  }
}

const condOn = (c?: Cond) => !!c && !!c.text.trim()

export function passes(f: ColFilter | undefined, raw: string): boolean {
  if (!f) return true
  const v = raw.trim()
  if (f.values && !f.values.has(v || BLANK)) return false
  const a = condOn(f.c1)
  const b = condOn(f.c2)
  if (a && b) return f.join === 'or' ? test(f.c1!, v) || test(f.c2!, v) : test(f.c1!, v) && test(f.c2!, v)
  if (a) return test(f.c1!, v)
  if (b) return test(f.c2!, v)
  return true
}

export const isActive = (f?: ColFilter) => !!f && (f.values !== null || condOn(f.c1) || condOn(f.c2))
export type SortDir = 'asc' | 'desc' | null

export default function ColumnFilter({
  title,
  values,
  filter,
  onChange,
  sort,
  onSort,
}: {
  title: string
  values: string[] // 이 열에 있는 값들 (다른 필터 적용 전)
  filter: ColFilter | undefined
  onChange: (f: ColFilter | undefined) => void
  sort: SortDir
  onSort: (d: SortDir) => void
}) {
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState(false)
  const [pos, setPos] = useState({ top: 0, left: 0 })
  const [search, setSearch] = useState('')
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [c1, setC1] = useState<Cond>({ op: 'eq', text: '' })
  const [c2, setC2] = useState<Cond>({ op: 'eq', text: '' })
  const [join, setJoin] = useState<'and' | 'or'>('and')
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const dlg = useRef<HTMLDivElement>(null)

  const all = useMemo(() => {
    const s = new Set(values.map((v) => v.trim() || BLANK))
    return [...s].sort((a, b) => (a === BLANK ? 1 : b === BLANK ? -1 : cmp(a, b)))
  }, [values])
  const shown = all.filter((v) => !search || v.toLowerCase().includes(search.toLowerCase()))

  useEffect(() => {
    if (!open && !custom) return
    const close = (e: MouseEvent) => {
      const t = e.target as Node
      if (custom) return // 사용자 지정 창은 확인/취소로만 닫아요
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        if (custom) setCustom(false)
        else setOpen(false)
      }
    }
    document.addEventListener('mousedown', close)
    window.addEventListener('keydown', esc, true)
    return () => {
      document.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', esc, true)
    }
  }, [open, custom])

  function openPop(e: React.MouseEvent) {
    e.stopPropagation()
    const r = btn.current!.getBoundingClientRect()
    const W = 260
    setPos({ top: Math.min(r.bottom + 4, window.innerHeight - 440), left: Math.max(8, Math.min(r.left - 8, window.innerWidth - W - 8)) })
    setChecked(new Set(filter?.values ?? all))
    setSearch('')
    setOpen(true)
  }

  function applyValues() {
    // 검색어가 있으면 엑셀처럼 '검색된 항목 중 체크된 것'만 남겨요
    let sel = checked
    if (search) sel = new Set(shown.filter((v) => checked.has(v)))
    const next: ColFilter = { ...filter, values: sel.size === all.length ? null : sel }
    onChange(isActive(next) ? next : undefined)
    setOpen(false)
  }

  function openCustom() {
    setC1(filter?.c1 ?? { op: 'eq', text: '' })
    setC2(filter?.c2 ?? { op: 'eq', text: '' })
    setJoin(filter?.join ?? 'and')
    setOpen(false)
    setCustom(true)
  }

  function applyCustom() {
    const next: ColFilter = { values: filter?.values ?? null, c1, c2, join }
    onChange(isActive(next) ? next : undefined)
    setCustom(false)
  }

  const allShownChecked = shown.length > 0 && shown.every((v) => checked.has(v))
  const active = isActive(filter)
  const listId = `cf-${title}`
  const condRow = (c: Cond, set: (c: Cond) => void) => (
    <div className="cf-cond">
      <select value={c.op} onChange={(e) => set({ ...c, op: e.target.value as TextOp })}>
        {OPS.map((o) => (
          <option key={o.v} value={o.v}>
            {o.label}
          </option>
        ))}
      </select>
      <input list={listId} value={c.text} onChange={(e) => set({ ...c, text: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && applyCustom()} />
    </div>
  )

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`cf-btn${active ? ' on' : ''}`}
        onClick={openPop}
        title={`${title} 필터·정렬`}
        aria-label={`${title} 필터`}
      >
        <Filter size={11} />
      </button>
      {open &&
        createPortal(
        <div className="cf-pop" ref={pop} style={{ top: pos.top, left: pos.left }} onClick={(e) => e.stopPropagation()}>
          <button type="button" className={`cf-item${sort === 'asc' ? ' sel' : ''}`} onClick={() => { onSort(sort === 'asc' ? null : 'asc'); setOpen(false) }}>
            <ArrowUpAZ size={14} /> 오름차순 정렬
          </button>
          <button type="button" className={`cf-item${sort === 'desc' ? ' sel' : ''}`} onClick={() => { onSort(sort === 'desc' ? null : 'desc'); setOpen(false) }}>
            <ArrowDownZA size={14} /> 내림차순 정렬
          </button>
          <div className="cf-sep" />
          <button
            type="button"
            className="cf-item"
            disabled={!active}
            onClick={() => {
              onChange(undefined)
              setOpen(false)
            }}
          >
            <X size={14} /> "{title}"에서 필터 지우기
          </button>
          <button type="button" className={`cf-item${filter?.c1?.text || filter?.c2?.text ? ' sel' : ''}`} onClick={openCustom}>
            <Filter size={13} /> 사용자 지정 필터…
          </button>
          <div className="cf-sep" />
          <input className="cf-search" placeholder="검색" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && applyValues()} autoFocus />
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
            <button type="button" onClick={applyValues}>
              확인
            </button>
            <button type="button" className="secondary" onClick={() => setOpen(false)}>
              취소
            </button>
          </div>
        </div>,
          document.body,
        )}
      {custom &&
        createPortal(
        <div className="cf-modal-bg" onClick={(e) => e.stopPropagation()}>
          <div className="cf-modal" ref={dlg} role="dialog" aria-label="사용자 지정 자동 필터">
            <div className="cf-modal-head">
              <b>사용자 지정 자동 필터</b>
              <button type="button" className="link" onClick={() => setCustom(false)} aria-label="닫기">
                <X size={16} />
              </button>
            </div>
            <div className="cf-modal-body">
              <div className="muted small">행 표시 위치:</div>
              <fieldset>
                <legend>{title}</legend>
                {condRow(c1, setC1)}
                <div className="cf-join">
                  <label>
                    <input type="radio" checked={join === 'and'} onChange={() => setJoin('and')} /> 및(A)
                  </label>
                  <label>
                    <input type="radio" checked={join === 'or'} onChange={() => setJoin('or')} /> 또는(O)
                  </label>
                </div>
                {condRow(c2, setC2)}
              </fieldset>
              <datalist id={listId}>
                {all.filter((v) => v !== BLANK).map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
              <div className="cf-hint">
                단일 문자를 나타내려면 ? 사용
                <br />
                일련의 문자를 나타내려면 * 사용
              </div>
            </div>
            <div className="row cf-foot">
              <button type="button" onClick={applyCustom}>
                확인
              </button>
              <button type="button" className="secondary" onClick={() => setCustom(false)}>
                취소
              </button>
            </div>
          </div>
        </div>,
          document.body,
        )}
    </>
  )
}

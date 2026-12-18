import { useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'

interface Props {
  options: { value: string; label: string }[]
  value: string[]
  onChange: (v: string[]) => void
  placeholder?: string
  /** 목록 맨 위에 '전체 선택' 버튼 */
  allOption?: boolean
}

/** 검색해서 여러 개 고르기. 고른 항목은 칩으로 보이고 X 로 뺀다. */
export default function MultiSelect({ options, value, onChange, placeholder = '검색해서 추가', allOption = false }: Props) {
  const allOn = options.length > 0 && options.every((o) => value.includes(o.value))
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const label = useMemo(() => new Map(options.map((o) => [o.value, o.label])), [options])
  const list = options.filter((o) => !value.includes(o.value) && (!q || o.label.toLowerCase().includes(q.toLowerCase())))

  function add(v: string) {
    onChange([...value, v])
    setQ('')
  }

  return (
    <div
      className="ms"
      ref={box}
      onBlur={(e) => {
        if (!box.current?.contains(e.relatedTarget as Node)) setOpen(false)
      }}
    >
      <div className="ms-box" onClick={() => setOpen(true)}>
        {allOption && allOn ? (
          <span className="ms-chip all">
            전체 ({options.length}곳)
            <button type="button" aria-label="전체 해제" onClick={() => onChange([])}>
              <X size={12} />
            </button>
          </span>
        ) : null}
        {!(allOption && allOn) && value.map((v) => (
          <span key={v} className="ms-chip">
            {label.get(v) ?? v}
            <button type="button" aria-label="빼기" onClick={() => onChange(value.filter((x) => x !== v))}>
              <X size={12} />
            </button>
          </span>
        ))}
        <input
          value={q}
          placeholder={value.length ? '' : placeholder}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQ(e.target.value)
            setOpen(true)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              if (list[0]) add(list[0].value)
            }
            if (e.key === 'Backspace' && !q && value.length) onChange(value.slice(0, -1))
          }}
        />
      </div>
      {open && (
        <div className="ms-list">
          {allOption && !q && (
            <button
              type="button"
              className="ms-item ms-all"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onChange(allOn ? [] : options.map((o) => o.value))}
            >
              {allOn ? '전체 해제' : `전체 선택 (${options.length}곳)`}
            </button>
          )}
          {list.length === 0 && <div className="ms-empty">{q ? '맞는 항목이 없어요' : '모두 골랐어요'}</div>}
          {list.map((o) => (
            <button type="button" key={o.value} className="ms-item" onMouseDown={(e) => e.preventDefault()} onClick={() => add(o.value)}>
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

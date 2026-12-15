import { useState, type ReactNode } from 'react'

export interface Col<T> {
  key: keyof T & string
  label: string
  type?: 'text' | 'date' | 'number' | 'select' | 'bool'
  options?: { value: string; label: string }[]
  /** 목록에서 보여줄 값 (없으면 원래 값) */
  render?: (row: T) => ReactNode
  hideInList?: boolean
  required?: boolean
}

interface Props<T extends { id?: string; archived_at?: string | null }> {
  cols: Col<T>[]
  rows: T[]
  editable: boolean
  blank: () => Partial<T>
  onSave: (row: Partial<T>, isNew: boolean) => Promise<string | null> // 오류 문구 또는 null
  onArchive?: (row: T, archive: boolean) => Promise<string | null>
  addLabel?: string
}

/** 목록 + 행 편집. 삭제 버튼은 없고 '보관'만 있다. */
export default function RecordTable<T extends { id?: string; archived_at?: string | null }>(p: Props<T>) {
  const [editing, setEditing] = useState<Partial<T> | null>(null)
  const [isNew, setIsNew] = useState(false)
  const [err, setErr] = useState('')
  const [showArchived, setShowArchived] = useState(false)

  const rows = showArchived ? p.rows : p.rows.filter((r) => !r.archived_at)
  const listCols = p.cols.filter((c) => !c.hideInList)

  async function save() {
    if (!editing) return
    for (const c of p.cols) {
      if (c.required && !editing[c.key]) return setErr(`${c.label}을(를) 입력해 주세요.`)
    }
    const e = await p.onSave(editing, isNew)
    if (e) return setErr(e)
    setEditing(null)
    setErr('')
  }

  return (
    <div>
      <div className="row" style={{ marginBottom: 8 }}>
        {p.editable && (
          <button
            onClick={() => {
              setEditing(p.blank())
              setIsNew(true)
            }}
          >
            {p.addLabel ?? '추가'}
          </button>
        )}
        <label className="row">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          보관된 항목도 보기
        </label>
        <span className="muted">{rows.length}건</span>
      </div>

      {editing && (
        <div className="card">
          <div className="grid2">
            {p.cols.map((c) => (
              <FieldEdit key={c.key} col={c} value={editing[c.key]} onChange={(v) => setEditing({ ...editing, [c.key]: v })} />
            ))}
          </div>
          {err && <div className="msg error">{err}</div>}
          <div className="row" style={{ marginTop: 12 }}>
            <button onClick={save}>저장</button>
            <button className="secondary" onClick={() => setEditing(null)}>
              취소
            </button>
          </div>
        </div>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {listCols.map((c) => (
                <th key={c.key}>{c.label}</th>
              ))}
              {p.editable && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id ?? i} className={r.archived_at ? 'archived' : ''}>
                {listCols.map((c) => (
                  <td key={c.key}>{c.render ? c.render(r) : fmt(r[c.key], c)}</td>
                ))}
                {p.editable && (
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button
                      className="link"
                      onClick={() => {
                        setEditing({ ...r })
                        setIsNew(false)
                      }}
                    >
                      수정
                    </button>
                    {p.onArchive && (
                      <>
                        {' · '}
                        <button
                          className="link"
                          onClick={async () => {
                            const e = await p.onArchive!(r, !r.archived_at)
                            if (e) setErr(e)
                          }}
                        >
                          {r.archived_at ? '복원' : '보관'}
                        </button>
                      </>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function fmt<T>(v: T[keyof T], c: Col<T>): ReactNode {
  if (v == null || v === '') return ''
  if (c.type === 'bool') return v ? 'Y' : ''
  if (c.type === 'select') return c.options?.find((o) => o.value === v)?.label ?? String(v)
  if (c.type === 'number') return Number(v).toLocaleString('ko-KR')
  return String(v)
}

function FieldEdit<T>({ col, value, onChange }: { col: Col<T>; value: unknown; onChange: (v: unknown) => void }) {
  let input: ReactNode
  if (col.type === 'select') {
    input = (
      <select value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">선택</option>
        {col.options?.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    )
  } else if (col.type === 'bool') {
    input = <input type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />
  } else {
    input = (
      <input
        type={col.type === 'date' ? 'date' : col.type === 'number' ? 'number' : 'text'}
        value={(value as string | number | null) ?? ''}
        onChange={(e) =>
          onChange(e.target.value === '' ? null : col.type === 'number' ? Number(e.target.value) : e.target.value)
        }
      />
    )
  }
  return (
    <>
      <span className="muted">
        {col.label}
        {col.required && ' *'}
      </span>
      {input}
    </>
  )
}

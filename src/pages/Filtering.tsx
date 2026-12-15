import { useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, errText } from '../lib/supabase'
import { useLoad, q, loadPartners, safeKey } from '../lib/data'

export const RESULTS = ['검토중', '거래가능', '거래가능(일부 품목 불가)', '중복처-EDI 제출처 우선', '불가'] as const
const SOURCES = ['보령 파일', '카톡', '전화', '기타'] as const

export interface Reply {
  id: string
  version: string
  asked_on: string | null
  replied_on: string | null
  kind: string | null
  client_name: string
  biz_no: string
  client_id: string | null
  client_code?: string | null
  partner_id?: string | null
  result: string
  blocked_items: string | null
  base_amount: number | null
  boryung_note: string | null
  source: string
  archived_at: string | null
}

export function resultClass(r: string | undefined) {
  if (!r) return 'badge'
  if (r === '거래가능') return 'badge good'
  if (r === '불가') return 'badge bad'
  return 'badge warn'
}

/** 회신일 → 회신버전 vYY.MM.DD */
function versionFor(date: string) {
  return date ? `v${date.slice(2, 4)}.${date.slice(5, 7)}.${date.slice(8, 10)}` : ''
}

const today = () => new Date().toISOString().slice(0, 10)

export default function Filtering() {
  const { isStaff, isDealer } = useAuth()
  const [tab, setTab] = useState<'latest' | 'history' | 'add'>('latest')
  const [search, setSearch] = useState('')
  const [resultFilter, setResultFilter] = useState('')
  const [partnerFilter, setPartnerFilter] = useState('')

  const latest = useLoad(() => q<Reply[]>(supabase.from('filtering_latest').select('*').order('client_name')), [])
  const history = useLoad(
    () =>
      q<Reply[]>(
        supabase.from('filtering_replies').select('*').order('version', { ascending: false }).order('client_name'),
      ),
    [],
  )
  const partners = useLoad(() => loadPartners(true), [])
  const pname = useMemo(() => new Map((partners.data ?? []).map((p) => [p.id, p.name])), [partners.data])

  const match = (r: Reply) =>
    (!search || r.client_name.includes(search) || r.biz_no.includes(search)) &&
    (!resultFilter || r.result === resultFilter) &&
    (!partnerFilter || r.partner_id === partnerFilter)

  async function archive(r: Reply, on: boolean) {
    const res = await supabase
      .from('filtering_replies')
      .update({ archived_at: on ? new Date().toISOString() : null })
      .eq('id', r.id)
    if (res.error) return alertErr(res.error)
    await Promise.all([latest.reload(), history.reload()])
  }

  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of latest.data ?? []) m.set(r.result, (m.get(r.result) ?? 0) + 1)
    return m
  }, [latest.data])

  return (
    <div>
      <h1>거래처 필터링</h1>
      <p className="muted">
        보령 회신은 거래처별로 쌓아 두고, 가장 최근 회신버전을 그 거래처의 현재 결과로 씁니다. 보령 원본 파일은
        그대로 보관합니다.
      </p>
      <div className="row" style={{ marginBottom: 12 }}>
        <button className={tab === 'latest' ? '' : 'secondary'} onClick={() => setTab('latest')}>
          거래처별 최신
        </button>
        {!isDealer && (
          <button className={tab === 'history' ? '' : 'secondary'} onClick={() => setTab('history')}>
            회신 이력
          </button>
        )}
        {isStaff && (
          <button className={tab === 'add' ? '' : 'secondary'} onClick={() => setTab('add')}>
            회신 입력
          </button>
        )}
      </div>

      {tab !== 'add' && (
        <>
          <div className="stats" style={{ marginBottom: 12 }}>
            {RESULTS.filter((r) => counts.get(r)).map((r) => (
              <div key={r} className="stat">
                {r}
                <b>{counts.get(r)}곳</b>
              </div>
            ))}
          </div>
          <div className="row" style={{ marginBottom: 12 }}>
            <input placeholder="거래처명·사업자번호 검색" value={search} onChange={(e) => setSearch(e.target.value)} />
            <select value={resultFilter} onChange={(e) => setResultFilter(e.target.value)}>
              <option value="">전체 결과</option>
              {RESULTS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
            {!isDealer && tab === 'latest' && (
              <select value={partnerFilter} onChange={(e) => setPartnerFilter(e.target.value)}>
                <option value="">전체 담당업체</option>
                {(partners.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </>
      )}

      {tab === 'latest' && (
        <div className="table-wrap">
          {latest.error && <div className="msg error">{latest.error}</div>}
          <table>
            <thead>
              <tr>
                <th>거래처명</th>
                <th>사업자번호</th>
                {!isDealer && <th>담당업체</th>}
                <th>결과</th>
                <th>불가품목</th>
                <th className="num">기준금액</th>
                <th>보령 비고</th>
                <th>회신버전</th>
                <th>회신일</th>
                {!isDealer && <th>출처</th>}
              </tr>
            </thead>
            <tbody>
              {(latest.data ?? []).filter(match).map((r) => (
                <tr key={r.id}>
                  <td>
                    {r.client_name}
                    {!r.client_id && <span className="badge warn">거래처 미등록</span>}
                  </td>
                  <td>{r.biz_no}</td>
                  {!isDealer && <td>{r.partner_id ? pname.get(r.partner_id) : '미배정'}</td>}
                  <td>
                    <span className={resultClass(r.result)}>{r.result}</span>
                  </td>
                  <td>{r.blocked_items}</td>
                  <td className="num">{r.base_amount ? r.base_amount.toLocaleString('ko-KR') : ''}</td>
                  <td>{r.boryung_note}</td>
                  <td>{r.version}</td>
                  <td>{r.replied_on}</td>
                  {!isDealer && <td>{r.source}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'history' && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>회신버전</th>
                <th>문의일</th>
                <th>회신일</th>
                <th>구분</th>
                <th>거래처명</th>
                <th>사업자번호</th>
                <th>결과</th>
                <th>불가품목</th>
                <th className="num">기준금액</th>
                <th>보령 비고</th>
                <th>출처</th>
                {isStaff && <th />}
              </tr>
            </thead>
            <tbody>
              {(history.data ?? []).filter(match).map((r) => (
                <tr key={r.id} style={r.archived_at ? { opacity: 0.45 } : undefined}>
                  <td>{r.version}</td>
                  <td>{r.asked_on}</td>
                  <td>{r.replied_on}</td>
                  <td>{r.kind}</td>
                  <td>{r.client_name}</td>
                  <td>{r.biz_no}</td>
                  <td>
                    <span className={resultClass(r.result)}>{r.result}</span>
                  </td>
                  <td>{r.blocked_items}</td>
                  <td className="num">{r.base_amount ? r.base_amount.toLocaleString('ko-KR') : ''}</td>
                  <td>{r.boryung_note}</td>
                  <td>{r.source}</td>
                  {isStaff && (
                    <td>
                      <button className="secondary small" onClick={() => archive(r, !r.archived_at)}>
                        {r.archived_at ? '보관 해제' : '보관'}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'add' && isStaff && (
        <AddReplies
          onDone={async () => {
            await Promise.all([latest.reload(), history.reload()])
            setTab('latest')
          }}
        />
      )}
    </div>
  )
}

function alertErr(e: unknown) {
  window.alert(errText(e))
}

interface Draft {
  client_name: string
  biz_no: string
  kind: string
  result: string
  blocked_items: string
  base_amount: string
  boryung_note: string
}

const emptyDraft = (): Draft => ({
  client_name: '',
  biz_no: '',
  kind: '의원',
  result: '거래가능',
  blocked_items: '',
  base_amount: '',
  boryung_note: '',
})

/** 회신 입력: 공통(회신일·출처·원본 파일) + 거래처 줄 여러 개. 엑셀에서 복사해 붙여넣기 가능. */
function AddReplies({ onDone }: { onDone: () => Promise<void> }) {
  const [repliedOn, setRepliedOn] = useState(today())
  const [askedOn, setAskedOn] = useState('')
  const [version, setVersion] = useState(versionFor(today()))
  const [source, setSource] = useState<string>('보령 파일')
  const [file, setFile] = useState<File | null>(null)
  const [rows, setRows] = useState<Draft[]>([emptyDraft()])
  const [paste, setPaste] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const clients = useLoad(
    () => q<{ name: string; biz_no: string; kind: string }[]>(supabase.from('clients').select('name, biz_no, kind')),
    [],
  )
  const byName = useMemo(() => new Map((clients.data ?? []).map((c) => [c.name, c])), [clients.data])

  function set(i: number, k: keyof Draft, v: string) {
    setRows((rs) =>
      rs.map((r, j) => {
        if (j !== i) return r
        const n = { ...r, [k]: v }
        // 거래처명을 고르면 사업자번호·구분 채우기
        if (k === 'client_name' && byName.get(v)) {
          n.biz_no = byName.get(v)!.biz_no
          n.kind = byName.get(v)!.kind
        }
        return n
      }),
    )
  }

  function applyPaste() {
    // 열 순서: 거래처명, 사업자번호, 결과, 불가품목, 기준금액, 보령 비고
    const lines = paste
      .split(/\r?\n/)
      .map((l) => l.split('\t'))
      .filter((c) => c[0]?.trim())
    if (!lines.length) return
    const parsed = lines.map((c) => {
      const name = c[0].trim()
      const known = byName.get(name)
      const result = (c[2] ?? '').trim()
      return {
        client_name: name,
        biz_no: (c[1] ?? '').trim() || known?.biz_no || '',
        kind: known?.kind ?? '의원',
        result: (RESULTS as readonly string[]).includes(result) ? result : result ? '검토중' : '거래가능',
        blocked_items: (c[3] ?? '').trim(),
        base_amount: (c[4] ?? '').replace(/[^0-9]/g, ''),
        boryung_note: [(c[5] ?? '').trim(), result && !(RESULTS as readonly string[]).includes(result) ? `원문 결과: ${result}` : '']
          .filter(Boolean)
          .join(' / '),
      }
    })
    setRows((rs) => [...rs.filter((r) => r.client_name), ...parsed])
    setPaste('')
  }

  async function save() {
    setMsg('')
    const good = rows.filter((r) => r.client_name.trim())
    if (!version) return setMsg('회신버전을 입력해 주세요.')
    if (!good.length) return setMsg('거래처를 한 줄 이상 입력해 주세요.')
    const noBiz = good.find((r) => !r.biz_no.trim())
    if (noBiz) return setMsg(`${noBiz.client_name}: 사업자번호가 없습니다.`)
    setBusy(true)
    try {
      let fileId: string | null = null
      if (file) {
        const path = `filtering/${repliedOn.slice(0, 7)}/${safeKey(file.name)}`
        const up = await supabase.storage.from('boryung-files').upload(path, file)
        if (up.error) throw up.error
        const f = await supabase
          .from('boryung_files')
          .insert({ kind: '필터링 회신', title: file.name, storage_path: path, ref_month: `${repliedOn.slice(0, 7)}-01` })
          .select('id')
          .single()
        if (f.error) throw f.error
        fileId = (f.data as { id: string }).id
      }
      const ins = await supabase.from('filtering_replies').insert(
        good.map((r) => ({
          version,
          asked_on: askedOn || null,
          replied_on: repliedOn || null,
          kind: r.kind,
          client_name: r.client_name.trim(),
          biz_no: r.biz_no.trim(),
          result: r.result,
          blocked_items: r.blocked_items || null,
          base_amount: r.base_amount ? Number(r.base_amount) : null,
          boryung_note: r.boryung_note || null,
          source,
          file_id: fileId,
        })),
      )
      if (ins.error) throw ins.error
      await onDone()
    } catch (e) {
      setMsg(errText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card">
      <div className="row" style={{ flexWrap: 'wrap', marginBottom: 12 }}>
        <label className="row">
          회신일
          <input
            type="date"
            value={repliedOn}
            onChange={(e) => {
              setRepliedOn(e.target.value)
              setVersion(versionFor(e.target.value))
            }}
          />
        </label>
        <label className="row">
          회신버전
          <input value={version} onChange={(e) => setVersion(e.target.value)} style={{ width: 120 }} />
        </label>
        <label className="row">
          문의일
          <input type="date" value={askedOn} onChange={(e) => setAskedOn(e.target.value)} />
        </label>
        <label className="row">
          출처
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            {SOURCES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="row">
          보령 원본 파일
          <input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
      </div>
      <p className="muted">
        같은 날 회신이 두 번 오면 버전 뒤에 -1, -2를 붙여 주세요(예: v26.12.02-1). 카톡·전화 회신은 파일 없이 입력해도
        됩니다.
      </p>

      <details style={{ marginBottom: 12 }}>
        <summary>엑셀에서 복사해 붙여넣기</summary>
        <p className="muted">열 순서: 거래처명 · 사업자번호 · 결과 · 불가품목 · 기준금액 · 보령 비고</p>
        <textarea rows={5} style={{ width: '100%' }} value={paste} onChange={(e) => setPaste(e.target.value)} />
        <button className="secondary" onClick={applyPaste}>
          표에 넣기
        </button>
      </details>

      <datalist id="client-names">
        {(clients.data ?? []).map((c) => (
          <option key={c.biz_no} value={c.name} />
        ))}
      </datalist>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>거래처명</th>
              <th>사업자번호</th>
              <th>구분</th>
              <th>결과</th>
              <th>불가품목</th>
              <th>기준금액</th>
              <th>보령 비고</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>
                  <input list="client-names" value={r.client_name} onChange={(e) => set(i, 'client_name', e.target.value)} />
                </td>
                <td>
                  <input value={r.biz_no} onChange={(e) => set(i, 'biz_no', e.target.value)} style={{ width: 120 }} />
                </td>
                <td>
                  <select value={r.kind} onChange={(e) => set(i, 'kind', e.target.value)}>
                    {['의원', '병원', '기타'].map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <select value={r.result} onChange={(e) => set(i, 'result', e.target.value)}>
                    {RESULTS.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <input value={r.blocked_items} onChange={(e) => set(i, 'blocked_items', e.target.value)} />
                </td>
                <td>
                  <input
                    value={r.base_amount}
                    onChange={(e) => set(i, 'base_amount', e.target.value.replace(/[^0-9]/g, ''))}
                    style={{ width: 100 }}
                  />
                </td>
                <td>
                  <input value={r.boryung_note} onChange={(e) => set(i, 'boryung_note', e.target.value)} />
                </td>
                <td>
                  <button className="secondary small" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                    빼기
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="secondary" onClick={() => setRows((rs) => [...rs, emptyDraft()])}>
          줄 추가
        </button>
        <button disabled={busy} onClick={save}>
          {busy ? '저장 중…' : `${rows.filter((r) => r.client_name.trim()).length}곳 저장`}
        </button>
      </div>
      {msg && <div className="msg error">{msg}</div>}
    </div>
  )
}

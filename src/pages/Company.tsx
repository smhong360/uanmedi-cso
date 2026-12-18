import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, errText } from '../lib/supabase'
import { useLoad, q, signedUrl, safeKey } from '../lib/data'

interface CompanyRow {
  name: string
  biz_no: string
  ceo: string | null
  address: string | null
  biz_type: string | null
  biz_item: string | null
  invoice_item: string | null
  invoice_email: string | null
  bank: string | null
  account_no: string | null
}
interface FileRow {
  id: string
  kind: string
  storage_path: string
  file_name: string
  is_current: boolean
  uploaded_at: string
}

const FIELDS: [keyof CompanyRow, string][] = [
  ['name', '상호'],
  ['biz_no', '사업자등록번호'],
  ['ceo', '대표자'],
  ['address', '사업장 주소'],
  ['biz_type', '업태'],
  ['biz_item', '종목'],
  ['invoice_item', '계산서 품목'],
  ['invoice_email', '세금계산서 받는 메일'],
  ['bank', '은행'],
  ['account_no', '계좌번호'],
]

export default function Company() {
  const { isAdmin } = useAuth()
  const [edit, setEdit] = useState<CompanyRow | null>(null)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  const { data, reload } = useLoad(async () => {
    const [c, files] = await Promise.all([
      supabase.from('company').select('*').maybeSingle(),
      q<FileRow[]>(supabase.from('company_files').select('*').order('uploaded_at', { ascending: false })),
    ])
    return { company: c.data as CompanyRow | null, files }
  })

  async function save() {
    if (!edit) return
    const { error } = await supabase.from('company').upsert({ id: 1, ...edit, updated_at: new Date().toISOString() })
    if (error) return setErr(errText(error))
    setEdit(null)
    setMsg('저장했습니다.')
    void reload()
  }

  async function upload(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    if (!f) return
    setErr('')
    const path = `public/biz-reg/${safeKey(f.name)}`
    const up = await supabase.storage.from('company-files').upload(path, f)
    if (up.error) return setErr(errText(up.error))
    // 이전 등록증은 지우지 않고 '이전 버전'으로 남긴다
    await supabase.from('company_files').update({ is_current: false }).eq('kind', '사업자등록증').eq('is_current', true)
    const ins = await supabase.from('company_files').insert({ kind: '사업자등록증', storage_path: path, file_name: f.name })
    if (ins.error) return setErr(errText(ins.error))
    setMsg('사업자등록증을 올렸습니다. 이전 파일은 이전 버전으로 남아 있습니다.')
    e.target.value = ''
    void reload()
  }

  async function open(path: string) {
    const url = await signedUrl('company-files', path)
    if (url) window.open(url, '_blank')
  }

  // 다운로드: 새 창 없이 바로 파일로 저장
  async function download(path: string, name: string) {
    const { data: d, error } = await supabase.storage.from('company-files').createSignedUrl(path, 60, { download: name })
    if (error || !d) return setErr('파일을 내려받지 못했어요. 잠시 뒤 다시 해 주세요.')
    const a = document.createElement('a')
    a.href = d.signedUrl
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  const c = data?.company
  const current = data?.files.find((f) => f.kind === '사업자등록증' && f.is_current)

  return (
    <div>
      <h1>유안메디 정보</h1>
      <p className="muted">세금계산서를 발행할 때 아래 정보를 쓰세요.</p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="msg error">{err}</div>}

      <div className="card">
        {!edit ? (
          <div className="grid2">
            {FIELDS.map(([k, label]) => (
              <Field key={k} label={label} value={c?.[k] ?? ''} />
            ))}
          </div>
        ) : (
          <div className="grid2">
            {FIELDS.map(([k, label]) => (
              <Edit key={k} label={label} value={edit[k] ?? ''} onChange={(v) => setEdit({ ...edit, [k]: v })} />
            ))}
          </div>
        )}
        {isAdmin && (
          <div className="row" style={{ marginTop: 12 }}>
            {!edit ? (
              <button
                className="secondary"
                onClick={() =>
                  setEdit(
                    c ?? {
                      name: '유안메디', biz_no: '', ceo: '', address: '', biz_type: '', biz_item: '',
                      invoice_item: '마케팅용역수수료', invoice_email: '', bank: '', account_no: '',
                    },
                  )
                }
              >
                수정
              </button>
            ) : (
              <>
                <button onClick={save}>저장</button>
                <button className="secondary" onClick={() => setEdit(null)}>
                  취소
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <h2>사업자등록증</h2>
      <div className="card">
        {current ? (
          <div className="row">
            <span>{current.file_name}</span>
            <span className="muted">{current.uploaded_at.slice(0, 10)} 등록</span>
            <button className="secondary" onClick={() => open(current.storage_path)}>
              보기
            </button>
            <button onClick={() => download(current.storage_path, current.file_name)}>다운로드</button>
          </div>
        ) : (
          <span className="muted">아직 등록된 파일이 없습니다.</span>
        )}
        {isAdmin && (
          <div style={{ marginTop: 12 }}>
            <label>
              새 등록증 올리기 (PDF·이미지) <input type="file" accept=".pdf,image/*" onChange={upload} />
            </label>
            {data && data.files.filter((f) => !f.is_current).length > 0 && (
              <>
                <h2>이전 버전</h2>
                {data.files
                  .filter((f) => !f.is_current)
                  .map((f) => (
                    <div key={f.id} className="row">
                      <button className="link" onClick={() => open(f.storage_path)}>
                        {f.file_name}
                      </button>
                      <span className="muted">{f.uploaded_at.slice(0, 10)}</span>
                    </div>
                  ))}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <>
      <span className="muted">{label}</span>
      <span>{value || <span className="muted">-</span>}</span>
    </>
  )
}

function Edit({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <>
      <span className="muted">{label}</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} />
    </>
  )
}

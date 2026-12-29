import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { supabase, errText, defaultRxMonth, toMonthDate } from '../lib/supabase'
import { useLoad, q, loadClients, loadPartners, signedUrl, statFileName, safeKey } from '../lib/data'
import MonthPicker from '../components/MonthPicker'

interface Photo {
  id: string
  rx_month: string
  client_id: string
  partner_id: string | null
  storage_path: string
  file_name: string
  received_via: string
  uploaded_by: string
  uploaded_at: string
  status: string
  note: string | null
  file_hash?: string | null
}

const VIA = ['카톡', '메일', '기타'] as const
const REJECT_PRESETS = ['사진 흐림', '하단 합계 잘림', '처방월 불일치', '타 거래처 자료'] as const

async function sha256Hex(file: File): Promise<string | null> {
  try {
    if (!crypto?.subtle) return null
    const buf = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    return null
  }
}

export default function Photos() {
  const auth = useAuth()
  const [ym, setYm] = useState(defaultRxMonth())
  const month = toMonthDate(ym)
  const [clientId, setClientId] = useState('')
  const [via, setVia] = useState<string>(auth.isDealer ? '딜러 직접' : '카톡')
  const [files, setFiles] = useState<FileList | null>(null)
  const [statusFilter, setStatusFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [selPhoto, setSelPhoto] = useState<Photo | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [rotate, setRotate] = useState(0)
  const [zoom, setZoom] = useState(100)
  const [rejectPreset, setRejectPreset] = useState<string>('하단 합계 잘림')
  const [rejectNote, setRejectNote] = useState('')

  const base = useLoad(async () => {
    const [clients, partners] = await Promise.all([loadClients(), loadPartners(true)])
    let names = new Map<string, string>()
    if (!auth.isDealer) {
      const ps = await q<{ id: string; name: string; email: string }[]>(supabase.from('profiles').select('id, name, email'))
      names = new Map(ps.map((p) => [p.id, p.name || p.email]))
    }
    return { clients: clients.filter((c) => !c.archived_at), partners, names }
  }, [auth.isDealer])

  const photos = useLoad(
    () => q<Photo[]>(supabase.from('stat_photos').select('*').eq('rx_month', month).is('archived_at', null).order('uploaded_at', { ascending: false })),
    [month],
  )

  const clientName = useMemo(() => new Map((base.data?.clients ?? []).map((c) => [c.id, c.name])), [base.data])
  const partnerName = useMemo(() => new Map((base.data?.partners ?? []).map((p) => [p.id, p.name])), [base.data])
  const existing = (photos.data ?? []).filter((p) => p.client_id === clientId && p.status !== '반려')

  async function uploadList(fileList: File[]) {
    if (!clientId || !fileList.length) return setErr('거래처와 사진·PDF 파일을 골라 주세요.')
    const client = base.data?.clients.find((c) => c.id === clientId)
    if (!client) return setErr('거래처를 다시 선택해 주세요.')
    if (!client.partner_id) return setErr('이 거래처에 담당업체가 없습니다. 거래처 화면에서 먼저 지정해 주세요.')
    setBusy(true)
    setErr('')
    setMsg('')
    try {
      let n = (photos.data ?? []).filter((p) => p.client_id === clientId).length
      const existingHashes = new Set((photos.data ?? []).filter((p) => p.client_id === clientId && p.file_hash).map((p) => p.file_hash))
      let dupSkipped = 0
      let uploaded = 0
      for (const f of fileList) {
        const hash = await sha256Hex(f)
        if (hash && existingHashes.has(hash)) {
          dupSkipped += 1
          continue
        }
        n += 1
        const ext = f.name.split('.').pop()?.toLowerCase() || (f.type === 'application/pdf' ? 'pdf' : 'jpg')
        const path = `${client.partner_id}/${ym}/${safeKey(f.name || `paste.${ext}`)}`
        const up = await supabase.storage.from('stat-photos').upload(path, f)
        if (up.error) throw up.error
        await q(
          supabase.from('stat_photos').insert({
            rx_month: month,
            client_id: clientId,
            storage_path: path,
            file_name: statFileName(client.name, ym, n, ext),
            received_via: auth.isDealer ? '딜러 직접' : via,
            ...(hash ? { file_hash: hash } : {}),
          }),
        )
        if (hash) existingHashes.add(hash)
        uploaded += 1
      }
      if (uploaded === 0 && dupSkipped > 0) {
        setErr(`이미 같은 파일 ${dupSkipped}건이 올라가 있어 중복 업로드를 막았습니다.`)
      } else {
        setMsg(
          `${client.name} ${ym} 통계 파일 ${uploaded}건을 올렸습니다.` +
            (dupSkipped ? ` (중복 파일 ${dupSkipped}건 제외)` : ''),
        )
      }
      setFiles(null)
      void photos.reload()
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }

  // PC 카톡에서 복사한 이미지·PDF를 Ctrl+V로 즉시 접수
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      const pasted = Array.from(e.clipboardData?.files ?? [])
      if (pasted.length) {
        e.preventDefault()
        void uploadList(pasted)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [clientId, ym, via, base.data, photos.data])

  async function show(p: Photo) {
    setSelPhoto(p)
    setRotate(0)
    setZoom(100)
    setPreview(await signedUrl('stat-photos', p.storage_path))
  }

  async function setStatus(p: Photo, status: string) {
    const { error } = await supabase.from('stat_photos').update({ status }).eq('id', p.id)
    if (error) setErr(errText(error))
    void photos.reload()
  }

  async function rejectAndCopy(p: Photo) {
    const reason = [rejectPreset, rejectNote.trim()].filter(Boolean).join(' - ')
    const { error } = await supabase.from('stat_photos').update({ status: '반려', note: reason }).eq('id', p.id)
    if (error) return setErr(errText(error))
    const pName = p.partner_id ? partnerName.get(p.partner_id) ?? '' : ''
    const cName = clientName.get(p.client_id) ?? ''
    const txt = `[유안메디] ${pName} 담당자님, 보내주신 ${cName} ${ym} 처방 통계 자료가 "${reason}" 사유로 확인이 어렵습니다.\n선명한 사진 또는 PDF로 다시 전송 부탁드립니다.`
    await navigator.clipboard?.writeText(txt).catch(() => {})
    if (p.partner_id) {
      await supabase.from('reminders').insert({
        rx_month: month,
        partner_id: p.partner_id,
        method: '카톡',
        client_ids: [p.client_id],
        note: `반려 재전송 요청: ${reason}`,
      })
    }
    setRejectNote('')
    setMsg(`${cName} 반려 처리 완료! 미제출처에 자동 복귀되었고 카톡 재요청 문구를 복사했습니다.`)
    void photos.reload()
  }

  const allPhotos = photos.data ?? []
  const visiblePhotos = allPhotos.filter((p) => !statusFilter || p.status === statusFilter)
  const isPdf = selPhoto?.file_name.toLowerCase().endsWith('.pdf')

  return (
    <div>
      <h1>통계 사진 · PDF</h1>
      <p className="muted">
        {auth.isDealer
          ? '자기 거래처의 통계 사진·PDF를 직접 올리거나 카톡으로 보내 주시면 접수·반려 상태를 여기서 확인할 수 있습니다.'
          : '카톡으로 받은 사진·PDF를 파일 선택, 드래그&드롭, 또는 거래처 선택 후 Ctrl+V 붙여넣기로 바로 접수할 수 있습니다.'}
      </p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="msg error">{err}</div>}

      <div
        className="card"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          const dropped = Array.from(e.dataTransfer.files)
          if (dropped.length) void uploadList(dropped)
        }}
      >
        <div className="row">
          <MonthPicker value={ym} onChange={setYm} />
          <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
            <option value="">거래처 선택</option>
            {base.data?.clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {!auth.isDealer && c.partner_id ? ` · ${partnerName.get(c.partner_id)}` : ''}
              </option>
            ))}
          </select>
          {!auth.isDealer && (
            <select value={via} onChange={(e) => setVia(e.target.value)}>
              {VIA.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          )}
          <input type="file" accept="image/*,.pdf" multiple onChange={(e) => setFiles(e.target.files)} />
          <button disabled={busy} onClick={() => uploadList(Array.from(files ?? []))}>
            {busy ? '올리는 중…' : '올리기'}
          </button>
        </div>
        <div className="muted" style={{ marginTop: 8 }}>
          💡 거래처를 고른 뒤 카톡 사진을 <b>Ctrl+V</b>로 붙여넣거나 이 카드에 파일을 끌어다 놓으면 바로 접수됩니다 (중복 파일 자동 차단).
        </div>
        {clientId && existing.length > 0 && (
          <div className="msg" style={{ background: '#fff4e0', color: '#8a5300', marginBottom: 0 }}>
            이 거래처의 {ym} 접수 파일이 이미 {existing.length}건 있습니다. 같은 통계를 두 번 올리지 않았는지 확인해 주세요.
          </div>
        )}
      </div>

      <div className="row" style={{ marginBottom: 10 }}>
        {(['', '대기', '입력중', '반려', '완료'] as const).map((st) => {
          const cnt = st ? allPhotos.filter((p) => p.status === st).length : allPhotos.length
          return (
            <button key={st || 'all'} className={statusFilter === st ? '' : 'secondary'} onClick={() => setStatusFilter(st)}>
              {st || '전체'} ({cnt})
            </button>
          )
        })}
      </div>

      <div className={selPhoto ? 'split' : ''}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>거래처</th>
                {!auth.isDealer && <th>담당업체</th>}
                <th>파일</th>
                <th>받은 경로</th>
                {!auth.isDealer && <th>올린 사람</th>}
                <th>올린 시각</th>
                <th>상태 · 사유</th>
              </tr>
            </thead>
            <tbody>
              {visiblePhotos.map((p) => (
                <tr key={p.id} className={selPhoto?.id === p.id ? 'selected' : ''}>
                  <td><b>{clientName.get(p.client_id)}</b></td>
                  {!auth.isDealer && <td>{p.partner_id ? partnerName.get(p.partner_id) : ''}</td>}
                  <td>
                    <button className="link" onClick={() => show(p)}>
                      {p.file_name.toLowerCase().endsWith('.pdf') ? '📄 ' : '🖼 '}
                      {p.file_name}
                    </button>
                  </td>
                  <td>{p.received_via}</td>
                  {!auth.isDealer && <td>{base.data?.names.get(p.uploaded_by)}</td>}
                  <td className="muted">{p.uploaded_at.slice(0, 16).replace('T', ' ')}</td>
                  <td>
                    {auth.isStaff ? (
                      <div>
                        <span className="row">
                          <select value={p.status} onChange={(e) => setStatus(p, e.target.value)}>
                            {['대기', '입력중', '완료', '반려'].map((s) => (
                              <option key={s}>{s}</option>
                            ))}
                          </select>
                          <Link to={`/entry?photo=${p.id}`}>입력</Link>
                        </span>
                        {p.note && <div className="sub bad">사유: {p.note}</div>}
                      </div>
                    ) : (
                      <div>
                        <span className={`badge ${p.status === '완료' ? 'good' : p.status === '반려' ? 'bad' : ''}`}>{p.status}</span>
                        {p.status === '반려' && p.note && <div className="sub bad">사유: {p.note}</div>}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {visiblePhotos.length === 0 && (
                <tr>
                  <td colSpan={7} className="muted">{ym} 처방월에 해당하는 파일이 아직 없습니다.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {selPhoto && preview && (
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
              <b>{isPdf ? '📄 PDF 뷰어' : '🖼 사진 뷰어'} · {selPhoto.file_name}</b>
              <div className="row">
                {!isPdf && (
                  <>
                    <button className="secondary small" onClick={() => setRotate((r) => (r - 90) % 360)}>↺ 90°</button>
                    <button className="secondary small" onClick={() => setRotate((r) => (r + 90) % 360)}>↻ 90°</button>
                    <button className="secondary small" onClick={() => setZoom((z) => Math.max(60, z - 15))}>−</button>
                    <span className="muted">{zoom}%</span>
                    <button className="secondary small" onClick={() => setZoom((z) => Math.min(200, z + 15))}>+</button>
                  </>
                )}
                <a href={preview} target="_blank" rel="noreferrer" style={{ fontSize: 13 }}>새 창</a>
                <button className="secondary small" onClick={() => { setSelPhoto(null); setPreview(null) }}>닫기</button>
              </div>
            </div>

            <div style={{ overflow: 'auto', background: '#f6f7f9', borderRadius: 12, padding: 8, textAlign: 'center' }}>
              {isPdf ? (
                <iframe src={preview} title={selPhoto.file_name} style={{ width: '100%', height: 520, border: 0, borderRadius: 8 }} />
              ) : (
                <img
                  src={preview}
                  alt="통계 사진"
                  style={{ maxWidth: '100%', transform: `rotate(${rotate}deg) scale(${zoom / 100})`, transition: 'transform 0.2s' }}
                />
              )}
            </div>

            {auth.isStaff && (
              <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line2)' }}>
                <div className="row" style={{ marginBottom: 8 }}>
                  <b className="bad">반려 처리 & 카톡 재전송 요청</b>
                  <span className="muted">(반려 시 미제출처에 자동 복귀됩니다)</span>
                </div>
                <div className="row" style={{ marginBottom: 8 }}>
                  {REJECT_PRESETS.map((pr) => (
                    <button key={pr} className={rejectPreset === pr ? 'small' : 'secondary small'} onClick={() => setRejectPreset(pr)}>
                      {pr}
                    </button>
                  ))}
                </div>
                <div className="row">
                  <input
                    placeholder="추가 메모 (선택)"
                    value={rejectNote}
                    onChange={(e) => setRejectNote(e.target.value)}
                    style={{ flex: 1, minWidth: 160 }}
                  />
                  <button style={{ background: 'var(--bad)', borderColor: 'var(--bad)' }} onClick={() => rejectAndCopy(selPhoto)}>
                    반려 + 카톡 재요청 복사
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

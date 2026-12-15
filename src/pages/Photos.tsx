import { useMemo, useState } from 'react'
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
}

const VIA = ['카톡', '메일', '기타'] as const

export default function Photos() {
  const auth = useAuth()
  const [ym, setYm] = useState(defaultRxMonth())
  const month = toMonthDate(ym)
  const [clientId, setClientId] = useState('')
  const [via, setVia] = useState<string>(auth.isDealer ? '딜러 직접' : '카톡')
  const [files, setFiles] = useState<FileList | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [preview, setPreview] = useState<string | null>(null)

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
  const existing = (photos.data ?? []).filter((p) => p.client_id === clientId)

  async function upload() {
    if (!clientId || !files?.length) return setErr('거래처와 사진을 골라 주세요.')
    const client = base.data!.clients.find((c) => c.id === clientId)!
    if (!client.partner_id) return setErr('이 거래처에 담당업체가 없습니다. 거래처 화면에서 먼저 지정해 주세요.')
    setBusy(true)
    setErr('')
    try {
      let n = existing.length
      for (const f of Array.from(files)) {
        n += 1
        const ext = f.name.split('.').pop()?.toLowerCase() || 'jpg'
        const path = `${client.partner_id}/${ym}/${safeKey(f.name)}`
        const up = await supabase.storage.from('stat-photos').upload(path, f)
        if (up.error) throw up.error
        await q(
          supabase.from('stat_photos').insert({
            rx_month: month,
            client_id: clientId,
            storage_path: path,
            file_name: statFileName(client.name, ym, n, ext),
            received_via: auth.isDealer ? '딜러 직접' : via,
          }),
        )
      }
      setMsg(`${client.name} ${ym} 통계 사진 ${files.length}장을 올렸습니다.`)
      setFiles(null)
      void photos.reload()
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }

  async function show(p: Photo) {
    setPreview(await signedUrl('stat-photos', p.storage_path))
  }

  async function setStatus(p: Photo, status: string) {
    const { error } = await supabase.from('stat_photos').update({ status }).eq('id', p.id)
    if (error) setErr(errText(error))
    void photos.reload()
  }

  return (
    <div>
      <h1>통계 사진</h1>
      <p className="muted">
        {auth.isDealer
          ? '자기 거래처의 통계 사진을 직접 올릴 수 있습니다. 카톡·메일로 보내 주셔도 저희가 올려 드리고, 어느 쪽이든 여기서 확인할 수 있습니다.'
          : '딜러가 카톡·메일로 보낸 사진을 받은 경로와 함께 올립니다. 딜러가 직접 올린 사진도 같은 목록에 보입니다.'}
      </p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="msg error">{err}</div>}

      <div className="card">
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
          <button disabled={busy} onClick={upload}>
            올리기
          </button>
        </div>
        {clientId && existing.length > 0 && (
          <div className="msg" style={{ background: '#fff4e0' }}>
            이 거래처의 {ym} 사진이 이미 {existing.length}장 있습니다. 같은 통계를 두 번 올리지 않았는지 확인해 주세요.
          </div>
        )}
      </div>

      <div className={preview ? 'split' : ''}>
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
                <th>상태</th>
              </tr>
            </thead>
            <tbody>
              {photos.data?.map((p) => (
                <tr key={p.id}>
                  <td>{clientName.get(p.client_id)}</td>
                  {!auth.isDealer && <td>{p.partner_id ? partnerName.get(p.partner_id) : ''}</td>}
                  <td>
                    <button className="link" onClick={() => show(p)}>
                      {p.file_name}
                    </button>
                  </td>
                  <td>{p.received_via}</td>
                  {!auth.isDealer && <td>{base.data?.names.get(p.uploaded_by)}</td>}
                  <td className="muted">{p.uploaded_at.slice(0, 16).replace('T', ' ')}</td>
                  <td>
                    {auth.isStaff ? (
                      <span className="row">
                        <select value={p.status} onChange={(e) => setStatus(p, e.target.value)}>
                          {['대기', '입력중', '완료', '반려'].map((s) => (
                            <option key={s}>{s}</option>
                          ))}
                        </select>
                        <Link to={`/entry?photo=${p.id}`}>입력</Link>
                      </span>
                    ) : (
                      <span className={`badge ${p.status === '완료' ? 'good' : p.status === '반려' ? 'bad' : ''}`}>{p.status}</span>
                    )}
                  </td>
                </tr>
              ))}
              {photos.data?.length === 0 && (
                <tr>
                  <td colSpan={7} className="muted">
                    {ym} 처방월 사진이 아직 없습니다.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {preview && (
          <div>
            <button className="secondary" onClick={() => setPreview(null)}>
              닫기
            </button>
            <img src={preview} alt="통계 사진" style={{ marginTop: 8 }} />
          </div>
        )}
      </div>
    </div>
  )
}

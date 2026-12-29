import NoticeImages, { isImageFile } from '../components/NoticeImages'
import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, errText } from '../lib/supabase'
import { useLoad, q, loadPartners, safeKey, signedUrl } from '../lib/data'
import DatePicker from '../components/DatePicker'

export interface Notice {
  id: string
  title: string
  body: string
  audience: 'all' | 'dealer' | 'internal'
  category?: (typeof CATS)[number]
  pinned?: boolean
  target_partner_ids?: string[]
  start_on: string
  end_on: string | null
  popup: boolean
  created_at: string
  archived_at: string | null
}

interface NoticeFile {
  id: string
  notice_id: string
  file_name: string
  storage_path: string
}

interface NoticeRead {
  notice_id: string
  profile_id: string
  partner_id: string | null
  read_at: string
}

export const AUD: Record<Notice['audience'], string> = { all: '전체', dealer: '딜러만', internal: '내부만' }
const CATS = ['일정 공지', '품절·입고', '프로모션', '신규거래 가이드', '보령 정책', '요율·품목 변경', '자료실·양식', '공지'] as const
const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const isLive = (n: Notice) => !n.archived_at && n.start_on <= today() && (!n.end_on || n.end_on >= today())

/** 공지 · 정책 · 딜러 자료실: 카테고리·첨부파일·업체지정·딜러 열람 확인 */
export default function Notices() {
  const { isStaff, isDealer, profile, myPartners } = useAuth()
  const [edit, setEdit] = useState<Partial<Notice> | null>(null)
  const [attachFiles, setAttachFiles] = useState<FileList | null>(null)
  const [catFilter, setCatFilter] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [showOld, setShowOld] = useState(false)

  const { data, reload } = useLoad(async () => {
    const [notices, files, reads, partners] = await Promise.all([
      q<Notice[]>(supabase.from('notices').select('*').order('start_on', { ascending: false }).order('created_at', { ascending: false })),
      q<NoticeFile[]>(supabase.from('notice_files').select('id, notice_id, file_name, storage_path').is('archived_at', null)).catch(() => []),
      q<NoticeRead[]>(supabase.from('notice_reads').select('notice_id, profile_id, partner_id, read_at')).catch(() => []),
      isDealer ? Promise.resolve(myPartners) : loadPartners(),
    ])
    const filesByNotice = new Map<string, NoticeFile[]>()
    for (const f of files) {
      if (!filesByNotice.has(f.notice_id)) filesByNotice.set(f.notice_id, [])
      filesByNotice.get(f.notice_id)!.push(f)
    }
    const readsByNotice = new Map<string, NoticeRead[]>()
    for (const r of reads) {
      if (!readsByNotice.has(r.notice_id)) readsByNotice.set(r.notice_id, [])
      readsByNotice.get(r.notice_id)!.push(r)
    }
    return {
      notices,
      filesByNotice,
      readsByNotice,
      partners,
      pName: new Map(partners.map((p) => [p.id, p.name])),
    }
  }, [isDealer])

  async function save() {
    if (!edit) return
    setErr('')
    if (!edit.title?.trim()) return setErr('제목을 넣어 주세요.')
    const row = {
      title: edit.title.trim(),
      body: edit.body ?? '',
      audience: edit.audience ?? 'all',
      category: edit.category ?? '일정 공지',
      pinned: edit.pinned ?? false,
      target_partner_ids: edit.target_partner_ids ?? [],
      start_on: edit.start_on ?? today(),
      end_on: edit.end_on || null,
      popup: edit.popup ?? true,
    }
    let noticeId = edit.id
    if (noticeId) {
      const r = await supabase.from('notices').update({ ...row, updated_at: new Date().toISOString() }).eq('id', noticeId)
      if (r.error) return setErr(errText(r.error))
    } else {
      const r = await supabase.from('notices').insert(row).select('id').single()
      if (r.error) return setErr(errText(r.error))
      noticeId = (r.data as { id: string }).id
    }

    if (noticeId && attachFiles?.length) {
      for (const f of Array.from(attachFiles)) {
        const path = `notices/${noticeId}/${safeKey(f.name)}`
        const up = await supabase.storage.from('shared-files').upload(path, f)
        if (up.error) return setErr(errText(up.error))
        const ins = await supabase.from('notice_files').insert({ notice_id: noticeId, file_name: f.name, storage_path: path })
        if (ins.error) return setErr(errText(ins.error))
      }
    }

    setEdit(null)
    setAttachFiles(null)
    setMsg('공지·자료를 저장했습니다.')
    void reload()
  }

  async function remove(n: Notice) {
    if (!window.confirm(`'${n.title}' 공지를 삭제할까요?`)) return
    const r = await supabase.from('notices').update({ archived_at: new Date().toISOString() }).eq('id', n.id)
    if (r.error) return setErr(errText(r.error))
    void reload()
  }

  async function downloadFile(f: NoticeFile) {
    const url = await signedUrl('shared-files', f.storage_path)
    if (url) window.open(url, '_blank')
  }

  async function markRead(n: Notice) {
    const r = await supabase.from('notice_reads').upsert({
      notice_id: n.id,
      profile_id: profile?.id,
      partner_id: myPartners[0]?.id ?? null,
      read_at: new Date().toISOString(),
    })
    if (r.error) return setErr(errText(r.error))
    setMsg(`'${n.title}' 확인 완료를 기록했습니다.`)
    void reload()
  }

  async function draftSoldoutNotice() {
    const { data: prods } = await supabase.from('products').select('name, stock, dealer_note').eq('visible', true)
    const soldout = ((prods ?? []) as { name: string; stock: string | null; dealer_note: string | null }[]).filter((p) =>
      /품절|중단/.test(p.stock ?? ''),
    )
    setEdit({
      title: `[품절·입고 안내] 보령 품목 재고 변동 공유 (${today()})`,
      category: '품절·입고',
      audience: 'dealer',
      pinned: true,
      popup: true,
      start_on: today(),
      target_partner_ids: [],
      body: [
        '보령 품목 중 재고/입고 변동 사항이 있어 공유드립니다.',
        '',
        ...(soldout.length
          ? soldout.map((p) => `• ${p.name}: ${p.stock}${p.dealer_note ? ` (${p.dealer_note})` : ''}`)
          : ['• 현재 품절/중단으로 표시된 품목이 없습니다.']),
        '',
        '※ 세부 사항은 [제품·요율표]에서 확인해 주세요.',
      ].join('\n'),
    })
  }

  const list = (data?.notices ?? [])
    .filter((n) => !n.archived_at && (showOld || isLive(n) || (n.start_on > today() && !n.archived_at)) && (!catFilter || (n.category ?? '공지') === catFilter))
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))

  return (
    <div>
      <div className="page-top" style={{ marginBottom: 16 }}>
        <div>
          <h1>공지 · 정책 · 자료실</h1>
          <div className="hint">공지사항, 보령 정책·품절 안내, 딜러 양식 파일 공유 및 업체별 열람 확인</div>
        </div>
        {isStaff && !edit && (
          <div className="row">
            <button className="secondary" onClick={draftSoldoutNotice}>품절·입고 안내 초안</button>
            <button onClick={() => setEdit({ audience: 'all', category: '일정 공지', pinned: false, target_partner_ids: [], start_on: today(), popup: true, body: '' })}>
              + 공지·자료 올리기
            </button>
          </div>
        )}
      </div>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="msg error">{err}</div>}

      {edit && (
        <div className="card notice-form">
          <div className="form4">
            <label>제목</label>
            <div className="span3">
              <input value={edit.title ?? ''} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
            </div>
            <label>카테고리</label>
            <select value={edit.category ?? '일정 공지'} onChange={(e) => setEdit({ ...edit, category: e.target.value as Notice['category'] })}>
              {CATS.filter((c) => c !== '공지').map((c) => <option key={c}>{c}</option>)}
            </select>
            <label>대상</label>
            <select value={edit.audience} onChange={(e) => setEdit({ ...edit, audience: e.target.value as Notice['audience'] })}>
              {Object.entries(AUD).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <label>특정 업체 지정</label>
            <div className="span3 row">
              {(data?.partners ?? []).map((p) => {
                const on = (edit.target_partner_ids ?? []).includes(p.id)
                return (
                  <label key={p.id} className="row" style={{ gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={(e) => {
                        const cur = edit.target_partner_ids ?? []
                        setEdit({ ...edit, target_partner_ids: e.target.checked ? [...cur, p.id] : cur.filter((x) => x !== p.id) })
                      }}
                    />
                    {p.name}
                  </label>
                )
              })}
              <span className="muted">(선택 안 하면 전체 대상)</span>
            </div>
            <label>옵션</label>
            <div className="span3 row">
              <label className="row"><input type="checkbox" checked={edit.pinned ?? false} onChange={(e) => setEdit({ ...edit, pinned: e.target.checked })} /> 상단 고정</label>
              <label className="row"><input type="checkbox" checked={edit.popup ?? true} onChange={(e) => setEdit({ ...edit, popup: e.target.checked })} /> 로그인 팝업 띄우기</label>
            </div>
            <label>시작일</label>
            <DatePicker value={edit.start_on} onChange={(v) => setEdit({ ...edit, start_on: v ?? today() })} />
            <label>종료일</label>
            <DatePicker value={edit.end_on} onChange={(v) => setEdit({ ...edit, end_on: v })} placeholder="비우면 계속" />
            <label>첨부파일</label>
            <div className="span3">
              <input type="file" multiple onChange={(e) => setAttachFiles(e.target.files)} />
            </div>
            <label style={{ alignSelf: 'start', paddingTop: 6 }}>내용</label>
            <div className="span3">
              <textarea rows={7} value={edit.body ?? ''} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
            </div>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button onClick={save}>저장</button>
            <button className="secondary" onClick={() => { setEdit(null); setAttachFiles(null) }}>취소</button>
          </div>
        </div>
      )}

      <div className="row" style={{ margin: '12px 0 10px' }}>
        <button className={!catFilter ? '' : 'secondary'} onClick={() => setCatFilter('')}>전체</button>
        {CATS.map((c) => (
          <button key={c} className={catFilter === c ? '' : 'secondary'} onClick={() => setCatFilter(c)}>{c}</button>
        ))}
        <label className="row muted" style={{ marginLeft: 'auto' }}>
          <input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} />
          지난·보관 공지도 보기
        </label>
      </div>

      <div className="notice-list">
        {list.map((n) => {
          const files = data?.filesByNotice.get(n.id) ?? []
          const reads = data?.readsByNotice.get(n.id) ?? []
          const myRead = reads.some((r) => r.profile_id === profile?.id)
          const readPartnerNames = [...new Set(reads.map((r) => (r.partner_id ? data?.pName.get(r.partner_id) : null)).filter(Boolean))]
          return (
            <div key={n.id} className={`card notice-item${n.archived_at ? ' archived' : ''}`}>
              <div className="row" style={{ alignItems: 'baseline' }}>
                {n.pinned && <span className="badge blue">고정</span>}
                <span className="badge">{n.category ?? '공지'}</span>
                <b style={{ fontSize: 15 }}>{n.title}</b>
                {isLive(n) ? <span className="badge good">게시 중</span> : n.archived_at ? <span className="badge bad">보관됨</span> : n.start_on > today() ? <span className="badge blue">예정</span> : <span className="badge">지남</span>}
                {isStaff && (
                  n.target_partner_ids?.length
                    ? <span className="badge warn">지정: {n.target_partner_ids.map((id) => data?.pName.get(id)).join(', ')}</span>
                    : <span className="badge">{AUD[n.audience]}</span>
                )}
                {isStaff && n.audience !== 'internal' && <span className="badge blue">확인 {reads.length}건</span>}
                <span className="muted" style={{ marginLeft: 'auto' }}>
                  {n.start_on}
                  {n.end_on ? ` ~ ${n.end_on}` : ''}
                </span>
              </div>
              <div className="notice-body">{n.body}</div>
              <NoticeImages files={files} />
              <div className="row" style={{ justifyContent: 'space-between', paddingTop: 8, borderTop: '1px solid var(--line2)' }}>
                <div className="row">
                  {files.filter((f) => !isImageFile(f.file_name)).map((f) => (
                    <button key={f.id} className="secondary small" onClick={() => downloadFile(f)}>
                      ⬇ {f.file_name}
                    </button>
                  ))}
                  {isStaff && readPartnerNames.length > 0 && (
                    <span className="muted" style={{ fontSize: 12 }}>확인 업체: {readPartnerNames.join(', ')}</span>
                  )}
                </div>
                <div className="row">
                  {isDealer && (
                    myRead
                      ? <span className="badge good">✓ 확인 완료</span>
                      : <button className="small" onClick={() => markRead(n)}>내용 확인 완료</button>
                  )}
                  {isStaff && (
                    <button className="secondary small" onClick={() => setEdit(n)}>수정</button>
                  )}
                  {isStaff && (
                    <button className="secondary small" style={{ color: 'var(--bad)' }} onClick={() => remove(n)}>
                      삭제
                    </button>
                  )}
                </div>
              </div>
            </div>
          )
        })}
        {list.length === 0 && <div className="card muted">게시 중인 공지·자료가 없어요.</div>}
      </div>
    </div>
  )
}

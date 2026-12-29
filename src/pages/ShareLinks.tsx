import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { supabase, defaultRxMonth, toMonthDate, won, errText } from '../lib/supabase'
import { useLoad, q, loadPartners } from '../lib/data'
import MonthPicker from '../components/MonthPicker'

interface ShareLinkRow {
  id: string
  token_hint: string
  kind: 'settlement' | 'filtering' | 'rate_sheet'
  partner_id: string | null
  rx_month: string | null
  has_pin: boolean
  expires_at: string
  revoked_at: string | null
  view_count: number
  last_viewed_at: string | null
  note: string | null
  created_at: string
}

const KIND_LABEL: Record<ShareLinkRow['kind'], string> = {
  settlement: '확정 정산서',
  filtering: '거래처 필터링',
  rate_sheet: '딜러용 제품·요율표',
}

/** 영역 D: 비로그인 임시 공유 링크 발급·폐기 + 카톡·이메일 원클릭 공유 정리 */
export default function ShareLinks() {
  const { isStaff } = useAuth()
  const [ym, setYm] = useState(defaultRxMonth())
  const month = toMonthDate(ym)
  const [kind, setKind] = useState<ShareLinkRow['kind']>('settlement')
  const [partnerId, setPartnerId] = useState('')
  const [pin, setPin] = useState('')
  const [days, setDays] = useState(7)
  const [note, setNote] = useState('')
  const [issuedUrl, setIssuedUrl] = useState('')
  const [tmpl, setTmpl] = useState<'settlement' | 'filtering' | 'stock' | 'compliance'>('settlement')
  const [copyPartnerId, setCopyPartnerId] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  const { data, reload } = useLoad(async () => {
    const [links, partners, company, settles, filterLatest, products] = await Promise.all([
      q<ShareLinkRow[]>(supabase.from('share_links').select('*').order('created_at', { ascending: false }).limit(100)),
      loadPartners(),
      q<{ name: string; biz_no: string; invoice_item: string | null; invoice_email: string | null } | null>(
        supabase.from('company').select('name, biz_no, invoice_item, invoice_email').maybeSingle(),
      ),
      q<{ partner_id: string; stat_total: number; pay_total: number; pay_due: string | null; status: string }[]>(
        supabase.from('settlements').select('partner_id, stat_total, pay_total, pay_due, status').eq('rx_month', month).is('archived_at', null),
      ),
      q<{ partner_id: string | null; client_name: string; result: string; blocked_items: string | null }[]>(
        supabase.from('filtering_latest').select('partner_id, client_name, result, blocked_items'),
      ),
      q<{ name: string; stock: string | null; dealer_note: string | null; visible: boolean }[]>(
        supabase.from('products').select('name, stock, dealer_note, visible').eq('visible', true),
      ),
    ])
    return {
      links,
      partners,
      pName: new Map(partners.map((p) => [p.id, p.name])),
      company,
      settleByPartner: new Map(settles.map((s) => [s.partner_id, s])),
      filterLatest,
      products,
    }
  }, [month])

  function onSelectPartner(pid: string) {
    setPartnerId(pid)
    const p = data?.partners.find((x) => x.id === pid)
    const last4 = (p?.biz_no ?? '').replace(/\D/g, '').slice(-4)
    if (last4.length === 4) setPin(last4)
  }

  async function createLink() {
    if (kind !== 'rate_sheet' && !partnerId) return setErr('공유할 담당업체를 선택해 주세요.')
    setErr('')
    setMsg('')
    const r = await supabase.rpc('create_share_link', {
      p_kind: kind,
      p_partner_id: kind === 'rate_sheet' ? null : partnerId,
      p_rx_month: month,
      p_ref_id: null,
      p_pin: pin.trim() || null,
      p_days: days,
      p_note: note.trim() || null,
    })
    if (r.error) return setErr(errText(r.error))
    const res = r.data as { token: string; expires_at: string }
    const url = `${window.location.origin}/share/${res.token}`
    setIssuedUrl(url)
    setNote('')
    await navigator.clipboard?.writeText(url).catch(() => {})
    setMsg('임시 공유 링크를 발급하고 클립보드에 복사했습니다 (원본 주소는 지금 화면에서만 다시 확인할 수 있어요).')
    void reload()
  }

  async function revoke(id: string) {
    if (!window.confirm('이 공유 링크를 즉시 폐기할까요?')) return
    const r = await supabase.from('share_links').update({ revoked_at: new Date().toISOString() }).eq('id', id)
    if (r.error) return setErr(errText(r.error))
    setMsg('공유 링크를 폐기했습니다.')
    void reload()
  }

  const copyPartner = data?.partners.find((p) => p.id === copyPartnerId) ?? data?.partners[0]

  function buildKakaoText() {
    if (!copyPartner) return '담당업체를 선택해 주세요.'
    const co = data?.company
    if (tmpl === 'settlement') {
      const s = data?.settleByPartner.get(copyPartner.id)
      return [
        `[유안메디] ${copyPartner.name} 담당자님, ${ym} 정산서 안내드립니다.`,
        s ? `• 정산 통계: ${won(s.stat_total)}원` : '• 아직 생성된 정산서가 없습니다.',
        s ? `• 지급수수료(=계산서 발행금액): ${won(s.pay_total)}원` : '',
        s?.pay_due ? `• 지급예정일: ${s.pay_due}` : '',
        co ? `• 계산서 정보: 사업자번호 ${co.biz_no} / ${co.name} / ${co.invoice_item ?? ''} / ${co.invoice_email ?? ''}` : '',
        issuedUrl ? `\n▶ 모바일 간편 확인(로그인 불필요): ${issuedUrl}${pin ? ` (PIN: ${pin})` : ''}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    }
    if (tmpl === 'filtering') {
      const rows = (data?.filterLatest ?? []).filter((f) => f.partner_id === copyPartner.id)
      return [
        `[유안메디] ${copyPartner.name} 담당자님, 보령 거래처 필터링 최신 회신 결과 공유드립니다.`,
        '',
        ...(rows.length
          ? rows.map((r, i) => `${i + 1}. ${r.client_name}: ${r.result}${r.blocked_items ? ` (불가: ${r.blocked_items})` : ''}`)
          : ['조회된 필터링 회신이 없습니다.']),
      ].join('\n')
    }
    if (tmpl === 'stock') {
      const soldout = (data?.products ?? []).filter((p) => /품절|중단/.test(p.stock ?? ''))
      return [
        `[유안메디] 보령 품절·입고 변경 안내`,
        '',
        ...(soldout.length
          ? soldout.map((p) => `• ${p.name}: ${p.stock}${p.dealer_note ? ` (${p.dealer_note})` : ''}`)
          : ['현재 품절·중단으로 표시된 품목이 없습니다.']),
        '\n※ 전체 품목은 포털 [제품·요율표]에서 확인해 주세요.',
      ].join('\n')
    }
    return [
      `[유안메디] ${copyPartner.name} ${copyPartner.contact_name ?? ''} 담당자님, CSO 서류·교육 갱신 안내드립니다.`,
      `• 최근 보수교육 이수일: ${copyPartner.edu_refresh_on || '미등록'} (매년 보수교육 이수 필수)`,
      '\n갱신된 이수증 및 미비 서류 사본을 카톡으로 보내 주시면 보관 처리해 드리겠습니다.',
    ].join('\n')
  }

  async function copyKakao() {
    if (!copyPartner) return
    await navigator.clipboard?.writeText(buildKakaoText()).catch(() => {})
    await supabase.from('reminders').insert({
      rx_month: month,
      partner_id: copyPartner.id,
      method: '카톡',
      client_ids: [],
      note: `카톡 공유 복사 (${tmpl})`,
    })
    setMsg(`${copyPartner.name} 카톡 안내문을 복사하고 안내 기록에 남겼습니다.`)
  }

  return (
    <div>
      <div className="page-top">
        <div>
          <h1>외부 공유 · 임시 링크</h1>
          <div className="hint">카톡 원클릭 안내문 정리 + 로그인 없이 PIN으로 여는 임시 공유 링크(보령 원가·내부 메모 절대 미포함)</div>
        </div>
        <MonthPicker value={ym} onChange={setYm} />
      </div>

      {msg && <div className="msg">{msg}</div>}
      {err && <div className="msg error">{err}</div>}
      {issuedUrl && (
        <div className="card" style={{ borderLeft: '4px solid var(--good)' }}>
          <b>방금 발급한 공유 링크</b>
          <div className="row" style={{ marginTop: 6 }}>
            <input readOnly value={issuedUrl} style={{ flex: 1, minWidth: 260, fontFamily: 'monospace' }} />
            <button className="secondary small" onClick={() => navigator.clipboard?.writeText(issuedUrl)}>복사</button>
            <a href={issuedUrl} target="_blank" rel="noreferrer">새 탭에서 확인 →</a>
          </div>
        </div>
      )}

      <div className="home-grid">
        <div className="card">
          <h2>비로그인 임시 공유 링크</h2>
          {isStaff && (
            <div className="row" style={{ marginBottom: 14, padding: 12, background: '#f6f7f9', borderRadius: 12 }}>
              <select value={kind} onChange={(e) => setKind(e.target.value as ShareLinkRow['kind'])}>
                <option value="settlement">확정 정산서 ({ym})</option>
                <option value="filtering">거래처 필터링 최신현황</option>
                <option value="rate_sheet">딜러용 제품·요율표</option>
              </select>
              {kind !== 'rate_sheet' && (
                <select value={partnerId} onChange={(e) => onSelectPartner(e.target.value)}>
                  <option value="">담당업체 선택</option>
                  {(data?.partners ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              )}
              <input placeholder="PIN (기본 사업자번호 뒤 4자리)" value={pin} onChange={(e) => setPin(e.target.value)} style={{ width: 170 }} />
              <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
                <option value={3}>3일 유효</option>
                <option value={7}>7일 유효</option>
                <option value={14}>14일 유효</option>
              </select>
              <input placeholder="메모 (선택)" value={note} onChange={(e) => setNote(e.target.value)} style={{ width: 140 }} />
              <button onClick={createLink}>+ 공유 링크 발급</button>
            </div>
          )}

          <table>
            <thead>
              <tr>
                <th>유형 · 토큰</th>
                <th>업체</th>
                <th>보안 · 만료</th>
                <th className="num">열람</th>
                {isStaff && <th />}
              </tr>
            </thead>
            <tbody>
              {(data?.links ?? []).map((l) => {
                const expired = Boolean(l.revoked_at) || new Date(l.expires_at).getTime() <= Date.now()
                return (
                  <tr key={l.id} style={expired ? { opacity: 0.45 } : undefined}>
                    <td>
                      <b>{KIND_LABEL[l.kind]}</b>
                      {l.rx_month && <span className="muted"> ({l.rx_month.slice(0, 7)})</span>}
                      <div className="sub" style={{ fontFamily: 'monospace' }}>/share/{l.token_hint}… {l.note ? `· ${l.note}` : ''}</div>
                    </td>
                    <td>{l.partner_id ? data?.pName.get(l.partner_id) : '전체 딜러'}</td>
                    <td>
                      {l.has_pin ? <span className="badge blue">PIN 보호</span> : <span className="badge">PIN 없음</span>}{' '}
                      <span className="muted">~{l.expires_at.slice(0, 10)}</span>
                      {l.revoked_at && <span className="badge bad">폐기됨</span>}
                    </td>
                    <td className="num">{l.view_count}회</td>
                    {isStaff && (
                      <td className="actions">
                        {!l.revoked_at && (
                          <button className="secondary small" style={{ color: 'var(--bad)' }} onClick={() => revoke(l.id)}>
                            폐기
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
              {(data?.links ?? []).length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">발급된 공유 링크가 없습니다.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h2>카톡 · 이메일 원클릭 공유 정리</h2>
          <div className="row" style={{ marginBottom: 10 }}>
            <select value={tmpl} onChange={(e) => setTmpl(e.target.value as typeof tmpl)}>
              <option value="settlement">정산서 확정 + 계산서 안내</option>
              <option value="filtering">필터링 최신 회신 요약</option>
              <option value="stock">품절·입고 변경 안내</option>
              <option value="compliance">서류·CSO 교육 만료 안내</option>
            </select>
            <select value={copyPartnerId || copyPartner?.id || ''} onChange={(e) => setCopyPartnerId(e.target.value)}>
              {(data?.partners ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <pre
            style={{
              whiteSpace: 'pre-wrap',
              background: '#f6f7f9',
              padding: 14,
              borderRadius: 12,
              fontFamily: 'inherit',
              fontSize: 13,
              lineHeight: 1.6,
              margin: '0 0 12px',
            }}
          >
            {buildKakaoText()}
          </pre>
          <button onClick={copyKakao}>안내문 복사 + 안내 기록 남기기</button>
        </div>
      </div>
    </div>
  )
}

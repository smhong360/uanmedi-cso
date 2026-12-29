import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { useLoad, q } from '../lib/data'

interface Log {
  id: number
  at: string
  actor: string | null
  table_name: string
  row_id: string | null
  action: string
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
}

const TABLE_LABEL: Record<string, string> = {
  company: '회사정보',
  company_files: '회사 파일',
  partners: '담당업체',
  partner_notes: '담당업체 내부메모',
  partner_files: '담당업체 서류파일',
  clients: '거래처',
  client_notes: '거래처 메모',
  client_files: '거래처 파일',
  profiles: '사용자',
  profile_partners: '사용자-업체 연결',
  rate_versions: '요율표 판',
  products: '제품',
  product_rates_internal: '보령 요율',
  month_settings: '월 설정',
  stat_photos: '통계 사진·PDF',
  stat_rows: '통계 행',
  client_month_status: '이번 달 없음',
  reminders: '안내 기록',
  filtering_replies: '거래처 필터링',
  boryung_files: '보령 원본파일',
  boryung_submissions: '보령 제출',
  boryung_submission_rows: '보령 제출 행',
  boryung_settlements: '보령 정산 대사',
  boryung_settlement_lines: '보령 대사 상세',
  settlements: '정산서',
  settlement_notes: '정산 내부메모',
  settlement_lines: '정산서 줄',
  notices: '공지·자료실',
  notice_files: '공지 첨부파일',
  monthly_checklist: '월별 체크리스트',
  internal_issues: '내부 이슈',
  share_links: '임시 공유링크',
}

function changes(l: Log): string {
  if (l.action === 'INSERT') return '새로 추가'
  if (!l.old_data || !l.new_data) return l.action
  return Object.keys(l.new_data)
    .filter((k) => JSON.stringify(l.old_data![k]) !== JSON.stringify(l.new_data![k]))
    .map((k) => `${k}: ${fmt(l.old_data![k])} → ${fmt(l.new_data![k])}`)
    .join(', ')
}
const fmt = (v: unknown) => (v == null || v === '' ? '(빈칸)' : String(v))

export default function Audit() {
  const [table, setTable] = useState('')
  const [limit, setLimit] = useState(200)
  const { data } = useLoad(async () => {
    let qy = supabase.from('audit_log').select('*').order('at', { ascending: false }).limit(limit)
    if (table) qy = qy.eq('table_name', table)
    const [logs, people] = await Promise.all([
      q<Log[]>(qy),
      q<{ id: string; name: string; email: string }[]>(supabase.from('profiles').select('id, name, email')),
    ])
    return { logs, people: new Map(people.map((p) => [p.id, p.name || p.email])) }
  }, [table, limit])

  return (
    <div>
      <h1>변경 기록</h1>
      <p className="muted">누가 언제 무엇을 바꿨는지 모두 남습니다. 지워진 데이터는 없고 '보관'만 있습니다.</p>
      <div className="row" style={{ marginBottom: 12 }}>
        <select value={table} onChange={(e) => setTable(e.target.value)}>
          <option value="">전체</option>
          {Object.entries(TABLE_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button className="secondary" onClick={() => setLimit(limit + 200)}>
          더 보기
        </button>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>시각</th>
              <th>사람</th>
              <th>대상</th>
              <th>바뀐 내용</th>
            </tr>
          </thead>
          <tbody>
            {data?.logs.map((l) => (
              <tr key={l.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{l.at.slice(0, 19).replace('T', ' ')}</td>
                <td>{l.actor ? data.people.get(l.actor) ?? '' : '자동'}</td>
                <td>{TABLE_LABEL[l.table_name] ?? l.table_name}</td>
                <td style={{ wordBreak: 'break-all' }}>{changes(l)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

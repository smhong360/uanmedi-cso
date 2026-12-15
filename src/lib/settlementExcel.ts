import ExcelJS from 'exceljs'

export interface SettlementForExcel {
  month: string // YYYY-MM
  partnerName: string
  contactName: string | null
  payDue: string | null
  statTotal: number
  payTotal: number
  invoiceLine: string
  lines: {
    clientName: string
    maker: string
    productName: string
    unitPrice: number | null
    rate: number | null
    qty: number | null
    statAmount: number
    payAmount: number
    note: string | null
  }[]
}

/** 지금 쓰는 정산서 시트와 같은 모양: 수수료지급 요약 + 정산내역 */
export async function buildSettlementWorkbook(s: SettlementForExcel) {
  const m = `${Number(s.month.slice(5))}월`
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet(`${m} 정산서`, {
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  })
  ws.columns = [
    { width: 2 },
    { width: 8 },
    { width: 30 },
    { width: 12 },
    { width: 30 },
    { width: 10 },
    { width: 10 },
    { width: 10 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 18 },
  ]
  const money = '#,##0'
  const bold = { bold: true }
  ws.getCell('B2').value = `${s.partnerName} ${m} 정산서`
  ws.getCell('B2').font = { bold: true, size: 16 }
  ws.getCell('B3').value = `■ 담당자 : ${s.partnerName}${s.contactName ? `(${s.contactName})` : ''}`

  ws.getCell('B5').value = '■ 수수료지급'
  ws.getCell('B5').font = bold
  ws.getCell('E5').value = '★계산서발행금액'
  ws.getCell('E5').font = { bold: true, color: { argb: 'FFC00000' } }
  ;['월', '통계', '지급예정일', '지급수수료'].forEach((h, i) => {
    const c = ws.getRow(6).getCell(2 + i)
    c.value = h
    c.font = bold
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE1F1FC' } }
  })
  const r7 = ws.getRow(7)
  r7.getCell(2).value = m
  r7.getCell(3).value = s.statTotal
  r7.getCell(3).numFmt = money
  r7.getCell(4).value = s.payDue ?? ''
  r7.getCell(5).value = s.payTotal
  r7.getCell(5).numFmt = money
  r7.getCell(5).font = bold
  ws.getCell('B8').value = s.invoiceLine

  ws.getCell('B10').value = '■ 정산내역'
  ws.getCell('B10').font = bold
  const head = ['월', '거래처', '제약사', '제품', '약가', '수수료율', '수량', '통계', '합계', '지급금액', '비고']
  head.forEach((h, i) => {
    const c = ws.getRow(11).getCell(2 + i)
    c.value = h
    c.font = bold
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE1F1FC' } }
  })
  let row = 12
  for (const l of s.lines) {
    const r = ws.getRow(row++)
    r.values = [
      null,
      m,
      l.clientName,
      l.maker,
      l.productName,
      l.unitPrice,
      l.rate,
      l.qty,
      l.statAmount,
      l.payAmount,
      l.payAmount,
      l.note ?? '',
    ]
    ;[6, 8, 9, 10, 11].forEach((i) => (r.getCell(i).numFmt = money))
  }
  const t = ws.getRow(row)
  t.getCell(3).value = '합계'
  t.getCell(9).value = s.statTotal
  t.getCell(11).value = s.payTotal
  ;[3, 9, 11].forEach((i) => (t.getCell(i).font = bold))
  ;[9, 11].forEach((i) => (t.getCell(i).numFmt = money))

  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

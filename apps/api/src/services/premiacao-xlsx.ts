import ExcelJS from 'exceljs'
import type { PremiacaoMonth } from './premiacao'

type Exportable = PremiacaoMonth & { status: 'ABERTO' | 'FECHADO'; closing: { closedAt: Date | string; closedBy: { name: string } } | null }

const MARINHO = 'FF061D39'
const CREME = 'FFFEF7EB'
const LINHA = 'FFE6DFD1'
const VERDE = 'FFE3F4E8'
const VERMELHO = 'FFFDE7E4'
const AMARELO = 'FFFBE3B8'
const BRL = '"R$" #,##0.00'
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

const monthLabel = (m: string) => `${MESES[Number(m.slice(5)) - 1]} de ${m.slice(0, 4)}`
const brDate = (d: string) => d.split('-').reverse().join('/')
const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
const thin = { style: 'thin' as const, color: { argb: LINHA } }
const border: Partial<ExcelJS.Borders> = { top: thin, bottom: thin, left: thin, right: thin }

/** Planilha da premiação do mês: aba principal por promotor e aba com as faixas usadas. */
export async function premiacaoWorkbook(data: Exportable): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'EFFEX Trade'
  wb.created = new Date()

  // ---------------------------------------------------------------- Premiação
  const ws = wb.addWorksheet('Premiação', {
    views: [{ state: 'frozen', ySplit: 6, xSplit: 1, showGridLines: false }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } },
  })
  const cols = [
    { header: 'Promotor', width: 30 },
    { header: 'Supervisor', width: 22 },
    { header: 'Fotos do mês', width: 11 },
    { header: 'Aprovadas', width: 11 },
    { header: '% aprovadas', width: 12 },
    { header: 'Prêmio de fotos', width: 15 },
    { header: 'Visitas do mês', width: 11 },
    { header: 'Justificativas recusadas', width: 14 },
    { header: 'Não feitos', width: 10 },
    { header: '% roteiro', width: 11 },
    { header: 'Prêmio de roteiro', width: 15 },
    { header: 'Total a pagar', width: 16 },
  ]
  ws.columns = cols.map((c) => ({ width: c.width }))
  const last = cols.length

  ws.mergeCells(1, 1, 1, last)
  const title = ws.getCell(1, 1)
  title.value = 'Premiação dos promotores'
  title.font = { name: 'Calibri', size: 18, bold: true, color: { argb: CREME } }
  title.fill = fill(MARINHO)
  title.alignment = { vertical: 'middle', indent: 1 }
  ws.getRow(1).height = 34

  ws.mergeCells(2, 1, 2, last)
  const sub = ws.getCell(2, 1)
  sub.value = `Referente a ${monthLabel(data.month)} · contado até ${brDate(data.through)}`
  sub.font = { name: 'Calibri', size: 12, color: { argb: CREME } }
  sub.fill = fill(MARINHO)
  sub.alignment = { vertical: 'middle', indent: 1 }
  ws.getRow(2).height = 22

  ws.mergeCells(3, 1, 3, last)
  const state = ws.getCell(3, 1)
  const closedAt = data.closing ? new Date(data.closing.closedAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : ''
  state.value = data.status === 'FECHADO' ? `Mês fechado em ${closedAt} por ${data.closing?.closedBy.name}` : 'Mês em aberto: os números ainda podem mudar'
  state.font = { name: 'Calibri', size: 11, bold: true, color: { argb: data.status === 'FECHADO' ? 'FF146C34' : 'FF8F5106' } }
  state.fill = fill(data.status === 'FECHADO' ? VERDE : AMARELO)
  state.alignment = { vertical: 'middle', indent: 1 }
  ws.getRow(3).height = 22

  ws.getRow(4).height = 6

  // Grupos de colunas
  const groups: [number, number, string][] = [[1, 2, 'Promotor'], [3, 6, 'Critério 1 · Fotos aprovadas'], [7, 11, 'Critério 2 · Roteiro executado'], [12, 12, 'Pagamento']]
  for (const [from, to, text] of groups) {
    if (to > from) ws.mergeCells(5, from, 5, to)
    const c = ws.getCell(5, from)
    c.value = text
    c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: MARINHO } }
    c.fill = fill(from === 3 ? 'FFFBD9B5' : from === 7 ? 'FFCDE9F7' : from === 12 ? 'FFFFE08A' : 'FFEEF0F3')
    c.alignment = { horizontal: 'center', vertical: 'middle' }
  }
  ws.getRow(5).height = 20

  const head = ws.getRow(6)
  cols.forEach((c, i) => {
    const cell = head.getCell(i + 1)
    cell.value = c.header
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: CREME } }
    cell.fill = fill(MARINHO)
    cell.alignment = { horizontal: i < 2 ? 'left' : 'center', vertical: 'middle', wrapText: true }
    cell.border = border
  })
  head.height = 36

  data.rows.forEach((r, idx) => {
    const row = ws.getRow(7 + idx)
    const base = idx % 2 === 0 ? 'FFFFFFFF' : 'FFFBF8F1'
    const values: (string | number | null)[] = [
      r.promotor.name + (r.promotor.active ? '' : ' (inativo)'),
      r.supervisor?.name ?? '—',
      r.photos.total,
      r.photos.approved,
      r.photos.pct === null ? null : Math.floor(r.photos.pct * 10) / 1000,
      r.photos.prize,
      r.route.total,
      r.route.refused,
      r.route.notDone,
      r.route.pct === null ? null : Math.floor(r.route.pct * 10) / 1000,
      r.route.prize,
      r.total,
    ]
    values.forEach((v, i) => {
      const cell = row.getCell(i + 1)
      cell.value = v === null ? '—' : v
      cell.font = { name: 'Calibri', size: 11, bold: i === last - 1 }
      cell.fill = fill(base)
      cell.border = border
      cell.alignment = { horizontal: i < 2 ? 'left' : 'center', vertical: 'middle' }
    })
    row.getCell(5).numFmt = '0.0%'
    row.getCell(10).numFmt = '0.0%'
    for (const c of [6, 11, 12]) row.getCell(c).numFmt = BRL
    // Prêmio colorido: verde quando ganhou, vermelho quando ficou abaixo da menor faixa
    for (const c of [6, 11]) {
      const cell = row.getCell(c)
      cell.fill = fill(Number(cell.value) > 0 ? VERDE : VERMELHO)
    }
    row.height = 20
  })

  const totalRow = ws.getRow(7 + data.rows.length)
  totalRow.getCell(1).value = `Total · ${data.rows.length} promotor(es)`
  totalRow.getCell(6).value = data.totals.fotos
  totalRow.getCell(11).value = data.totals.roteiro
  totalRow.getCell(12).value = data.totals.total
  for (let i = 1; i <= last; i++) {
    const cell = totalRow.getCell(i)
    cell.font = { name: 'Calibri', size: 12, bold: true, color: { argb: CREME } }
    cell.fill = fill(MARINHO)
    cell.alignment = { horizontal: i === 1 ? 'left' : 'center', vertical: 'middle' }
    if ([6, 11, 12].includes(i)) cell.numFmt = BRL
  }
  totalRow.height = 26

  const note = ws.getRow(9 + data.rows.length)
  ws.mergeCells(note.number, 1, note.number, last)
  note.getCell(1).value =
    'Fotos: só as fotos de depois, aprovadas ÷ avaliadas (foto sem avaliação ainda não pesa; outros tipos não entram; meses fechados antes de 07/12/2026 usaram aprovadas ÷ todas as fotos). Roteiro: (visitas − justificativas recusadas − não feitos) ÷ visitas. Justificativa aceita não desconta.'
  note.getCell(1).font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF475467' } }
  note.getCell(1).alignment = { wrapText: true, vertical: 'top' }
  note.height = 30

  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + data.rows.length, column: last } }
  ws.headerFooter.oddFooter = '&LEFFEX Trade · Laticínio Mais Vida&RPágina &P de &N'

  // ---------------------------------------------------------------- Faixas
  const fx = wb.addWorksheet('Faixas', { views: [{ showGridLines: false }] })
  fx.columns = [{ width: 24 }, { width: 22 }, { width: 18 }, { width: 4 }, { width: 24 }, { width: 22 }, { width: 18 }]
  fx.mergeCells(1, 1, 1, 7)
  const ft = fx.getCell(1, 1)
  ft.value = `Faixas de premiação usadas em ${monthLabel(data.month)}`
  ft.font = { name: 'Calibri', size: 14, bold: true, color: { argb: CREME } }
  ft.fill = fill(MARINHO)
  ft.alignment = { vertical: 'middle', indent: 1 }
  fx.getRow(1).height = 28

  const block = (startCol: number, label: string, color: string, tiers: { min: number; value: number }[]) => {
    fx.mergeCells(3, startCol, 3, startCol + 2)
    const h = fx.getCell(3, startCol)
    h.value = label
    h.font = { name: 'Calibri', size: 12, bold: true, color: { argb: MARINHO } }
    h.fill = fill(color)
    h.alignment = { horizontal: 'center', vertical: 'middle' }
    fx.getRow(3).height = 22
    ;['Faixa', 'A partir de', 'Prêmio'].forEach((t, i) => {
      const c = fx.getCell(4, startCol + i)
      c.value = t
      c.font = { name: 'Calibri', bold: true, color: { argb: CREME } }
      c.fill = fill(MARINHO)
      c.alignment = { horizontal: 'center' }
      c.border = border
    })
    const sorted = [...tiers].sort((a, b) => a.min - b.min)
    const rows = [...sorted.map((t, i) => ({ name: `Faixa ${i + 1}`, min: t.min / 100, value: t.value })), { name: 'Abaixo da 1ª faixa', min: null as number | null, value: 0 }]
    rows.forEach((t, i) => {
      const cells = [fx.getCell(5 + i, startCol), fx.getCell(5 + i, startCol + 1), fx.getCell(5 + i, startCol + 2)]
      cells[0]!.value = t.name
      cells[1]!.value = t.min === null ? `< ${sorted[0] ? sorted[0].min : 0}%` : t.min
      cells[2]!.value = t.value
      cells.forEach((c) => {
        c.border = border
        c.alignment = { horizontal: 'center' }
        c.fill = fill(t.value === 0 ? VERMELHO : 'FFFFFFFF')
        c.font = { name: 'Calibri', size: 11 }
      })
      if (t.min !== null) cells[1]!.numFmt = '0.##%'
      cells[2]!.numFmt = BRL
    })
  }
  block(1, 'Fotos aprovadas', 'FFFBD9B5', data.config.fotos)
  block(5, 'Roteiro executado', 'FFCDE9F7', data.config.roteiro)

  return Buffer.from(await wb.xlsx.writeBuffer())
}

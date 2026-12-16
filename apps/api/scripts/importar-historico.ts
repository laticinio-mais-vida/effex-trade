/**
 * Importa o histórico de visitas do TradePro (planilha "Relatório de Roteiros") para a tabela TimeHistory, que dá as
 * medianas do relatório de tempos. Aceita .csv (vírgula ou ponto e vírgula) e .xlsx. Para .xls antigo, salve como .xlsx ou
 * .csv antes. Contas "(TESTE)" ficam de fora.
 *
 * Reimportar troca, no período do arquivo, só as linhas dos colaboradores que estão no arquivo: o mesmo arquivo duas vezes
 * não duplica, e quem não veio no arquivo (ex.: quem saiu e o TradePro não exporta mais) fica como está.
 *
 * O promotor é ligado pela tabela de vínculos conferida: código do colaborador no TradePro (coluna "Cod.") -> login no
 * EFFEX. Primeiro gere a tabela com a sugestão, confira e importe com ela:
 *   1. npm run importar-historico -- <arquivo> --simular --gerar-vinculos vinculos.csv
 *   2. confira a coluna "Login no EFFEX" (o login do promotor, ou "sem usuário")
 *   3. npm run importar-historico -- <arquivo> --vinculos vinculos.csv          (.csv ou .xlsx)
 *
 * Opções:
 *   --simular         só confere e mostra o resumo, sem gravar
 *   --gerar-vinculos  grava a tabela de vínculos sugerida (uma linha por código do TradePro)
 *   --vinculos        a tabela de vínculos conferida; obrigatória para importar para valer
 *   --naovinculados   grava a lista dos CPF/CNPJ do histórico que não casam com nenhum cliente do cadastro
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { extname } from 'node:path'
import ExcelJS from 'exceljs'
import { prisma } from '../src/db'
import { cleanCode, importTimeHistory, parseHistoryTable, suggestLinks, type Cell, type HistoryLinks } from '../src/services/time-history'

const VALUE_FLAGS = ['--naovinculados', '--gerar-vinculos', '--vinculos']
const args = process.argv.slice(2)
const flagValue = (name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const dryRun = args.includes('--simular')
const unlinkedOut = flagValue('--naovinculados')
const linksOut = flagValue('--gerar-vinculos')
const linksIn = flagValue('--vinculos')
const file = args.find((a, i) => !a.startsWith('--') && !VALUE_FLAGS.includes(args[i - 1] ?? ''))

if (!file) {
  console.error('Uso: npm run importar-historico -- <arquivo.csv|arquivo.xlsx> [--simular] [--gerar-vinculos vinculos.csv] [--vinculos vinculos.csv] [--naovinculados lista.csv]')
  process.exit(1)
}

/** CSV com aspas, vírgula ou ponto e vírgula (o separador é o que mais aparece na primeira linha com dados). */
function parseCsv(content: string): string[][] {
  const text = content.replace(/^﻿/, '')
  const sample = text.split(/\r?\n/).slice(0, 5).join('\n')
  const delimiter = (sample.match(/;/g)?.length ?? 0) > (sample.match(/,/g)?.length ?? 0) ? ';' : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') (cell += '"'), i++
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === delimiter) (row.push(cell), (cell = ''))
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      cell = ''
      rows.push(row)
      row = []
    } else cell += ch
  }
  if (cell !== '' || row.length) (row.push(cell), rows.push(row))
  return rows
}

async function readTable(path: string): Promise<Cell[][]> {
  const ext = extname(path).toLowerCase()
  if (ext === '.csv' || ext === '.txt') return parseCsv(readFileSync(path, 'utf8'))
  if (ext === '.xlsx') {
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(path)
    const sheet = wb.worksheets[0]
    if (!sheet) throw new Error('A planilha não tem nenhuma aba.')
    const rows: Cell[][] = []
    sheet.eachRow({ includeEmpty: true }, (r) => {
      rows.push((r.values as unknown[]).slice(1).map((v): Cell => (v != null && typeof v === 'object' && !(v instanceof Date) ? String((v as { text?: string; result?: unknown }).text ?? (v as { result?: unknown }).result ?? '') : (v as Cell))))
    })
    return rows
  }
  throw new Error(`Formato "${ext}" não suportado: use .csv ou .xlsx (o .xls antigo precisa ser salvo como .xlsx ou .csv).`)
}

const headerKey = (v: Cell) =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')

const NO_USER = new Set(['sem usuario', 'sem usuário', 'sem usuarios', 'nenhum', '-'])

/**
 * Lê a tabela de vínculos conferida (colunas "Código TradePro" e "Login no EFFEX"; outras colunas são ignoradas) e acha os
 * usuários. Para na primeira inconsistência: login em branco, login que não existe ou não é de promotor, o mesmo código
 * duas vezes ou o mesmo login para dois códigos.
 */
async function readLinks(path: string): Promise<{ links: HistoryLinks; logins: Map<string, string> }> {
  const table = await readTable(path)
  const headerAt = table.findIndex((r) => r.some((c) => headerKey(c) === 'codigo tradepro'))
  if (headerAt < 0) throw new Error(`Tabela de vínculos sem a coluna "Código TradePro": ${path}`)
  const header = table[headerAt]!.map(headerKey)
  const cCode = header.indexOf('codigo tradepro')
  const cLogin = header.indexOf('login no effex')
  if (cLogin < 0) throw new Error(`Tabela de vínculos sem a coluna "Login no EFFEX": ${path}`)

  const wanted = new Map<string, string | null>()
  const problems: string[] = []
  for (const [i, r] of table.slice(headerAt + 1).entries()) {
    const code = cleanCode(r[cCode])
    const login = String(r[cLogin] ?? '').trim()
    if (!code && !login) continue
    const line = headerAt + 2 + i
    if (!code) problems.push(`linha ${line}: sem código`)
    else if (wanted.has(code)) problems.push(`linha ${line}: o código ${code} aparece mais de uma vez`)
    else if (!login) problems.push(`linha ${line}: código ${code} sem login (preencha o login ou "sem usuário")`)
    else wanted.set(code, NO_USER.has(headerKey(login)) ? null : login)
  }

  const logins = [...new Set([...wanted.values()].filter((l): l is string => !!l))]
  const users = await prisma.user.findMany({ where: { login: { in: logins } }, select: { id: true, login: true, role: true } })
  const byLogin = new Map(users.map((u) => [u.login, u]))
  for (const login of logins) {
    const u = byLogin.get(login)
    if (!u) problems.push(`o login "${login}" não existe no EFFEX`)
    else if (u.role !== 'PROMOTOR') problems.push(`o login "${login}" não é de promotor`)
  }
  const codesByLogin = new Map<string, string[]>()
  for (const [code, login] of wanted) if (login) codesByLogin.set(login, [...(codesByLogin.get(login) ?? []), code])
  for (const [login, codes] of codesByLogin) if (codes.length > 1) problems.push(`o login "${login}" está em mais de um código (${codes.join(', ')})`)
  if (problems.length) throw new Error(`Tabela de vínculos com problema:\n  ${problems.join('\n  ')}`)

  const links: HistoryLinks = new Map([...wanted].map(([code, login]) => [code, login ? byLogin.get(login)!.id : null]))
  return { links, logins: new Map(users.map((u) => [u.id, u.login])) }
}

const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
const br = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

async function main() {
  if (!dryRun && !linksIn) {
    throw new Error('Para importar para valer, informe a tabela de vínculos conferida: --vinculos vinculos.csv (gere com --simular --gerar-vinculos).')
  }
  console.log(`Lendo ${file}...`)
  const parsed = parseHistoryTable(await readTable(file!))
  if (parsed.missing.length) throw new Error(`Colunas não encontradas na planilha: ${parsed.missing.join(', ')}.`)
  console.log(`${parsed.rows.length} linhas lidas${parsed.excludedTest ? `, ${parsed.excludedTest} de contas de teste ignoradas` : ''}${parsed.problems.length ? `, ${parsed.problems.length} com problema` : ''}.`)
  for (const p of parsed.problems.slice(0, 10)) console.log(`  linha ${p.line}: ${p.message}`)
  if (parsed.problems.length > 10) console.log(`  ... e mais ${parsed.problems.length - 10}`)
  if (!parsed.rows.length) throw new Error('Nenhuma linha válida para importar.')
  if (parsed.rows.some((r) => !r.promotorCode)) {
    console.log('  Atenção: há linhas sem o código do colaborador (coluna "Cod."): a tabela de vínculos não consegue ligar essas linhas.')
  }

  if (linksOut) {
    const suggestions = await suggestLinks(parsed.rows)
    const head = ['Código TradePro', 'Nome no TradePro', 'Estado', 'Linhas no arquivo', 'Primeiro dia', 'Último dia', 'Linhas hoje no histórico', 'Nome no EFFEX (sugerido)', 'Situação no EFFEX', 'Como foi sugerido', 'Login no EFFEX', 'Observação']
    const lines = [
      head.map(csvCell).join(';'),
      ...suggestions.map((s) =>
        [s.code, s.names.join(' / '), s.states.join(' / '), s.rows, br(s.from), br(s.to), s.currentRows, s.userName, s.active == null ? '' : s.active ? 'ativo' : 'desligado', s.how, s.login, '']
          .map(csvCell)
          .join(';'),
      ),
    ]
    writeFileSync(linksOut, `﻿${lines.join('\n')}\n`)
    console.log(`\nTabela de vínculos sugerida (${suggestions.length} códigos) gravada em ${linksOut}. Confira a coluna "Login no EFFEX" (ou "sem usuário").`)
  }

  const links = linksIn ? await readLinks(linksIn) : null
  const report = await importTimeHistory(parsed.rows, { dryRun, links: links?.links })
  console.log(`\n${dryRun ? 'SIMULAÇÃO (nada foi gravado)' : 'Importado'}: ${report.rows} linhas, de ${report.from} a ${report.to} (${report.days} dias)`)
  if (!dryRun) console.log(`  ${report.replaced} linhas antigas dos colaboradores do arquivo foram trocadas`)
  console.log(`  visitadas: ${report.visited}   sem visita: ${report.withoutVisit}   check-out esquecido (> 12 h): ${report.forgottenCheckouts}`)

  const loginOf = (id: string | null) => (id ? (links?.logins.get(id) ?? 'ligado pelo nome') : null)
  console.log(`\nPromotores (${report.promotors.length}), ligados ${report.linkedBy === 'vinculos' ? 'pela tabela de vínculos' : 'pela regra de nomes (só sugestão: a importação usa a tabela de vínculos)'}:`)
  for (const p of report.promotors) {
    const who = loginOf(p.userId)
    console.log(`  ${who ? 'ok ' : '-- '} ${p.name}${p.codes.length ? ` [cód. ${p.codes.join(', ')}]` : ''} (${p.rows} linhas)  ${who ? `-> ${who}` : 'sem usuário'}`)
  }

  console.log(`\nComparação no período do arquivo (linhas no banco hoje -> linhas no arquivo):`)
  for (const c of report.comparison) {
    const note =
      c.inFile === 0 ? 'NÃO está no arquivo: as linhas dele ficam como estão' : c.before === 0 ? 'novo no histórico' : c.inFile < c.before ? 'ATENÇÃO: o arquivo tem MENOS linhas que o banco' : ''
    console.log(`  ${c.name.padEnd(34)} ${String(c.before).padStart(6)} -> ${c.inFile === 0 ? '     -' : String(c.inFile).padStart(6)}  ${note}`)
  }

  console.log(`\nClientes: ${report.clients.total} CPF/CNPJ no histórico, ${report.clients.linked} casam com o cadastro do EFFEX, ${report.clients.unlinked.length} não.`)
  if (report.clients.unlinked.length) {
    console.log('  Preencha o CPF/CNPJ no cadastro dos clientes (Clientes > Baixar planilha > coluna cpf_cnpj > Importar planilha).')
    if (unlinkedOut) {
      const lines = ['cpf_cnpj;nome;cidade;linhas', ...report.clients.unlinked.map((c) => [c.key, c.name, c.city ?? '', c.rows].map(csvCell).join(';'))]
      writeFileSync(unlinkedOut, `﻿${lines.join('\n')}\n`)
      console.log(`  Lista gravada em ${unlinkedOut}`)
    }
  }
}

main()
  .catch((e) => {
    console.error(`\nErro: ${e instanceof Error ? e.message : e}`)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())

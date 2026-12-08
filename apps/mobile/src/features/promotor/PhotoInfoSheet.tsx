import { useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Button, Field, Muted, Sheet, styles } from '@/components/ui'
import { photoTypeLabels } from '@/lib/format'
import { colors, space } from '@/lib/theme'
import type { PhotoType, VisitTask } from '@/lib/types'
import { ProductChooser } from './ProductChooser'

export type PhotoExtra = { taskId?: string; notes?: string; meta?: Record<string, unknown> }

/** Data completa: DD/MM/AAAA ou DD/MM/AA (ano 20AA). */
const FULL_DATE = /^(\d{2})\/(\d{2})\/(\d{2}|\d{4})$/

/** DD/MM/AAAA ou DD/MM/AA -> AAAA-MM-DD (ou null se incompleta ou inválida, como 31/02). */
function parseBrDate(text: string) {
  const m = text.trim().match(FULL_DATE)
  if (!m) return null
  const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3].length === 2 ? `20${m[3]}` : m[3])]
  // Conta pelo Date.UTC, sem ler texto de data: dia e mês que "transbordam" (31/02 vira 03/03) são recusados
  const d = new Date(Date.UTC(year, month - 1, day))
  if (month < 1 || month > 12 || d.getUTCDate() !== day || d.getUTCMonth() !== month - 1) return null
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** AAAA-MM-DD -> DD/MM/AAAA */
const brDate = (iso: string) => iso.split('-').reverse().join('/')

function maskDate(text: string) {
  const digits = text.replace(/\D/g, '').slice(0, 8)
  if (digits.length <= 2) return digits
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`
}

/** Informações pedidas antes de abrir a câmera (vencimento, atividade extra). */
export function PhotoInfoSheet({
  type,
  tasks,
  onClose,
  onContinue,
}: {
  type: PhotoType | null
  tasks: VisitTask[]
  onClose: () => void
  /** Abre a câmera e envia; a folha fica aberta até a foto ser tirada */
  onContinue: (extra: PhotoExtra) => Promise<void>
}) {
  // Vencimento: o produto vem da lista do catálogo (com o código) ou, sem resultado na busca, do nome digitado
  const [product, setProduct] = useState('')
  const [productCode, setProductCode] = useState<string | null>(null)
  const [choosing, setChoosing] = useState(false)
  const [expiry, setExpiry] = useState('')
  const [quantity, setQuantity] = useState('')
  const [notes, setNotes] = useState('')
  const [taskId, setTaskId] = useState<string | null>(null)
  // Câmera aberta: o botão mostra que está carregando e não abre outra
  const [busy, setBusy] = useState(false)

  // Limpa só ao abrir. O atendimento passa uma lista de atividades nova a cada vez que se redesenha (a cada 30 s, ao
  // abrir e fechar o teclado, ao recarregar o roteiro): com ela nas dependências, o formulário zerava enquanto o promotor
  // digitava, e a data de vencimento sumia
  useEffect(() => {
    if (!type) return
    setProduct('')
    setProductCode(null)
    setChoosing(false)
    setExpiry('')
    setQuantity('')
    setNotes('')
    setTaskId(tasks.find((t) => !t.done)?.id ?? null)
    setBusy(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type])

  if (!type) return null

  // O que falta preencher aparece embaixo do botão: com ele cinza e sem explicação, parecia que a câmera não abria
  let missing: string | null = null
  let extra: PhotoExtra = {}
  const iso = parseBrDate(expiry)
  const dateComplete = FULL_DATE.test(expiry)
  if (type === 'VENCIMENTO') {
    const qty = Number(quantity)
    if (product.trim().length < 2) missing = 'Escolha o produto.'
    else if (!dateComplete) missing = 'Digite a validade completa: dia, mês e ano (DD/MM/AAAA).'
    else if (!iso) missing = 'A validade não é uma data que existe. Confira o dia e o mês.'
    else if (!Number.isInteger(qty) || qty <= 0) missing = 'Informe a quantidade de unidades.'
    extra = {
      notes: notes.trim() || undefined,
      meta: { produto: product.trim(), ...(productCode ? { codigo: productCode } : {}), validade: iso, quantidade: qty },
    }
  } else if (type === 'ATIVIDADE_EXTRA') {
    if (!taskId && notes.trim().length < 5) missing = 'Escolha a atividade ou descreva o que foi feito (mínimo 5 caracteres).'
    extra = { taskId: taskId ?? undefined, notes: notes.trim() || undefined }
  }

  async function openCamera() {
    setBusy(true)
    try {
      await onContinue(extra)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet visible title={`Foto: ${photoTypeLabels[type]}`} onClose={onClose}>
      {type === 'VENCIMENTO' ? (
        <View style={{ gap: space.xs }}>
          <Text style={styles.label}>Produto</Text>
          <Pressable onPress={() => setChoosing(true)} style={[styles.input, { justifyContent: 'center' }]} accessibilityRole="button">
            <Text style={product ? styles.text : [styles.text, { color: colors.bordaCampo }]}>{product || 'Toque para escolher o produto'}</Text>
          </Pressable>
          {product ? <Muted>{productCode ? `Código ${productCode} · toque para trocar` : 'Nome digitado (fora da lista) · toque para trocar'}</Muted> : null}
          <ProductChooser
            visible={choosing}
            title="Produto com vencimento"
            hint="Toque no produto da foto de vencimento ou busque pelo nome ou código."
            onPick={(p) => {
              setProduct(p.name)
              setProductCode(p.code)
              setChoosing(false)
            }}
            onFreeText={(name) => {
              setProduct(name)
              setProductCode(null)
              setChoosing(false)
            }}
            onClose={() => setChoosing(false)}
          />
        </View>
      ) : null}
      {type === 'VENCIMENTO' ? (
        <>
          <Field
            label="Validade"
            value={expiry}
            onChangeText={(t) => setExpiry(maskDate(t))}
            placeholder="DD/MM/AAAA"
            keyboardType="number-pad"
            error={dateComplete && !iso ? 'Data inválida' : null}
            // Ano com 2 dígitos: mostra a data completa que vai ser gravada
            hint={iso && expiry.length === 8 ? `Validade: ${brDate(iso)}` : undefined}
          />
          <Field label="Quantidade" value={quantity} onChangeText={(t) => setQuantity(t.replace(/\D/g, ''))} placeholder="Unidades" keyboardType="number-pad" />
        </>
      ) : null}
      {type === 'ATIVIDADE_EXTRA' ? (
        <>
          <Text style={styles.label}>Qual atividade?</Text>
          {tasks.map((t) => (
            <Pressable key={t.id} onPress={() => setTaskId(t.id)} style={[styles.option, taskId === t.id && styles.optionActive]}>
              <Text style={styles.optionText}>
                {t.done ? '✓ ' : ''}
                {t.title}
              </Text>
              {t.description ? <Muted>{t.description}</Muted> : null}
            </Pressable>
          ))}
          <Pressable onPress={() => setTaskId(null)} style={[styles.option, taskId === null && styles.optionActive]}>
            <Text style={styles.optionText}>Outra atividade (descrever)</Text>
          </Pressable>
        </>
      ) : null}
      <Field
        label={type === 'ATIVIDADE_EXTRA' && !taskId ? 'Descrição da atividade' : 'Observação'}
        value={notes}
        onChangeText={setNotes}
        multiline
        placeholder={type === 'ATIVIDADE_EXTRA' && !taskId ? 'O que foi feito? (mínimo 5 caracteres)' : 'Opcional'}
      />
      <Button title="Abrir câmera" disabled={!!missing} missing={missing} loading={busy} onPress={() => void openCamera()} />
    </Sheet>
  )
}

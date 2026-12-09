import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Fragment, useEffect, useState } from 'react'
import { api, ApiError } from '../api'
import { fmtDate } from '../format'
import type { LateJustificationsOf, LateJustificationsOverview } from '../types'
import { Empty, ErrorBox, Field, Loading, Modal } from '../ui'

/**
 * Justificar pelo promotor (só administrador): o promotor ficou sem celular, por exemplo, e acumulou clientes de dias
 * anteriores que travam o app. O administrador escolhe os clientes, dá um motivo e um texto para todos, e a
 * justificativa já entra como Aceita (não desconta da aderência). O app do promotor destrava quando não sobra nenhum.
 */
export function JustifyForPromotorModal({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const qc = useQueryClient()
  const [promotorId, setPromotorId] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [reasonId, setReasonId] = useState('')
  const [text, setText] = useState('')
  const [confirming, setConfirming] = useState(false)

  const overview = useQuery({
    queryKey: ['late-justifications'],
    queryFn: () => api<LateJustificationsOverview>('/admin/late-justifications'),
  })
  const detail = useQuery({
    queryKey: ['late-justifications', promotorId],
    queryFn: () => api<LateJustificationsOf>(`/admin/late-justifications/${promotorId}`),
    enabled: !!promotorId,
  })
  const data = detail.data
  const allIds = data?.days.flatMap((d) => d.visits.map((v) => v.id)) ?? []

  // Ao abrir (ou recarregar) a lista de um promotor, todos os clientes vêm marcados
  useEffect(() => {
    setSelected(data ? data.days.flatMap((d) => d.visits.map((v) => v.id)) : [])
    setConfirming(false)
  }, [data])

  const min = data?.justificationMinLength ?? 0
  const textOk = text.trim().length >= min && text.trim().length > 0
  const ready = !!data && selected.length > 0 && !!reasonId && textOk

  const save = useMutation({
    mutationFn: () =>
      api<{ justified: number; accepted: number; remaining: number }>('/admin/late-justifications', {
        method: 'POST',
        body: { promotorId, visitIds: selected, reasonId, text: text.trim() },
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['late-justifications'] })
      qc.invalidateQueries({ queryKey: ['justifications'] })
      qc.invalidateQueries({ queryKey: ['dashboard'] })
      const name = data?.promotor.name ?? 'O promotor'
      onDone(
        r.remaining === 0
          ? `${r.justified} cliente(s) justificado(s) e aceito(s). ${name} não tem mais pendências: o app destrava ao atualizar a tela (puxar para baixo) ou abrir de novo.`
          : `${r.justified} cliente(s) justificado(s) e aceito(s). ${name} ainda tem ${r.remaining} cliente(s) sem justificativa, e o app continua travado.`,
      )
    },
    onError: (e) => {
      // A lista mudou (o promotor justificou pelo app enquanto isso): recarrega e pede para conferir de novo
      if (e instanceof ApiError && e.code === 'ROTEIRO_MUDOU') detail.refetch()
      setConfirming(false)
    },
  })

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  const toggleDay = (ids: string[]) => {
    const all = ids.every((id) => selected.includes(id))
    setSelected((s) => (all ? s.filter((x) => !ids.includes(x)) : [...new Set([...s, ...ids])]))
  }
  const reasonLabel = data?.reasons.find((r) => r.id === reasonId)?.label
  const days = data?.days.filter((d) => d.visits.some((v) => selected.includes(v.id))).length ?? 0

  return (
    <Modal
      wide
      title="Justificar pelo promotor"
      onClose={onClose}
      footer={
        confirming ? (
          <>
            <span className="small" style={{ flex: 1 }}>
              Confirma justificar <strong>{selected.length}</strong> cliente(s) de <strong>{days}</strong> dia(s) de <strong>{data?.promotor.name}</strong> com o motivo{' '}
              <strong>{reasonLabel}</strong>, já como <strong>Aceita</strong>? Não dá para desfazer por aqui (a decisão pode ser mudada para Recusada na lista até o mês fechar).
            </span>
            <button className="btn" disabled={save.isPending} onClick={() => setConfirming(false)}>
              Voltar
            </button>
            <button className="btn approve" disabled={save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? 'Gravando…' : 'Confirmar'}
            </button>
          </>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button className="btn primary" disabled={!ready} onClick={() => setConfirming(true)}>
              Justificar {selected.length > 0 ? `${selected.length} cliente(s)` : ''} e aceitar
            </button>
          </>
        )
      }
    >
      <p className="small muted" style={{ marginTop: 0 }}>
        Para quando o promotor não consegue justificar pelo app (ficou sem celular, por exemplo). Os clientes escolhidos recebem o mesmo motivo e texto, ficam registrados como
        justificados por você e já entram como <strong>Aceita</strong> (não descontam da aderência; o supervisor não muda). Só aparecem os clientes de dias anteriores que travam o
        app.
      </p>
      {overview.isLoading && <Loading />}
      <ErrorBox error={overview.error} />
      {overview.data && overview.data.promotores.length === 0 && <Empty>Nenhum promotor com o app travado por falta de justificativa.</Empty>}
      {overview.data && overview.data.promotores.length > 0 && (
        <Field label="Promotor">
          <select
            className="input"
            value={promotorId}
            onChange={(e) => {
              setPromotorId(e.target.value)
              save.reset()
            }}
          >
            <option value="">Escolha o promotor</option>
            {overview.data.promotores.map((p) => (
              <option key={p.promotor.id} value={p.promotor.id}>
                {p.promotor.name}: {p.count} cliente(s)
                {p.from ? `, ${fmtDate(p.from)} a ${fmtDate(p.to)}` : ''}
              </option>
            ))}
          </select>
        </Field>
      )}
      {promotorId && detail.isLoading && <Loading />}
      <ErrorBox error={detail.error} />
      {data && data.count === 0 && <Empty>{data.promotor.name} não tem mais clientes para justificar.</Empty>}
      {data && data.count > 0 && (
        <>
          <div className="form-grid" style={{ marginTop: 'var(--esp-3)' }}>
            <Field label="Motivo (para todos)">
              <select className="input" value={reasonId} disabled={confirming} onChange={(e) => setReasonId(e.target.value)}>
                <option value="">Escolha o motivo</option>
                {data.reasons.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={`Justificativa (para todos, mínimo ${min} caracteres)`} className="full">
              <textarea
                className="input"
                value={text}
                maxLength={2000}
                disabled={confirming}
                placeholder="Ex.: Promotora ficou sem celular de 01/12 a 08/12."
                onChange={(e) => setText(e.target.value)}
              />
              {text.length > 0 && !textOk && (
                <span className="small" style={{ color: 'var(--nao-feito)' }}>
                  Faltam {min - text.trim().length} caractere(s).
                </span>
              )}
            </Field>
          </div>
          <div className="toolbar" style={{ marginTop: 'var(--esp-3)' }}>
            <strong className="num">
              {selected.length} de {allIds.length} cliente(s) marcado(s)
            </strong>
            <button className="btn small" disabled={confirming} onClick={() => setSelected(allIds)}>
              Marcar todos
            </button>
            <button className="btn small" disabled={confirming} onClick={() => setSelected([])}>
              Desmarcar todos
            </button>
          </div>
          <div className="table-wrap" style={{ maxHeight: 360, overflow: 'auto' }}>
            <table className="data">
              <tbody>
                {data.days.map((d) => {
                  const ids = d.visits.map((v) => v.id)
                  const dayAll = ids.every((id) => selected.includes(id))
                  return (
                    <Fragment key={d.date}>
                      <tr>
                        <th style={{ width: 32 }}>
                          <input type="checkbox" aria-label={`Marcar o dia ${fmtDate(d.date)}`} disabled={confirming} checked={dayAll} onChange={() => toggleDay(ids)} />
                        </th>
                        <th colSpan={2}>
                          {fmtDate(d.date)} · {d.visits.length} cliente(s)
                        </th>
                      </tr>
                      {d.visits.map((v) => (
                        <tr key={v.id} className={selected.includes(v.id) ? 'selected' : undefined}>
                          <td>
                            <input type="checkbox" aria-label={`Marcar ${v.client.name}`} disabled={confirming} checked={selected.includes(v.id)} onChange={() => toggle(v.id)} />
                          </td>
                          <td>{v.client.name}</td>
                          <td className="small muted">{v.client.city ?? ''}</td>
                        </tr>
                      ))}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      <ErrorBox error={save.error} />
    </Modal>
  )
}

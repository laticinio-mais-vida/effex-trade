import { useEffect, useState } from 'react'
import { Banner, CabecalhoSecao, CartaoItem } from '@/components/ui'
import { AccountScreen } from '@/features/AccountScreen'
import { useDay } from '@/features/promotor/DayContext'
import { flushQueue, isExpoGo, pendingPings } from '@/lib/tracking'
import type { TomIcone } from '@/lib/theme'

const modeLabels = { background: 'Ativo (segundo plano)', foreground: 'Ativo só com o app aberto', off: 'Desligado' }
/** Tom do ícone do rastreamento: verde ligado, âmbar só com o app aberto, vermelho desligado */
const modeTons: Record<keyof typeof modeLabels, TomIcone> = { background: 'verde', foreground: 'ambar', off: 'vermelho' }

/** Conta do promotor: a Conta comum, com o rastreamento (envio da localização) no card padrão. */
export default function Conta() {
  const { tracking } = useDay()
  const [queued, setQueued] = useState(0)

  useEffect(() => {
    void flushQueue().then(() => pendingPings().then(setQueued))
  }, [])

  return (
    <AccountScreen
      extra={
        <>
          <CabecalhoSecao titulo="Rastreamento" />
          <CartaoItem
            icone="location-outline"
            tomIcone={modeTons[tracking.mode]}
            sobre="Situação"
            titulo={modeLabels[tracking.mode]}
            descricao={queued > 0 ? `${queued} posição(ões) aguardando internet para envio.` : null}
          >
            {tracking.reason || isExpoGo ? (
              <>
                {tracking.reason ? <Banner tone="warning" text={tracking.reason} /> : null}
                {isExpoGo ? <Banner tone="info" text="Você está usando o Expo Go (teste). No app instalado, a localização é enviada mesmo com a tela desligada." /> : null}
              </>
            ) : null}
          </CartaoItem>
        </>
      }
    />
  )
}

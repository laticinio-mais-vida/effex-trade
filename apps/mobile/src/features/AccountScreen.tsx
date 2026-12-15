import { useRouter } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Alert, StyleSheet, View } from 'react-native'
import { Banner, Button, CartaoItem, Field, ListaAcoes, Screen, Sheet } from '@/components/ui'
import { AppVersionCard } from '@/features/AppVersionCard'
import { api, errorMessage } from '@/lib/api'
import { roleLabels, useAuth } from '@/lib/auth'
import { sentir } from '@/lib/motion'
import { useOutbox } from '@/lib/offline/outbox'
import { space } from '@/lib/theme'

/**
 * Conta (a mesma para promotor, supervisor e vendedor): quem é a pessoa num card simples, o que o módulo acrescenta
 * (`extra`, ex.: o rastreamento do promotor), a versão do app e, no fim, as opções numa lista (Trocar senha, que abre a
 * folha flutuante, e Sair).
 */
export function AccountScreen({ extra }: { extra?: ReactNode }) {
  const { user, logout } = useAuth()
  const router = useRouter()
  const outbox = useOutbox()
  const [trocando, setTrocando] = useState(false)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  if (!user) return null

  function abrirSenha() {
    setMsg(null)
    setTrocando(true)
  }

  function fecharSenha() {
    setTrocando(false)
    setCurrent('')
    setNext('')
  }

  async function changePassword() {
    setBusy(true)
    setMsg(null)
    try {
      await api('/auth/password', { body: { current, next } })
      // Deu certo: a folha fecha e o aviso aparece na tela, junto com o retorno tátil
      fecharSenha()
      sentir.sucesso()
      setMsg({ ok: true, text: 'Senha alterada.' })
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen>
      <CartaoItem
        icone="person-outline"
        sobre={roleLabels[user.role]}
        titulo={user.name}
        descricao={[`Login ${user.login}`, user.supervisor ? `Supervisor: ${user.supervisor.name}` : null].filter(Boolean).join(' · ')}
      />
      {extra}
      <AppVersionCard />
      <View style={estilos.opcoes}>
        {msg?.ok && !trocando ? <Banner tone="success" text={msg.text} /> : null}
        <ListaAcoes
          acoes={[
            { titulo: 'Trocar senha', onPress: abrirSenha },
            { titulo: outbox.pending > 0 ? `Envios pendentes (${outbox.pending})` : 'Envios pendentes', onPress: () => router.push('/envios') },
            {
              titulo: 'Sair',
              perigo: true,
              onPress: () => {
                // O que foi feito sem internet está guardado neste celular, no nome deste usuário: sair antes do envio deixa o
                // trabalho parado aqui até ele entrar de novo
                if (outbox.pending > 0) {
                  return Alert.alert(
                    'Há registros não enviados',
                    `${outbox.pending} ${outbox.pending === 1 ? 'registro feito' : 'registros feitos'} sem internet ainda ${outbox.pending === 1 ? 'está' : 'estão'} só neste celular. Conecte à internet e espere o envio terminar antes de sair.`,
                    [
                      { text: 'Fechar', style: 'cancel' },
                      { text: 'Ver envios pendentes', onPress: () => router.push('/envios') },
                    ],
                  )
                }
                Alert.alert('Sair do app?', user.role === 'PROMOTOR' ? 'O envio da sua localização será interrompido.' : undefined, [
                  { text: 'Cancelar', style: 'cancel' },
                  { text: 'Sair', style: 'destructive', onPress: () => void logout() },
                ])
              },
            },
          ]}
        />
      </View>

      <Sheet visible={trocando} title="Trocar senha" onClose={fecharSenha} flutuante>
        <Field label="Senha atual" value={current} onChangeText={setCurrent} secureTextEntry />
        <Field label="Nova senha" value={next} onChangeText={setNext} secureTextEntry hint="Mínimo de 6 caracteres" />
        {msg && !msg.ok ? <Banner tone="danger" text={msg.text} /> : null}
        <Button
          title="Salvar nova senha"
          onPress={changePassword}
          loading={busy}
          disabled={!current || next.length < 6}
          missing={!current ? 'Digite a senha atual' : 'A nova senha precisa de pelo menos 6 caracteres'}
        />
      </Sheet>
    </Screen>
  )
}

const estilos = StyleSheet.create({
  // A lista de opções fica um pouco mais afastada do que vem antes (como no fim do Atendimento)
  opcoes: { gap: space.sm, marginTop: space.md },
})

import * as Application from 'expo-application'
import * as Updates from 'expo-updates'
import { useState } from 'react'
import { Text } from 'react-native'
import { Banner, Button, CabecalhoSecao, CartaoItem } from '@/components/ui'
import { ApkInstallActions } from '@/features/ApkUpdate'
import { checkApk, formatMb, useApkUpdate } from '@/lib/apkUpdate'
import { apiUrl } from '@/lib/config'
import { formatDateTime } from '@/lib/format'
import { type } from '@/lib/theme'
import { applyUpdate, downloadUpdate, updatesEnabled } from '@/lib/updates'

/**
 * Tela Conta: versão instalada, código em uso e o botão que busca e aplica a atualização na hora (no card padrão: o
 * resultado da busca vai no rodapé, em texto colorido, ao lado do botão). Com APK novo publicado, o card mostra a
 * versão nova e o botão de instalar o app novo (que já traz o código mais recente).
 */
export function AppVersionCard() {
  const { currentlyRunning, isUpdatePending, isChecking, isDownloading } = Updates.useUpdates()
  const apk = useApkUpdate()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const servidor = `Servidor: ${apiUrl()}`

  async function update() {
    setBusy(true)
    setMsg(null)
    try {
      // APK novo publicado: aparece o botão de instalar no lugar deste
      if (await checkApk(true).catch(() => null)) return
      if (!isUpdatePending && !(await downloadUpdate())) {
        setMsg({ ok: true, text: 'Você já está na versão mais recente.' })
        return
      }
      await applyUpdate()
    } catch {
      setMsg({ ok: false, text: 'Não foi possível buscar a atualização. Verifique a internet e tente de novo.' })
    } finally {
      setBusy(false)
    }
  }

  if (!updatesEnabled) {
    return (
      <>
        <CabecalhoSecao titulo="Versão do app" />
        <CartaoItem
          icone="phone-portrait-outline"
          titulo="Versão de teste (Expo Go)"
          descricao={`As atualizações só funcionam no app instalado (APK).\n${servidor}`}
        />
      </>
    )
  }

  const running = currentlyRunning.isEmbeddedLaunch
    ? 'o que veio no APK'
    : `atualização de ${formatDateTime(currentlyRunning.createdAt?.toISOString())} (${currentlyRunning.updateId?.slice(0, 8)})`

  return (
    <>
      <CabecalhoSecao titulo="Versão do app" />
      <CartaoItem
        icone="phone-portrait-outline"
        titulo={`App ${Application.nativeApplicationVersion} (build ${Application.nativeBuildVersion})`}
        descricao={`Código: ${running}\n${servidor}`}
        status={!apk.info && msg ? { texto: msg.text, tom: msg.ok ? 'feito' : 'naoFeito' } : null}
        acao={
          apk.info ? null : (
            <Button
              title={isUpdatePending ? 'Reiniciar e aplicar atualização' : 'Buscar atualização'}
              icone="arrow-forward"
              iconeDepois
              small
              onPress={update}
              loading={busy || isChecking || isDownloading}
            />
          )
        }
      >
        {currentlyRunning.isEmergencyLaunch || apk.info ? (
          <>
            {currentlyRunning.isEmergencyLaunch ? <Banner tone="warning" text="A última atualização não abriu; o app voltou para o código que veio no APK." /> : null}
            {apk.info ? (
              <>
                <Text style={type.tituloAtividade}>
                  Nova versão do app: {apk.info.version} (build {apk.info.build})
                </Text>
                <Text style={type.secundario}>{formatMb(apk.info.size)}. Na tela do Android, toque em Instalar; o login continua.</Text>
                {apk.info.message ? <Text style={type.texto}>{apk.info.message}</Text> : null}
                <ApkInstallActions />
              </>
            ) : null}
          </>
        ) : null}
      </CartaoItem>
    </>
  )
}

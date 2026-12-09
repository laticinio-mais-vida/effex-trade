/** Versão mostrada na tela Conta: a mesma do app.json (version e android.versionCode). */
import config from '../app.json'

export const nativeApplicationVersion = config.expo.version
export const nativeBuildVersion = String(config.expo.android.versionCode)
export const applicationId = config.expo.android.package

/**
 * Metro para rodar o app do celular no navegador (só para gravar o tutorial; o app de verdade não usa este arquivo).
 * Troca, na plataforma web, os módulos que dependem do aparelho (câmera, GPS, alerta, cofre do token, notificações)
 * pelos adaptadores da pasta web-shims. O código do app (apps/mobile/src) é usado sem nenhuma mudança.
 */
const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
const shim = (name) => ({ type: 'sourceFile', filePath: path.join(__dirname, 'web-shims', `${name}.js`) })

const replaced = {
  'expo-secure-store': 'expo-secure-store',
  'expo-file-system': 'expo-file-system',
  'expo-file-system/legacy': 'expo-file-system-legacy',
  'expo-image-picker': 'expo-image-picker',
  'expo-image-manipulator': 'expo-image-manipulator',
  'expo-location': 'expo-location',
  'expo-task-manager': 'expo-task-manager',
  'expo-notifications': 'expo-notifications',
  'expo-updates': 'expo-updates',
  'expo-application': 'expo-application',
  'expo-battery': 'expo-battery',
  'expo-intent-launcher': 'expo-intent-launcher',
}

const insideApp = (file) => !file.includes(`${path.sep}node_modules${path.sep}`) && !file.includes(`${path.sep}web-shims${path.sep}`)
const rnwAlert = /react-native-web[\\/]dist[\\/](cjs[\\/])?exports[\\/]Alert[\\/]index\.js$/

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && replaced[moduleName] && insideApp(context.originModulePath)) return shim(replaced[moduleName])
  const resolved = context.resolveRequest(context, moduleName, platform)
  if (platform === 'web' && resolved.type === 'sourceFile' && rnwAlert.test(resolved.filePath)) return shim('alert')
  return resolved
}

module.exports = config

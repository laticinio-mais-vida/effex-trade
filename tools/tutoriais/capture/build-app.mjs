/**
 * Compila o app do celular para navegador, só para a gravação do tutorial. Saída: out/mobile-web/dist.
 *
 * Trabalha numa cópia de apps/mobile (o app de verdade não é tocado): copia o código, instala as dependências do app
 * mais as duas que só a versão de navegador usa (react-native-web e @expo/metro-runtime, nas versões que o Expo
 * instalado pede) e exporta com o metro.config.js desta pasta, que troca câmera, GPS, alerta e afins pelos adaptadores
 * de web-shims.
 *
 * Uso: node capture/build-app.mjs      (a primeira vez demora alguns minutos: instala as dependências do app)
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const APP = path.resolve(ROOT, '..', '..', 'apps', 'mobile')
const WORK = path.join(ROOT, 'out', 'mobile-web')
/** O que o app precisa para compilar. O .env do app fica de fora: a gravação usa o endereço padrão (veja harness.mjs). */
const FROM_APP = ['app.config.js', 'app.json', 'assets', 'fingerprint.config.js', 'google-services.json', 'package.json', 'package-lock.json', 'src', 'tsconfig.json']
const FROM_HERE = ['metro.config.js', 'web-shims']
const WEB_ONLY = ['react-native-web', '@expo/metro-runtime']

const run = (command, args, env = {}) => execFileSync(command, args, { cwd: WORK, stdio: 'inherit', env: { ...process.env, ...env } })

function copy(base, names) {
  for (const name of names) {
    const source = path.join(base, name)
    const target = path.join(WORK, name)
    fs.rmSync(target, { recursive: true, force: true })
    if (fs.existsSync(source)) fs.cpSync(source, target, { recursive: true })
  }
}

fs.mkdirSync(WORK, { recursive: true })
copy(APP, FROM_APP)
copy(ROOT, FROM_HERE)

// as versões de navegador vêm da tabela do próprio Expo, que só existe depois da primeira instalação
const bundled = path.join(WORK, 'node_modules', 'expo', 'bundledNativeModules.json')
if (!fs.existsSync(bundled)) run('npm', ['install', '--no-audit', '--no-fund'])
const versions = JSON.parse(fs.readFileSync(bundled, 'utf8'))
const manifestFile = path.join(WORK, 'package.json')
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
for (const name of WEB_ONLY) {
  if (!versions[name]) throw new Error(`O Expo instalado não informa a versão de ${name}.`)
  manifest.dependencies[name] ??= versions[name]
}
fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`)
run('npm', ['install', '--no-audit', '--no-fund'])

fs.rmSync(path.join(WORK, 'dist'), { recursive: true, force: true })
run('npx', ['expo', 'export', '--platform', 'web', '--output-dir', 'dist'], { CI: '1', EXPO_NO_TELEMETRY: '1' })
console.log(`App compilado em ${path.join(WORK, 'dist')}`)

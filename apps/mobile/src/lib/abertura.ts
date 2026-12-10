import * as SplashScreen from 'expo-splash-screen'

// A imagem fixa do Android (etiqueta com EFFEX e Trade) fica até o app saber para onde vai: logado, sai quando o
// destino é o módulo; sem sessão, sai no primeiro quadro da abertura do login, que é idêntico a ela. Uma vez só.

let escondida: Promise<void> | null = null

/** Tira a imagem fixa do Android. Pode ser chamada de vários lugares: só a primeira vale. */
export function esconderAbertura() {
  if (!escondida) escondida = SplashScreen.hideAsync().catch(() => {})
  return escondida
}

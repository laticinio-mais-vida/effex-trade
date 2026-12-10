/**
 * Alerta do Android simulado para o app rodando no navegador (gravação do tutorial).
 * O Alert do react-native-web não faz nada. Este abre um diálogo com a aparência do alerta do Android, com os mesmos
 * botões e a mesma ordem: com três botões o primeiro fica à esquerda (neutro), os outros dois à direita.
 */
const ACCENT = '#00796B'

function node(tag, css, text) {
  const el = document.createElement(tag)
  el.style.cssText = css
  if (text != null) el.textContent = text
  return el
}

function alert(title, message, buttons, options) {
  if (typeof document === 'undefined') return
  const list = (buttons && buttons.length > 0 ? buttons : [{ text: 'OK' }]).slice(0, 3)
  const overlay = node(
    'div',
    'position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.5);font-family:Roboto,"Public Sans",system-ui,sans-serif;',
  )
  overlay.setAttribute('data-alert', '')
  const card = node(
    'div',
    'width:calc(100% - 56px);max-width:320px;box-sizing:border-box;padding:22px 0 8px;background:#fff;border-radius:6px;box-shadow:0 12px 32px rgba(0,0,0,0.35);',
  )
  card.setAttribute('role', 'alertdialog')
  if (title) card.appendChild(node('div', 'padding:0 24px;font-size:20px;line-height:26px;font-weight:500;color:#1f1f1f;', title))
  if (message) {
    card.appendChild(node('div', `padding:${title ? 12 : 0}px 24px 0;font-size:16px;line-height:22px;color:#5c5c5c;white-space:pre-wrap;`, message))
  }
  const row = node('div', 'display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:4px;padding:18px 12px 0;')
  const close = (after) => {
    overlay.remove()
    if (after) setTimeout(after, 0)
  }
  list.forEach((button, index) => {
    const el = node(
      'div',
      `cursor:pointer;min-width:48px;padding:10px 12px;border-radius:4px;font-size:14px;line-height:16px;font-weight:500;letter-spacing:0.04em;text-transform:uppercase;text-align:center;color:${ACCENT};`,
      button.text ?? 'OK',
    )
    el.setAttribute('role', 'button')
    if (list.length === 3 && index === 0) el.style.marginRight = 'auto'
    el.addEventListener('click', (event) => {
      event.stopPropagation()
      close(button.onPress)
    })
    row.appendChild(el)
  })
  card.appendChild(row)
  card.addEventListener('click', (event) => event.stopPropagation())
  overlay.addEventListener('click', () => {
    if (options?.cancelable) close(options.onDismiss)
  })
  overlay.appendChild(card)
  document.body.appendChild(overlay)
}

export default { alert }

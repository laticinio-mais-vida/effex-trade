import L from 'leaflet'

/** Casa do promotor: pino marinho com uma casinha (cadastro e trajeto do dia na quilometragem). */
export const homeIcon = L.divIcon({
  className: '',
  html: '<div class="pin marinho"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M12 3 2 12h3v8h5v-6h4v6h5v-8h3z"/></svg></div>',
  iconSize: [26, 26],
  iconAnchor: [13, 13],
  popupAnchor: [0, -14],
})

/** Pino na cor do status; "não feito" fica cinza enquanto o dia está aberto e vermelho nos dias anteriores. */
export function pinIcon(status: string, label: string | number, dayOpen: boolean) {
  const cls = `pin ${status}${dayOpen && status === 'PENDENTE' ? ' aberto' : ''}`
  return L.divIcon({ className: '', html: `<div class="${cls}">${label}</div>`, iconSize: [26, 26], iconAnchor: [13, 13], popupAnchor: [0, -14] })
}

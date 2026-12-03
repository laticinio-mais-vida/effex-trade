import L from 'leaflet'

/** Pino na cor do status; "não feito" fica cinza enquanto o dia está aberto e vermelho nos dias anteriores. */
export function pinIcon(status: string, label: string | number, dayOpen: boolean) {
  const cls = `pin ${status}${dayOpen && status === 'PENDENTE' ? ' aberto' : ''}`
  return L.divIcon({ className: '', html: `<div class="${cls}">${label}</div>`, iconSize: [26, 26], iconAnchor: [13, 13], popupAnchor: [0, -14] })
}

import { useEffect } from 'react'
import { useMap, useMapEvents } from 'react-leaflet'

/** Clique no mapa marca o ponto (cadastro do cliente e da casa do promotor). */
export function PickLocation({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onPick(e.latlng.lat, e.latlng.lng) })
  return null
}

/** Centraliza o mapa quando muda o alvo (o ponto marcado ou, sem ele, a cidade). */
export function Recenter({ lat, lng, zoom, target }: { lat: number; lng: number; zoom: number; target: string }) {
  const map = useMap()
  useEffect(() => {
    map.setView([lat, lng], Math.max(map.getZoom(), zoom))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target])
  return null
}

import type { Client, JustificationReason, PermissionRequest, Photo, Product, ScheduledVisit, User, Visit, VisitSession } from '../db'
import { fromDbDate } from '../lib/dates'
import { publicUrl } from './storage'

export const productRef = (p: Product) => ({ id: p.id, code: p.code, name: p.name, brand: p.brand })

export function serializePhoto(photo: Photo & { products?: { product: Product }[] }) {
  return {
    id: photo.id,
    visitId: photo.visitId,
    type: photo.type,
    taskId: photo.taskId,
    url: publicUrl(photo.path),
    takenAt: photo.takenAt,
    latitude: photo.latitude,
    longitude: photo.longitude,
    notes: photo.notes,
    meta: photo.meta,
    products: photo.products?.map((pp) => productRef(pp.product)),
  }
}

export function serializeClient(client: Client & { geofenceExemptBy?: { name: string } | null }) {
  return {
    id: client.id,
    /** Nome fantasia */
    name: client.name,
    /** Razão social */
    legalName: client.legalName,
    /** CPF/CNPJ (só dígitos) */
    document: client.document,
    city: client.city,
    state: client.state,
    latitude: client.latitude,
    longitude: client.longitude,
    /** ERP: a sincronização atualiza; PAINEL: editada no painel, a sincronização não muda */
    locationSource: client.locationSource,
    active: client.active,
    /** Código no ERP: com ele, nome, razão social, cidade, UF e situação vêm da sincronização */
    erpId: client.erpId,
    /** Dispensado da cerca eletrônica: check-in e check-out de qualquer lugar */
    geofenceExempt: client.geofenceExempt,
    geofenceExemptAt: client.geofenceExemptAt,
    /** Quem ligou ou desligou a dispensa (só quando a rota inclui) */
    geofenceExemptBy: client.geofenceExemptBy?.name ?? null,
  }
}

export function serializeUser(
  user: Pick<User, 'id' | 'name' | 'login' | 'email' | 'phone' | 'role' | 'active' | 'supervisorId' | 'createdAt'> & { areas?: { state: string; city: string | null }[] },
) {
  return {
    id: user.id,
    name: user.name,
    login: user.login,
    email: user.email,
    phone: user.phone,
    role: user.role,
    active: user.active,
    supervisorId: user.supervisorId,
    /** Cidades atendidas (sem cidade = a UF inteira) */
    areas: user.areas?.map((a) => ({ state: a.state, city: a.city })),
    createdAt: user.createdAt,
  }
}

/** Endereço do promotor; null quando nada foi preenchido. Só o administrador recebe (é dado pessoal). */
export function serializeAddress(
  user: Pick<
    User,
    'addressZip' | 'addressStreet' | 'addressNumber' | 'addressComplement' | 'addressDistrict' | 'addressCity' | 'addressState' | 'addressLat' | 'addressLng'
  >,
) {
  const address = {
    /** CEP só com os 8 dígitos */
    zip: user.addressZip,
    street: user.addressStreet,
    number: user.addressNumber,
    complement: user.addressComplement,
    district: user.addressDistrict,
    city: user.addressCity,
    state: user.addressState,
    /** Onde fica a casa no mapa: com ela, o km do dia soma a ida e a volta de casa */
    latitude: user.addressLat,
    longitude: user.addressLng,
  }
  return Object.values(address).some((v) => v != null && v !== '') ? address : null
}

type VisitWithRelations = Visit & {
  client: Client
  photos?: (Photo & { products?: { product: Product }[] })[]
  ruptures?: { product: Product }[]
  sessions?: VisitSession[]
  justificationReason?: JustificationReason | null
  requests?: PermissionRequest[]
  scheduledVisit?: (ScheduledVisit & { createdBy: { name: string } }) | null
  /** Para a cerca desligada no dia inteiro (botão de Roteiros) */
  workDay?: { geofenceOff: boolean } | null
}

/**
 * Visita para os apps. Os botões de cerca e ordem (do roteiro ou mudados só hoje pelo supervisor) chegam nos campos que
 * o app já usa para as mesmas regras, e assim valem também no app que ainda não os conhece: a cerca desligada (no
 * cliente ou no dia) em client.geofenceExempt (o cliente dispensado da cerca no cadastro tem as mesmas regras) e a ordem
 * desligada no cliente em routeOrderWaived (o cliente liberado da ordem também). geofenceOff, routeOrderOff e
 * clientGeofenceExempt são os valores de cada um, para os botões do app do supervisor.
 */
export function serializeVisit(visit: VisitWithRelations) {
  const geofenceOff = visit.geofenceOff || !!visit.workDay?.geofenceOff
  return {
    id: visit.id,
    date: fromDbDate(visit.date),
    position: visit.position,
    origin: visit.origin,
    /** Cliente adiantado (origem ADIANTADA): a data do roteiro de onde ele veio */
    advancedFrom: visit.advancedFrom ? fromDbDate(visit.advancedFrom) : null,
    status: visit.status,
    /** Estrutura do atendimento (etapas) */
    modules: visit.modules,
    client: { ...serializeClient(visit.client), geofenceExempt: visit.client.geofenceExempt || geofenceOff },
    checkinAt: visit.checkinAt,
    checkinDistance: visit.checkinDistance,
    checkoutAt: visit.checkoutAt,
    geofenceWaived: visit.geofenceWaived,
    /** Check-in fora do raio aceito porque o cliente está dispensado da cerca */
    checkinWithoutGeofence: visit.checkinWithoutGeofence,
    /** Check-in fora da cerca sem liberação: o check-out espera o supervisor liberar a cerca */
    checkinOutsideGeofence: visit.checkinOutsideGeofence,
    /** Localização do cliente atualizada pelo promotor neste atendimento (com a cerca liberada) */
    clientLocationUpdatedAt: visit.clientLocationUpdatedAt,
    photosWaived: visit.photosWaived,
    routeOrderWaived: visit.routeOrderWaived || visit.routeOrderOff,
    /** Cerca eletrônica desligada neste cliente (o botão do cliente; o do dia vem no dia) */
    geofenceOff: visit.geofenceOff,
    /** Ordem do roteiro desligada neste cliente */
    routeOrderOff: visit.routeOrderOff,
    /** Cliente dispensado da cerca no cadastro (client.geofenceExempt junta este com os botões de cerca) */
    clientGeofenceExempt: visit.client.geofenceExempt,
    autoClosed: visit.autoClosed,
    ruptureConfirmedAt: visit.ruptureConfirmedAt,
    stockConfirmedAt: visit.stockConfirmedAt,
    ruptures: visit.ruptures?.map((r) => productRef(r.product)),
    /** Aberturas do atendimento (mais de uma quando o cliente foi reaberto no dia) */
    sessions: visit.sessions?.map((x) => ({ checkinAt: x.checkinAt, checkoutAt: x.checkoutAt, autoClosed: x.autoClosed })),
    justification: visit.justifiedAt
      ? { reasonId: visit.justificationReasonId, reason: visit.justificationReason?.label ?? null, text: visit.justificationText, at: visit.justifiedAt }
      : null,
    notes: visit.notes,
    replacesVisitId: visit.replacesVisitId,
    photos: visit.photos?.map(serializePhoto),
    requests: visit.requests?.map((r) => ({ id: r.id, type: r.type, status: r.status, createdAt: r.createdAt, decisionNote: r.decisionNote })),
    /** Incluída pelo supervisor como visita pontual (com o recado dele ao promotor) */
    scheduled: visit.scheduledVisit ? { id: visit.scheduledVisit.id, note: visit.scheduledVisit.note, createdBy: visit.scheduledVisit.createdBy.name } : undefined,
  }
}

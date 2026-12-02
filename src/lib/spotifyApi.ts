import type { EnlaceSpotify } from './enlaces'
import { desconectarSpotify, tokenSpotify } from './spotifyAuth'

// Web API de Spotify para controlar la reproducción en la app del usuario (requiere Premium).

export type CodigoError = 'sin-dispositivo' | 'premium' | 'sin-permiso' | 'desconectado' | 'limite' | 'sin-volumen' | 'no-legible' | 'otro'

const MENSAJES: Record<CodigoError, string> = {
  'sin-dispositivo':
    'No encuentro Spotify abierto. Abre la app de Spotify en este móvil o en tu ordenador y vuelve a pulsar la tarjeta.',
  premium: 'Controlar Spotify desde aquí necesita una cuenta Premium.',
  'sin-permiso':
    'Spotify no deja usar tu cuenta con esta app. Añádela en developer.spotify.com › tu app › User Management y vuelve a conectar.',
  desconectado: 'La conexión con Spotify ha caducado. Pulsa «Conectar Spotify» de nuevo.',
  limite: 'Spotify pide ir más despacio. Espera un momento y vuelve a intentarlo.',
  'sin-volumen': 'Este dispositivo de Spotify no permite cambiar el volumen desde DFY. Ajústalo en la app de Spotify.',
  'no-legible':
    'Spotify no deja leer las canciones de esta playlist: solo se pueden leer las tuyas o colaborativas (si es tuya y privada, desconecta y vuelve a conectar Spotify para dar permiso de lectura). La playlist se puede reproducir igualmente.',
  otro: 'Spotify no ha respondido. Inténtalo de nuevo en unos segundos.',
}

export class ErrorSpotify extends Error {
  constructor(
    public codigo: CodigoError,
    /** Segundos de espera que pide Spotify (error «limite»). */
    public esperar = 0,
  ) {
    super(MENSAJES[codigo])
  }
}

async function llamar(ruta: string, init: RequestInit = {}): Promise<Response> {
  const token = await tokenSpotify()
  if (!token) throw new ErrorSpotify('desconectado')
  let r: Response
  try {
    r = await fetch(`https://api.spotify.com/v1${ruta}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    })
  } catch {
    throw new ErrorSpotify('otro')
  }
  if (r.status === 401) {
    desconectarSpotify()
    throw new ErrorSpotify('desconectado')
  }
  if (r.status === 429) throw new ErrorSpotify('limite', Number(r.headers.get('Retry-After')) || 1)
  if (r.status === 403) {
    const j = (await r.json().catch(() => ({}))) as { error?: { reason?: string } }
    const motivo = j.error?.reason ?? ''
    if (motivo === 'PREMIUM_REQUIRED') throw new ErrorSpotify('premium')
    if (motivo === 'VOLUME_CONTROL_DISALLOW') throw new ErrorSpotify('sin-volumen')
    throw new ErrorSpotify('sin-permiso')
  }
  if (r.status === 404) throw new ErrorSpotify('sin-dispositivo')
  if (!r.ok) throw new ErrorSpotify('otro')
  return r
}

export interface Dispositivo {
  id: string
  nombre: string
  tipo: string
  activo: boolean
  /** Volumen real del dispositivo (0–100), si Spotify lo informa. */
  volumen: number | null
  soportaVolumen: boolean
}

interface DispositivoApi {
  id: string | null
  name: string
  type: string
  is_active: boolean
  is_restricted: boolean
  volume_percent?: number | null
  supports_volume?: boolean
}

const convertir = (d: DispositivoApi): Dispositivo => ({
  id: d.id!,
  nombre: d.name,
  tipo: d.type,
  activo: d.is_active,
  volumen: typeof d.volume_percent === 'number' ? d.volume_percent : null,
  // Si Spotify no lo indica, se intenta y se maneja el rechazo.
  soportaVolumen: d.supports_volume !== false,
})

export async function dispositivos(): Promise<Dispositivo[]> {
  const j = (await (await llamar('/me/player/devices')).json()) as { devices: DispositivoApi[] }
  return j.devices.filter((d) => d.id && !d.is_restricted).map(convertir)
}

const esMovil = () => /Android|iPhone|iPad/i.test(navigator.userAgent)

/** El que ya suena; si no, el del tipo de este aparato (móvil u ordenador); si no, el primero. */
export async function elegirDispositivo(): Promise<Dispositivo | null> {
  const lista = await dispositivos()
  return (
    lista.find((d) => d.activo) ??
    lista.find((d) => d.tipo === (esMovil() ? 'Smartphone' : 'Computer')) ??
    lista[0] ??
    null
  )
}

const conDispositivo = (ruta: string, id?: string) => (id ? `${ruta}${ruta.includes('?') ? '&' : '?'}device_id=${id}` : ruta)

/** Por dónde empieza una lista o álbum: por su posición (0 = la primera) o por la URI de una de sus canciones. */
export type Desplazamiento = { position: number } | { uri: string }

/**
 * Reproduce en un dispositivo. Canción o episodio: `uris` (+ inicio en ms). Lista o álbum: `context_uri` y, si se
 * indica, `offset` (canción de inicio) con `position_ms: 0` (empieza esa canción desde el principio).
 */
export async function reproducirEn(d: Dispositivo, e: EnlaceSpotify, inicioMs: number | null = null, desde?: Desplazamiento) {
  const suelta = e.tipo === 'track' || e.tipo === 'episode'
  const cuerpo = suelta
    ? { uris: [e.uri], ...(inicioMs ? { position_ms: inicioMs } : {}) }
    : { context_uri: e.uri, ...(desde ? { offset: desde, position_ms: 0 } : {}) }
  await llamar(conDispositivo('/me/player/play', d.id), { method: 'PUT', body: JSON.stringify(cuerpo) })
}

/** Aleatorio (shuffle) de la reproducción actual. Spotify no garantiza el orden respecto a otras órdenes: comprobar después. */
export const modoAleatorio = (activo: boolean, id?: string) => llamar(conDispositivo(`/me/player/shuffle?state=${activo}`, id), { method: 'PUT' })
/** Siguiente o anterior canción de lo que suena. */
export const saltar = (hacia: 'next' | 'previous', id?: string) => llamar(conDispositivo(`/me/player/${hacia}`, id), { method: 'POST' })

/** Salta a una posición de lo que suena (operación oficial «seek»). */
export const irA = (posicionMs: number, id?: string) =>
  llamar(conDispositivo(`/me/player/seek?position_ms=${Math.max(0, Math.round(posicionMs))}`, id), { method: 'PUT' })

export const pausar = (id?: string) => llamar(conDispositivo('/me/player/pause', id), { method: 'PUT' })
export const reanudar = (id?: string) => llamar(conDispositivo('/me/player/play', id), { method: 'PUT' })
export const modoRepetir = (modo: 'track' | 'context' | 'off', id?: string) =>
  llamar(conDispositivo(`/me/player/repeat?state=${modo}`, id), { method: 'PUT' })
export const fijarVolumenSpotify = (valor: number, id?: string) =>
  llamar(conDispositivo(`/me/player/volume?volume_percent=${Math.round(Math.min(100, Math.max(0, valor)))}`, id), { method: 'PUT' })

/** Estado REAL de Spotify: qué suena (canción y contexto), dónde, en qué punto y a qué volumen. */
export interface EstadoSpotify {
  sonando: boolean
  /** URI de lo que suena: spotify:track:… o spotify:episode:… */
  uri: string | null
  /** URI de la lista o álbum que se está reproduciendo, si lo hay. */
  contexto: string | null
  progreso: number | null
  dispositivo: Dispositivo | null
  /** Nombre y artista de lo que suena (si Spotify los da). */
  nombre: string
  artista: string
  /** Aleatorio y repetición actuales (null si Spotify no los informa). */
  aleatorio: boolean | null
  repeticion: 'off' | 'track' | 'context' | null
}

export async function estadoActual(): Promise<EstadoSpotify | null> {
  const r = await llamar('/me/player?additional_types=episode')
  if (r.status === 204) return null
  const j = (await r.json().catch(() => null)) as {
    is_playing?: boolean
    progress_ms?: number
    item?: { uri?: string; name?: string; artists?: { name?: string }[]; show?: { name?: string } } | null
    context?: { uri?: string } | null
    device?: DispositivoApi | null
    shuffle_state?: boolean
    repeat_state?: string
  } | null
  if (!j) return null
  const rep = j.repeat_state
  return {
    sonando: !!j.is_playing,
    uri: j.item?.uri ?? null,
    contexto: j.context?.uri ?? null,
    progreso: typeof j.progress_ms === 'number' ? j.progress_ms : null,
    dispositivo: j.device?.id ? convertir(j.device) : null,
    nombre: String(j.item?.name ?? '').slice(0, 200),
    artista: String(j.item?.artists?.map((a) => a.name).filter(Boolean).join(', ') || j.item?.show?.name || '').slice(0, 200),
    aleatorio: typeof j.shuffle_state === 'boolean' ? j.shuffle_state : null,
    repeticion: rep === 'off' || rep === 'track' || rep === 'context' ? rep : null,
  }
}

// ───── Playlists: datos y canciones ─────
// Desde febrero de 2026, en modo desarrollo Spotify solo devuelve las canciones de las playlists propias o
// colaborativas; de las demás, solo los datos generales. Nunca se supone que una playlist es legible.

/** Lectura de playlists: 403/404 = no se puede leer (no es del usuario, es privada sin permiso o no existe). */
async function leer(ruta: string): Promise<Response> {
  const token = await tokenSpotify()
  if (!token) throw new ErrorSpotify('desconectado')
  let r: Response
  try {
    r = await fetch(`https://api.spotify.com/v1${ruta}`, { headers: { Authorization: `Bearer ${token}` } })
  } catch {
    throw new ErrorSpotify('otro')
  }
  if (r.status === 401) {
    desconectarSpotify()
    throw new ErrorSpotify('desconectado')
  }
  if (r.status === 429) throw new ErrorSpotify('limite', Number(r.headers.get('Retry-After')) || 1)
  if (r.status === 403 || r.status === 404) throw new ErrorSpotify('no-legible')
  if (!r.ok) throw new ErrorSpotify('otro')
  return r
}

export interface InfoPlaylist {
  nombre: string
  propietario: string
  /** Número de canciones, si Spotify lo da (null = desconocido: no se puede elegir una al azar con garantías). */
  total: number | null
}

/** Datos generales de una playlist. El número de canciones viene en `items.total` (API nueva) o `tracks.total` (antigua). */
export async function infoPlaylist(id: string): Promise<InfoPlaylist> {
  const j = (await (await leer(`/playlists/${id}`)).json().catch(() => ({}))) as {
    name?: string
    owner?: { display_name?: string }
    items?: { total?: number }
    tracks?: { total?: number }
  }
  const total = j.items?.total ?? j.tracks?.total
  return { nombre: String(j.name ?? ''), propietario: String(j.owner?.display_name ?? ''), total: typeof total === 'number' ? total : null }
}

export interface CancionLista {
  uri: string
  nombre: string
  artista: string
  /** Posición en la lista (0 = la primera). */
  posicion: number
}

const MAX_CANCIONES = 500

/**
 * Canciones de una playlist (hasta 500), en su orden. Usa `/items` (API vigente) y, si no existe, `/tracks` (antigua).
 * Lanza `no-legible` si Spotify no deja leerla.
 */
export async function cancionesPlaylist(id: string): Promise<CancionLista[]> {
  type Fila = { item?: Elemento | null; track?: Elemento | null }
  type Elemento = { uri?: string; name?: string; is_local?: boolean; artists?: { name?: string }[]; show?: { name?: string } }
  const lista: CancionLista[] = []
  let ruta: 'items' | 'tracks' = 'items'
  for (let desde = 0; desde < MAX_CANCIONES; desde += 50) {
    let r: Response
    try {
      r = await leer(`/playlists/${id}/${ruta}?limit=50&offset=${desde}`)
    } catch (err) {
      // Apps antiguas: la ruta nueva puede no existir todavía. Se prueba la antigua una vez.
      if (desde === 0 && ruta === 'items' && err instanceof ErrorSpotify && err.codigo === 'no-legible') {
        ruta = 'tracks'
        r = await leer(`/playlists/${id}/tracks?limit=50&offset=0`)
      } else throw err
    }
    const j = (await r.json().catch(() => ({}))) as { items?: Fila[]; next?: string | null }
    const filas = Array.isArray(j.items) ? j.items : []
    filas.forEach((f, i) => {
      const x = f.item ?? f.track
      // Archivos locales y canciones retiradas no se pueden reproducir desde la API: se cuentan para la posición, pero no se listan.
      if (x?.uri && !x.is_local) lista.push({ uri: x.uri, nombre: String(x.name ?? ''), artista: x.artists?.map((a) => a.name).filter(Boolean).join(', ') || x.show?.name || '', posicion: desde + i })
    })
    if (!j.next || filas.length < 50) break
  }
  return lista
}

/** ¿El estado real de Spotify corresponde a este enlace? */
export function suenaEsto(s: EstadoSpotify | null, e: EnlaceSpotify): boolean {
  if (!s) return false
  return e.tipo === 'track' || e.tipo === 'episode' ? s.uri === e.uri : s.contexto === e.uri
}

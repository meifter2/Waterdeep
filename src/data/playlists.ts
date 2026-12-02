import { interpretarEnlace, type EnlaceSpotify } from '../lib/enlaces'
import { repositorio } from './repositorio'
import { useDatos } from './store'
import { opcionesPorDefecto, type OpcionesPlaylist, type Recurso } from './types'

// Playlists (bd/006): una tarjeta normal cuya pista apunta a una playlist (hoy, de Spotify) más sus preferencias de
// reproducción. Las canciones de la lista NO se convierten en tarjetas: se reproduce la lista como contexto.
// El modelo (opciones por pista) sirve también para futuras listas de YouTube o propias.

export type DatosOpciones = Omit<OpcionesPlaylist, 'id' | 'pista_id'>

const est = () => useDatos.getState()

/** Enlace de Spotify de una playlist, o null si el recurso no lo es. */
export function playlistSpotify(r: Pick<Recurso, 'origen' | 'enlace'> | null | undefined): EnlaceSpotify | null {
  if (!r || r.origen !== 'spotify') return null
  const e = interpretarEnlace(r.enlace)
  return typeof e !== 'string' && e.servicio === 'spotify' && e.tipo === 'playlist' ? e : null
}

/** Preferencias guardadas de una pista (o null). */
export const opcionesGuardadas = (pistaId: string, lista = est().opciones_playlist) => lista.find((o) => o.pista_id === pistaId) ?? null

/** Preferencias que se aplican al reproducir: las guardadas o, si no hay, las de por defecto (repetir = bucle de la pista). */
export function opcionesEfectivas(pistaId: string): DatosOpciones {
  const g = opcionesGuardadas(pistaId)
  if (g) {
    const { id: _id, pista_id: _p, ...datos } = g
    return datos
  }
  const pista = est().pistas.find((p) => p.id === pistaId)
  return opcionesPorDefecto(pista?.bucle ?? true)
}

const iguales = (a: DatosOpciones, b: DatosOpciones) => (Object.keys(a) as (keyof DatosOpciones)[]).every((k) => a[k] === b[k])

/** Normaliza: «concreta» sin canción ni posición empieza por la primera; solo se guarda lo que aplica. */
export function normalizar(d: DatosOpciones): DatosOpciones {
  const concreta = d.inicio === 'concreta' && (!!d.inicio_uri || d.inicio_posicion != null)
  return {
    inicio: d.inicio === 'concreta' && !concreta ? 'primera' : d.inicio,
    inicio_uri: concreta ? d.inicio_uri : null,
    inicio_posicion: concreta && !d.inicio_uri ? d.inicio_posicion : null,
    inicio_nombre: concreta ? d.inicio_nombre.slice(0, 200) : '',
    continuar: d.continuar,
    repetir: d.repetir,
  }
}

/** Guarda (crea o actualiza) las preferencias de una pista. Lanza el error con un mensaje claro si falla. */
export async function guardarOpciones(pistaId: string, datos: DatosOpciones): Promise<void> {
  const nuevo = normalizar(datos)
  const previa = opcionesGuardadas(pistaId)
  if (previa) {
    const { id: _id, pista_id: _p, ...antes } = previa
    if (iguales(antes, nuevo)) return
    await repositorio.actualizar('opciones_playlist', previa.id, nuevo)
    useDatos.setState((s) => ({ opciones_playlist: s.opciones_playlist.map((o) => (o.id === previa.id ? { ...o, ...nuevo } : o)) }))
    return
  }
  const creada = await repositorio.crear('opciones_playlist', { pista_id: pistaId, ...nuevo })
  useDatos.setState((s) => ({ opciones_playlist: [...s.opciones_playlist.filter((o) => o.pista_id !== pistaId), creada] }))
}

/** Borra las preferencias de una pista (si la pista deja de ser una playlist). */
export async function borrarOpciones(pistaId: string): Promise<void> {
  const previa = opcionesGuardadas(pistaId)
  if (!previa) return
  await repositorio.eliminar('opciones_playlist', previa.id)
  useDatos.setState((s) => ({ opciones_playlist: s.opciones_playlist.filter((o) => o.id !== previa.id) }))
}

/** Texto breve de las preferencias (para la tarjeta y el editor). */
export function resumenOpciones(o: DatosOpciones): string {
  const empieza =
    o.inicio === 'aleatoria'
      ? 'empieza al azar'
      : o.inicio === 'concreta'
        ? `empieza por ${o.inicio_nombre ? `«${o.inicio_nombre}»` : o.inicio_posicion != null ? `la canción ${o.inicio_posicion + 1}` : 'una canción elegida'}`
        : 'empieza por la primera'
  return `${empieza}, ${o.continuar === 'aleatorio' ? 'sigue en aleatorio' : 'sigue en orden'}${o.repetir ? ', repite la lista' : ''}`
}

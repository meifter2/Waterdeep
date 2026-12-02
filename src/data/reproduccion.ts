import { create } from 'zustand'
import { opcionesEfectivas, playlistSpotify } from './playlists'
import { pistasDe, useDatos } from './store'

// Estado del reproductor (no se guarda: al recargar, no suena nada). Suena una pista cada vez.
// Dos órdenes distintas:
// - reproducir(pista): SIEMPRE pone esa pista (o la recupera si estaba en pausa o la cambiaron desde fuera).
// - alternar(): pausar/reanudar lo que suena (solo desde la barra inferior).

export type EstadoReproduccion = 'parado' | 'cargando' | 'sonando' | 'pausa' | 'otra' | 'error'

/** Playlist que suena como música principal (lo que se sabe de ella y qué se puede controlar). */
export interface InfoLista {
  /** URI de la playlist (spotify:playlist:…). */
  uri: string
  /** URI de la canción que suena (si Spotify la da). */
  cancionUri?: string
  /** Id de la playlist (para leer sus canciones). */
  id: string
  /** Canción que suena ahora y su artista (vacío si Spotify no lo dice). */
  cancion: string
  artista: string
  /** Aleatorio y «repetir la lista» tal como los informa Spotify (null = desconocido). */
  aleatorio: boolean | null
  repetir: boolean | null
  /** ¿DFY controla la lista? (Spotify conectado). Con el reproductor integrado no hay siguiente/anterior ni aleatorio. */
  control: boolean
}

export type TipoOrden = 'alternar' | 'detener' | 'siguiente' | 'anterior' | 'aleatorio' | 'cancion'

interface Reproduccion {
  pistaId: string | null
  estado: EstadoReproduccion
  /** Mensaje para el máster cuando algo falla o hay que avisar. */
  aviso: string
  /** Incrementa en cada orden de reproducir (también al repetir la misma pista). */
  peticion: number
  /** Orden pendiente para el reproductor: alternar pausa, detener o controles de playlist. */
  orden: { tipo: TipoOrden; n: number; uri?: string } | null
  /** Playlist que suena (null si lo que suena no es una playlist). */
  lista: InfoLista | null
  /** Repetir la pista actual (empieza con el valor de la pista; se puede cambiar al vuelo). En una playlist: repetir la LISTA. */
  repetir: boolean
  /** Cuenta las pulsaciones de ⟲ (para reenviar la orden aunque el valor coincida con el guardado). */
  repetirN: number

  reproducir: (pistaId: string) => void
  /** Reproduce la pista principal (la primera según el orden) de un elemento. Devuelve false si no tiene. */
  reproducirElemento: (elementoId: string) => boolean
  alternar: () => void
  /** Botón principal ▶/❚❚: pausa o reanuda; si está detenido (o falló, o Spotify cambió), vuelve a poner la última pista. */
  principal: () => void
  /** Detiene, pero recuerda la última pista para poder volver a ponerla desde el principio. */
  detener: () => void
  /** Detiene y olvida la pista (al borrarla o al cerrar sesión). */
  olvidar: () => void
  informar: (estado: EstadoReproduccion, aviso?: string) => void
  alternarRepetir: () => void
  fijarLista: (lista: InfoLista | null) => void
  /** Controles de playlist (solo con Spotify conectado y si sigue sonando la lista de DFY). */
  siguiente: () => void
  anterior: () => void
  alternarAleatorio: () => void
  /** Reproduce una canción concreta de la playlist que suena. */
  cancionDeLista: (uri: string) => void
}

export const useReproduccion = create<Reproduccion>()((set, get) => ({
  pistaId: null,
  estado: 'parado',
  aviso: '',
  peticion: 0,
  orden: null,
  lista: null,
  repetir: true,
  repetirN: 0,

  reproducir: (pistaId) => {
    const p = useDatos.getState().pistas.find((x) => x.id === pistaId)
    const misma = get().pistaId === pistaId
    // Playlist: «repetir» es repetir TODA la lista y sale de sus preferencias (no del bucle de una canción).
    const datos = useDatos.getState()
    const esLista = !!p && !!playlistSpotify(datos.recursos.find((r) => r.id === p.recurso_id))
    const repetirInicial = esLista ? opcionesEfectivas(pistaId).repetir : (p?.bucle ?? false)
    set((s) => ({ pistaId, estado: 'cargando', aviso: '', peticion: s.peticion + 1, repetir: misma ? s.repetir : repetirInicial }))
  },

  reproducirElemento: (elementoId) => {
    const principal = pistasDe(useDatos.getState().pistas, elementoId)[0]
    if (!principal) return false
    get().reproducir(principal.id)
    return true
  },

  alternar: () => set((s) => ({ orden: { tipo: 'alternar', n: (s.orden?.n ?? 0) + 1 } })),
  siguiente: () => set((s) => ({ orden: { tipo: 'siguiente', n: (s.orden?.n ?? 0) + 1 } })),
  anterior: () => set((s) => ({ orden: { tipo: 'anterior', n: (s.orden?.n ?? 0) + 1 } })),
  alternarAleatorio: () => set((s) => ({ orden: { tipo: 'aleatorio', n: (s.orden?.n ?? 0) + 1 } })),
  cancionDeLista: (uri) => set((s) => ({ orden: { tipo: 'cancion', n: (s.orden?.n ?? 0) + 1, uri } })),
  fijarLista: (lista) => set({ lista }),
  principal: () => {
    const { estado, pistaId } = get()
    if (!pistaId || estado === 'cargando') return // sin pista o con una orden en curso: nada (sin duplicados)
    if (!useDatos.getState().pistas.some((p) => p.id === pistaId)) return get().olvidar() // la pista ya no existe
    if (estado === 'sonando' || estado === 'pausa') get().alternar()
    else get().reproducir(pistaId) // parado, error u «otra» en Spotify: desde el principio
  },
  detener: () =>
    set((s) => (s.estado === 'parado' ? {} : { orden: { tipo: 'detener', n: (s.orden?.n ?? 0) + 1 }, estado: 'parado', aviso: '' })),
  olvidar: () => {
    get().detener()
    set({ pistaId: null, estado: 'parado', aviso: '', lista: null })
  },
  informar: (estado, aviso) => set((s) => ({ estado, aviso: aviso ?? s.aviso })),
  // En una playlist controlada se parte de lo que dice Spotify (puede haberse cambiado desde su app).
  alternarRepetir: () =>
    set((s) => ({ repetir: !(s.lista?.control && s.lista.repetir != null ? s.lista.repetir : s.repetir), repetirN: s.repetirN + 1 })),
}))

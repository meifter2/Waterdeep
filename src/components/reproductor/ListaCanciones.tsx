import { useEffect, useRef, useState } from 'react'
import { useReproduccion, type InfoLista } from '../../data/reproduccion'
import { ErrorSpotify, cancionesPlaylist, type CancionLista } from '../../lib/spotifyApi'

/**
 * Canciones de la playlist que suena, para poner una concreta con un toque (conserva aleatorio y «repetir la lista»).
 * Solo si Spotify deja leerla: desde 2026, en modo desarrollo solo se leen las playlists propias o colaborativas.
 */
export function ListaCanciones({ lista, alCerrar }: { lista: InfoLista; alCerrar: () => void }) {
  const dialogo = useRef<HTMLDialogElement>(null)
  const [canciones, setCanciones] = useState<CancionLista[] | null>(null)
  const [error, setError] = useState('')
  const [filtro, setFiltro] = useState('')

  useEffect(() => {
    const d = dialogo.current
    if (d && !d.open) d.showModal()
    let vivo = true
    cancionesPlaylist(lista.id)
      .then((c) => vivo && setCanciones(c))
      .catch((e: unknown) => vivo && setError(e instanceof ErrorSpotify ? e.message : 'Spotify no ha respondido.'))
    return () => {
      vivo = false
    }
  }, [lista.id])

  const q = filtro.trim().toLocaleLowerCase('es')
  const visibles = (canciones ?? []).filter((c) => !q || `${c.nombre} ${c.artista}`.toLocaleLowerCase('es').includes(q))

  return (
    <dialog ref={dialogo} className="dialogo" onClose={alCerrar} aria-labelledby="canciones-titulo">
      <div className="copias canciones-lista">
        <h2 id="canciones-titulo">Canciones de la playlist</h2>
        {error ? (
          <p className="aviso" role="alert">
            {error}
          </p>
        ) : !canciones ? (
          <p className="cargando">Pidiendo las canciones a Spotify…</p>
        ) : canciones.length === 0 ? (
          <p className="ayuda-normal">Spotify no ha devuelto canciones que se puedan reproducir.</p>
        ) : (
          <>
            <div className="campo">
              <label htmlFor="canciones-filtro">Buscar en la playlist</label>
              <input id="canciones-filtro" type="search" value={filtro} autoComplete="off" onChange={(e) => setFiltro(e.target.value)} />
            </div>
            <ol className="canciones">
              {visibles.map((c) => (
                <li key={`${c.posicion}-${c.uri}`}>
                  <button
                    type="button"
                    className="cancion"
                    aria-current={c.uri === lista.cancionUri ? 'true' : undefined}
                    onClick={() => {
                      useReproduccion.getState().cancionDeLista(c.uri)
                      alCerrar()
                    }}
                  >
                    <span className="cancion-numero">{c.posicion + 1}</span>
                    <span className="cancion-nombre">{c.nombre}</span>
                    {c.artista && <span className="cancion-artista">{c.artista}</span>}
                  </button>
                </li>
              ))}
            </ol>
          </>
        )}
        <div className="editor-acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cerrar
          </button>
        </div>
      </div>
    </dialog>
  )
}

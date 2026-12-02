import { useState } from 'react'
import { normalizar, type DatosOpciones } from '../../data/playlists'
import { useDatos } from '../../data/store'
import { interpretarEnlace } from '../../lib/enlaces'
import { ErrorSpotify, cancionesPlaylist, type CancionLista } from '../../lib/spotifyApi'
import { useSpotify } from '../../lib/spotifyAuth'

/**
 * Preferencias de una playlist: cómo empezar (primera, concreta o al azar), cómo continuar (en orden o aleatorio) y
 * repetir la lista. La canción concreta se elige de la lista (si Spotify deja leerla) o pegando su enlace o su número.
 * Se dice con claridad qué hace falta para cada opción: no se promete lo que Spotify no permite garantizar.
 */
export function OpcionesPlaylistEditor({
  clave,
  playlistId,
  opciones,
  alCambiar,
}: {
  clave: string
  playlistId: string
  opciones: DatosOpciones
  alCambiar: (o: DatosOpciones) => void
}) {
  const conectado = useSpotify((s) => s.conectado)
  const sinPlaylists = useDatos((s) => s.sinPlaylists)
  const [canciones, setCanciones] = useState<CancionLista[] | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState('')
  const [manual, setManual] = useState('')
  const [errorManual, setErrorManual] = useState('')
  const id = (c: string) => `lista-${clave}-${c}`
  const cambiar = (c: Partial<DatosOpciones>) => alCambiar({ ...opciones, ...c })

  const verCanciones = async () => {
    setCargando(true)
    setError('')
    try {
      setCanciones(await cancionesPlaylist(playlistId))
    } catch (e) {
      setError(e instanceof ErrorSpotify ? e.message : 'Spotify no ha respondido.')
    }
    setCargando(false)
  }

  /** Enlace de una canción de Spotify o su número en la lista (1 = la primera). */
  const aplicarManual = () => {
    const t = manual.trim()
    setErrorManual('')
    if (/^\d{1,4}$/.test(t) && Number(t) >= 1) {
      cambiar({ inicio: 'concreta', inicio_uri: null, inicio_posicion: Number(t) - 1, inicio_nombre: `Canción número ${Number(t)}` })
      setManual('')
      return
    }
    const e = interpretarEnlace(t)
    if (typeof e !== 'string' && e.servicio === 'spotify' && e.tipo === 'track') {
      cambiar({ inicio: 'concreta', inicio_uri: e.uri, inicio_posicion: null, inicio_nombre: '' })
      setManual('')
      return
    }
    setErrorManual('Pega el enlace de una canción de Spotify (open.spotify.com/track/…) o escribe su número en la lista.')
  }

  const elegida = normalizar(opciones)
  const textoElegida =
    elegida.inicio !== 'concreta'
      ? ''
      : elegida.inicio_nombre
        ? `«${elegida.inicio_nombre}»`
        : elegida.inicio_uri
          ? 'la canción del enlace pegado'
          : `la canción número ${(elegida.inicio_posicion ?? 0) + 1}`

  return (
    <div className="opciones-lista">
      <fieldset>
        <legend>Cómo empezar</legend>
        <div className="opciones-fila">
          {(
            [
              ['primera', 'Primera canción'],
              ['concreta', 'Una canción concreta'],
              ['aleatoria', 'Una canción al azar'],
            ] as const
          ).map(([v, t]) => (
            <label key={v} className="casilla">
              <input type="radio" name={id('inicio')} value={v} checked={opciones.inicio === v} onChange={() => cambiar({ inicio: v })} />
              {t}
            </label>
          ))}
        </div>
        {opciones.inicio === 'concreta' && (
          <div className="opciones-concreta">
            <p className="ayuda-normal">{textoElegida ? `Empieza por ${textoElegida}.` : 'Elige la canción de inicio.'}</p>
            {conectado ? (
              <button type="button" className="boton boton-pequeno" onClick={() => void verCanciones()} disabled={cargando}>
                {cargando ? 'Pidiendo canciones…' : 'Elegir de la playlist'}
              </button>
            ) : (
              <p className="ayuda">Para elegirla de la lista, conecta Spotify. También puedes pegar su enlace o escribir su número.</p>
            )}
            {error && <p className="aviso">{error}</p>}
            {canciones && (
              <ol className="canciones canciones-editor" aria-label="Canciones de la playlist">
                {canciones.map((c) => (
                  <li key={`${c.posicion}-${c.uri}`}>
                    <button
                      type="button"
                      className="cancion"
                      aria-pressed={opciones.inicio_uri === c.uri}
                      onClick={() => cambiar({ inicio: 'concreta', inicio_uri: c.uri, inicio_posicion: null, inicio_nombre: c.nombre })}
                    >
                      <span className="cancion-numero">{c.posicion + 1}</span>
                      <span className="cancion-nombre">{c.nombre}</span>
                      {c.artista && <span className="cancion-artista">{c.artista}</span>}
                    </button>
                  </li>
                ))}
              </ol>
            )}
            <div className="campo opciones-manual">
              <label htmlFor={id('manual')}>Enlace de la canción o su número en la lista</label>
              <div className="opciones-fila">
                <input
                  id={id('manual')}
                  value={manual}
                  inputMode="url"
                  placeholder="open.spotify.com/track/… o 3"
                  aria-invalid={errorManual ? true : undefined}
                  onChange={(e) => setManual(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      aplicarManual()
                    }
                  }}
                />
                <button type="button" className="boton boton-pequeno" onClick={aplicarManual} disabled={!manual.trim()}>
                  Usar
                </button>
              </div>
              {errorManual && <p className="error">{errorManual}</p>}
            </div>
          </div>
        )}
        {opciones.inicio === 'aleatoria' && (
          <p className="ayuda">
            Se elige al azar si Spotify dice cuántas canciones tiene la playlist (las tuyas o colaborativas). Si no lo dice, empieza
            por la primera y DFY te avisa.
          </p>
        )}
      </fieldset>

      <fieldset>
        <legend>Cómo continuar</legend>
        <div className="opciones-fila">
          <label className="casilla">
            <input type="radio" name={id('continuar')} checked={opciones.continuar === 'secuencial'} onChange={() => cambiar({ continuar: 'secuencial' })} />
            En el orden de la playlist
          </label>
          <label className="casilla">
            <input type="radio" name={id('continuar')} checked={opciones.continuar === 'aleatorio'} onChange={() => cambiar({ continuar: 'aleatorio' })} />
            Aleatorio
          </label>
        </div>
      </fieldset>

      <label className="casilla">
        <input type="checkbox" checked={opciones.repetir} onChange={(e) => cambiar({ repetir: e.target.checked })} />
        Repetir la playlist al terminar
      </label>

      <p className="ayuda">
        Estas opciones se aplican con Spotify conectado (Premium). Sin conectar, la playlist suena en el reproductor integrado desde
        su primera canción y en orden.
      </p>
      {sinPlaylists && <p className="aviso">{sinPlaylists} Mientras tanto, la playlist suena con las opciones por defecto.</p>}
    </div>
  )
}

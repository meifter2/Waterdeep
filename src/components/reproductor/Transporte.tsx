import { useState } from 'react'
import { useReproduccion } from '../../data/reproduccion'
import { ListaCanciones } from './ListaCanciones'

/**
 * Controles de reproducción de la barra: ■ Detener · ▶/❚❚ (principal) · ⟲ Repetir.
 * Con una playlist sonando: además ⏮ Anterior, ⏭ Siguiente, ⤮ Aleatorio y «Canciones», y ⟲ pasa a ser «Repetir la
 * playlist» (no una canción). Esos controles solo funcionan con Spotify conectado: con el reproductor integrado se
 * ven desactivados y se explica por qué.
 * Sin pista seleccionada se ven pero desactivados. Mientras carga, el principal se desactiva (sin órdenes duplicadas).
 */
export function Transporte() {
  const pistaId = useReproduccion((s) => s.pistaId)
  const estado = useReproduccion((s) => s.estado)
  const repetir = useReproduccion((s) => s.repetir)
  const lista = useReproduccion((s) => s.lista)
  const principal = useReproduccion((s) => s.principal)
  const detener = useReproduccion((s) => s.detener)
  const alternarRepetir = useReproduccion((s) => s.alternarRepetir)
  const siguiente = useReproduccion((s) => s.siguiente)
  const anterior = useReproduccion((s) => s.anterior)
  const alternarAleatorio = useReproduccion((s) => s.alternarAleatorio)
  const [verCanciones, setVerCanciones] = useState(false)

  const hayPista = pistaId !== null
  const reproduciendo = estado === 'sonando' || estado === 'cargando'
  const etiqueta = reproduciendo ? 'Pausar' : 'Reproducir'
  // Controles de playlist: solo si DFY la controla (Spotify conectado) y sigue siendo la música de DFY.
  const controla = !!lista?.control && (estado === 'sonando' || estado === 'pausa')
  const sinControl = lista && !lista.control ? 'Necesita Spotify conectado (Premium)' : ''
  const repetirActivo = lista?.control && lista.repetir != null ? lista.repetir : repetir
  const etiquetaRepetir = lista ? 'Repetir la playlist' : 'Repetir'

  return (
    <div className="transporte" role="group" aria-label="Controles de reproducción" data-lista={lista ? true : undefined}>
      <button
        type="button"
        className="control control-detener"
        onClick={detener}
        disabled={!hayPista || estado === 'parado'}
        aria-label="Detener"
        title="Detener"
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" />
        </svg>
      </button>

      {lista && (
        <button
          type="button"
          className="control control-saltar"
          onClick={anterior}
          disabled={!controla}
          aria-label="Canción anterior"
          title={sinControl || 'Canción anterior'}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor">
            <rect x="5" y="5" width="2.6" height="14" rx="1" />
            <path d="M19 5.9v12.2c0 .8-.9 1.3-1.6.8L8.6 12.8a1 1 0 0 1 0-1.6l8.8-6.1c.7-.5 1.6 0 1.6.8z" />
          </svg>
        </button>
      )}

      <button
        type="button"
        className="control control-principal"
        onClick={principal}
        disabled={!hayPista || estado === 'cargando'}
        aria-label={etiqueta}
        title={estado === 'cargando' ? 'Cargando…' : etiqueta}
        data-reproduciendo={reproduciendo || undefined}
      >
        {reproduciendo ? (
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
            <rect x="6" y="5" width="4.2" height="14" rx="1.2" fill="currentColor" />
            <rect x="13.8" y="5" width="4.2" height="14" rx="1.2" fill="currentColor" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
            <path d="M8 5.2v13.6c0 .8.9 1.3 1.6.8l10-6.8a1 1 0 0 0 0-1.6l-10-6.8C8.9 3.9 8 4.4 8 5.2z" fill="currentColor" />
          </svg>
        )}
      </button>

      {lista && (
        <button
          type="button"
          className="control control-saltar"
          onClick={siguiente}
          disabled={!controla}
          aria-label="Canción siguiente"
          title={sinControl || 'Canción siguiente'}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor">
            <rect x="16.4" y="5" width="2.6" height="14" rx="1" />
            <path d="M5 5.9v12.2c0 .8.9 1.3 1.6.8l8.8-6.1a1 1 0 0 0 0-1.6L6.6 5.1C5.9 4.6 5 5.1 5 5.9z" />
          </svg>
        </button>
      )}

      <button
        type="button"
        className="control control-repetir"
        onClick={alternarRepetir}
        disabled={!!lista && !lista.control}
        aria-pressed={repetirActivo}
        aria-label={etiquetaRepetir}
        title={sinControl || `${etiquetaRepetir}: ${repetirActivo ? 'activado' : 'desactivado'}`}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M17 2l3 3-3 3" />
          <path d="M4 11V9a4 4 0 0 1 4-4h12" />
          <path d="M7 22l-3-3 3-3" />
          <path d="M20 13v2a4 4 0 0 1-4 4H4" />
        </svg>
      </button>

      {lista && (
        <button
          type="button"
          className="control control-repetir control-aleatorio"
          onClick={alternarAleatorio}
          disabled={!controla}
          aria-pressed={!!lista.aleatorio}
          aria-label="Aleatorio"
          title={sinControl || `Aleatorio: ${lista.aleatorio ? 'activado' : lista.aleatorio === false ? 'desactivado' : 'sin datos de Spotify'}`}
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M16 3h5v5" />
            <path d="M4 20 21 3" />
            <path d="M21 16v5h-5" />
            <path d="M15 15l6 6" />
            <path d="M4 4l5 5" />
          </svg>
        </button>
      )}

      {lista?.control && (
        <button type="button" className="boton boton-pequeno transporte-canciones" onClick={() => setVerCanciones(true)} disabled={!controla}>
          Canciones
        </button>
      )}
      {verCanciones && lista && <ListaCanciones lista={lista} alCerrar={() => setVerCanciones(false)} />}
    </div>
  )
}

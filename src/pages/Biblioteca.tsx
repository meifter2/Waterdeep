import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { BibliotecaSonidos } from '../components/BibliotecaSonidos'
import { BuscarSonidos } from '../components/BuscarSonidos'
import { Compartido } from '../components/Compartido'
import { ConexionSpotify } from '../components/ConexionSpotify'
import { Copias } from '../components/Copias'
import { Cuenta } from '../components/Cuenta'
import { EditorElemento } from '../components/editor/EditorElemento'
import { Instalar } from '../components/Instalar'
import { Migracion } from '../components/Migracion'
import { Reproductor } from '../components/reproductor/Reproductor'
import { Seccion } from '../components/Seccion'
import { SeccionMain } from '../components/carpetas/SeccionMain'
import { BarraSeleccion } from '../components/sesiones/BarraSeleccion'
import { BarraSesiones } from '../components/sesiones/BarraSesiones'
import { GestionSesiones } from '../components/sesiones/GestionSesiones'
import { useSeleccion } from '../components/sesiones/seleccion'
import { sesionVigente, useSesionActiva, visiblesEn } from '../data/sesiones'
import { carpetaDe, sinCarpeta, useCarpetasCerradas } from '../data/carpetas'
import { tocarElemento } from '../data/mezcla'
import { almacenamientoDisponible } from '../data/storage'
import { compararElementos, useDatos } from '../data/store'
import { CARPETAS, type Elemento, type Tipo } from '../data/types'
import { tomarCompartido, type Compartido as DatosCompartidos } from '../lib/compartir'
import { interpretarEnlace } from '../lib/enlaces'
import { useSpotify } from '../lib/spotifyAuth'
import { modoLocal } from '../lib/supabase'

type Edicion = { elemento: Elemento | null; tipo: Tipo; carpeta?: string | null } | null

/** Pantalla principal: carpetas con sus tarjetas y el reproductor abajo. */
export function Biblioteca() {
  const { elementos, recursos, pistas, carga, error, limpiarError, sesiones, sesion_elementos, elementos_comunes } = useDatos()
  const activa = useSesionActiva((s) => s.activa)
  const sesion = sesionVigente(activa, sesiones)
  const seleccionando = useSeleccion((s) => s.activo)
  const errorSpotify = useSpotify((s) => s.error)
  const [busqueda, setBusqueda] = useState('')
  const [edicion, setEdicion] = useState<Edicion>(null)
  const [dialogo, setDialogo] = useState<'copias' | 'sonidos' | 'buscar' | 'sesiones' | 'nueva-sesion' | null>(null)
  const [compartido, setCompartido] = useState<(DatosCompartidos & { pegado?: boolean }) | null>(null)
  const [hecho, setHecho] = useState('')
  const buscador = useRef<HTMLInputElement>(null)

  // Sonido compartido desde otra app: se abre su ventana con el enlace ya puesto.
  useEffect(() => {
    if (carga !== 'lista') return
    const c = tomarCompartido()
    if (c) setCompartido(c)
  }, [carga])

  useEffect(() => {
    if (!hecho) return
    const t = setTimeout(() => setHecho(''), 4000)
    return () => clearTimeout(t)
  }, [hecho])

  // «/» enfoca el buscador desde cualquier parte.
  useEffect(() => {
    const alPulsar = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) {
        e.preventDefault()
        buscador.current?.focus()
      }
    }
    window.addEventListener('keydown', alPulsar)
    return () => window.removeEventListener('keydown', alPulsar)
  }, [])

  const q = busqueda.trim().toLocaleLowerCase('es')
  const porCarpeta = useMemo(() => {
    const coincide = (e: Elemento) => {
      if (!q) return true
      const textos = [e.nombre, e.descripcion]
      for (const p of pistas)
        if (p.elemento_id === e.id) textos.push(p.etiqueta, recursos.find((r) => r.id === p.recurso_id)?.titulo ?? '')
      return textos.some((v) => v.toLocaleLowerCase('es').includes(q))
    }
    // En una sesión: sus tarjetas y las comunes. Elegir sesión solo filtra; no toca lo que suena.
    const visibles = sesion ? visiblesEn(sesion.id, sesion_elementos, elementos_comunes) : null
    const filtrados = elementos.filter((e) => !visibles || visibles.has(e.id)).filter(coincide).sort(compararElementos)
    return CARPETAS.map((carpeta) => ({ carpeta, lista: filtrados.filter((e) => e.tipo === carpeta.tipo) }))
  }, [elementos, pistas, recursos, q, sesion, sesion_elementos, elementos_comunes])

  // En Main, las tarjetas de carpetas cerradas no están a la vista (salvo al buscar).
  const { carpetas, carpeta_elementos } = useDatos()
  const cerradas = useCarpetasCerradas((s) => s.cerradas)
  const visiblesIds = useMemo(() => {
    const todas = porCarpeta.flatMap((g) => g.lista)
    if (sesion || q) return todas.map((e) => e.id)
    return todas
      .filter((e) => {
        const c = carpetaDe(e, carpeta_elementos, carpetas)
        const hay = carpetas.some((x) => x.tipo === e.tipo)
        return !hay || !cerradas.includes(c ?? sinCarpeta(e.tipo))
      })
      .map((e) => e.id)
  }, [porCarpeta, sesion, q, carpetas, carpeta_elementos, cerradas])
  const cuentaSesion = useMemo(() => {
    if (!sesion) return { total: 0, comunes: 0 }
    const ids = visiblesEn(sesion.id, sesion_elementos, elementos_comunes)
    const existentes = elementos.filter((e) => ids.has(e.id))
    return { total: existentes.length, comunes: existentes.filter((e) => elementos_comunes.some((c) => c.elemento_id === e.id)).length }
  }, [sesion, sesion_elementos, elementos_comunes, elementos])

  // «Pegar enlace»: lee el portapapeles (si el navegador lo permite) y abre la ventana con el enlace ya puesto.
  const pegarEnlace = async () => {
    let texto = ''
    try {
      texto = (await navigator.clipboard?.readText?.())?.trim() ?? ''
    } catch {
      /* sin permiso: se abre la ventana vacía para pegarlo a mano */
    }
    const util = texto && typeof interpretarEnlace(texto) !== 'string' ? texto : ''
    setCompartido({ enlace: util, texto: '', pegado: true })
  }

  const alTeclear = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const primero = porCarpeta.flatMap((g) => g.lista).find((el) => pistas.some((p) => p.elemento_id === el.id))
      if (primero) tocarElemento(primero.id)
    }
    if (e.key === 'Escape') setBusqueda('')
  }

  // Main: categorías con sus carpetas temáticas. Una sesión: las tarjetas directas de siempre (sin carpetas).
  const seccion = (i: number) => {
    const { carpeta, lista } = porCarpeta[i]
    const alEditar = (el: Elemento) => setEdicion({ elemento: el, tipo: el.tipo })
    if (!sesion)
      return (
        <SeccionMain
          key={carpeta.tipo}
          carpeta={carpeta}
          elementos={lista}
          buscando={!!q}
          alAnadir={(c) => setEdicion({ elemento: null, tipo: carpeta.tipo, carpeta: c })}
          alEditar={alEditar}
          alGuardar={setHecho}
        />
      )
    return (
      <Seccion
        key={carpeta.tipo}
        carpeta={carpeta}
        elementos={lista}
        buscando={!!q}
        sesion={sesion.nombre}
        alAnadir={() => setEdicion({ elemento: null, tipo: carpeta.tipo })}
        alEditar={alEditar}
      />
    )
  }
  const sinResultados = q && porCarpeta.every((g) => g.lista.length === 0)

  return (
    <div className="app" data-sesion={sesion ? true : undefined} data-seleccionando={seleccionando || undefined}>
      <header className="cabecera">
        <div className="cabecera-marca">
          <h1 className="marca" title="DFY · El sonido de tus aventuras">
            <img src="/iconos/dfy.svg" alt="" width="44" height="44" />
            DFY
          </h1>
          {elementos.length > 0 && (
            <p>
              {elementos.length === 1 ? '1 elemento' : `${elementos.length} elementos`}, {recursos.length === 1 ? '1 sonido' : `${recursos.length} sonidos`}
            </p>
          )}
        </div>
        <div className="cabecera-acciones">
          {elementos.length > 0 && (
            <div className="buscador">
              <label className="sr" htmlFor="buscar">
                Buscar
              </label>
              <input
                id="buscar"
                ref={buscador}
                type="search"
                placeholder="Buscar"
                value={busqueda}
                autoComplete="off"
                onChange={(e) => setBusqueda(e.target.value)}
                onKeyDown={alTeclear}
                aria-describedby="buscar-ayuda"
              />
              <span id="buscar-ayuda" className="sr">
                Pulsa Intro para que suene el primer resultado.
              </span>
            </div>
          )}
          <button type="button" className="boton" onClick={() => void pegarEnlace()} title="Añade un sonido de Spotify, YouTube o un audio de internet copiando su enlace">
            Pegar enlace
          </button>
          <Instalar />
          <ConexionSpotify />
          <button type="button" className="boton" onClick={() => setDialogo('buscar')} title="Ambientes y efectos libres de Freesound, sin descargar nada">
            Buscar sonidos
          </button>
          <button type="button" className="boton" onClick={() => setDialogo('sonidos')}>
            Sonidos
          </button>
          <button type="button" className="boton" onClick={() => setDialogo('copias')}>
            Copias
          </button>
          <Cuenta />
        </div>
      </header>

      {carga === 'lista' && (
        <BarraSesiones alNueva={() => setDialogo('nueva-sesion')} alGestionar={() => setDialogo('sesiones')} cuenta={cuentaSesion} />
      )}

      <main className="biblioteca" aria-busy={carga === 'cargando'}>
        <p id="ayuda-mover" className="sr">
          Para cambiar el orden, arrastra el asa. Con el teclado: pulsa espacio, mueve con las flechas y pulsa espacio para soltar; Esc cancela.
        </p>
        {error && (
          <div className="aviso" role="alert">
            <p>{error}</p>
            {carga !== 'error' && (
              <button type="button" className="enlace" onClick={limpiarError}>
                Cerrar aviso
              </button>
            )}
          </div>
        )}
        {errorSpotify && (
          <div className="aviso" role="alert">
            <p>{errorSpotify}</p>
            <button type="button" className="enlace" onClick={() => useSpotify.setState({ error: '' })}>
              Cerrar aviso
            </button>
          </div>
        )}
        {hecho && (
          <p className="aviso aviso-ok aviso-flotante" role="status">
            {hecho}
          </p>
        )}
        {modoLocal && almacenamientoDisponible && <p className="aviso-suave">Modo local: todo se guarda solo en este navegador.</p>}
        {carga === 'lista' && <Migracion />}

        {carga === 'cargando' ? (
          <p className="cargando">Cargando tu biblioteca…</p>
        ) : carga === 'error' ? null : sinResultados ? (
          <p className="vacio-corto">
            Nada coincide con «{busqueda}»{sesion ? ` en «${sesion.nombre}»` : ''}. Prueba con otro nombre o pulsa Esc para ver todo.
          </p>
        ) : (
          <>
            <div className="bordes-sesion">
              {seccion(0)}
              {seccion(1)}
            </div>
            {seccion(2)}
            {seccion(3)}
            {seccion(4)}
            {seccion(7)}
            <div className="bordes-sesion">
              {seccion(5)}
              {seccion(6)}
            </div>
          </>
        )}
      </main>

      {seleccionando && carga === 'lista' && <BarraSeleccion visibles={visiblesIds} alGuardar={setHecho} />}

      <Reproductor />

      {edicion && <EditorElemento elemento={edicion.elemento} tipoInicial={edicion.tipo} carpetaInicial={edicion.carpeta ?? null} alCerrar={() => setEdicion(null)} alGuardar={setHecho} />}
      {compartido && (
        <Compartido enlaceInicial={compartido.enlace} textoInicial={compartido.texto} pegado={compartido.pegado} alCerrar={() => setCompartido(null)} alGuardar={setHecho} />
      )}
      {(dialogo === 'sesiones' || dialogo === 'nueva-sesion') && (
        <GestionSesiones nueva={dialogo === 'nueva-sesion'} alCerrar={() => setDialogo(null)} alGuardar={setHecho} />
      )}
      {dialogo === 'copias' && <Copias alCerrar={() => setDialogo(null)} />}
      {dialogo === 'sonidos' && <BibliotecaSonidos alCerrar={() => setDialogo(null)} />}
      {dialogo === 'buscar' && <BuscarSonidos alCerrar={() => setDialogo(null)} alGuardar={setHecho} />}
    </div>
  )
}

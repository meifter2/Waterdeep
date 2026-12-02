import type { DatosOpciones } from '../../data/playlists'
import type { InfoLista } from '../../data/reproduccion'
import { opcionesPorDefecto } from '../../data/types'
import type { EnlaceSpotify } from '../../lib/enlaces'
import {
  ErrorSpotify,
  elegirDispositivo,
  estadoActual,
  fijarVolumenSpotify,
  infoPlaylist,
  irA,
  modoAleatorio,
  modoRepetir,
  pausar,
  reanudar,
  reproducirEn,
  saltar,
  suenaEsto,
  type Desplazamiento,
  type Dispositivo,
  type EstadoSpotify,
} from '../../lib/spotifyApi'
import type { Informe, Segmento } from './motor'

// Controla la app de Spotify del usuario (móvil u ordenador) con la Web API: canciones completas.
// Reglas:
// - Cada orden tiene un turno («generacion»). Lo que llega tarde de un turno anterior se descarta.
// - Las órdenes de reproducir van en cola: si se pulsan varias tarjetas seguidas, solo se ejecuta la última.
// - DFY no supone lo que suena: lo pregunta a Spotify (canción, contexto, dispositivo, progreso).

const SONDEO_MS = 4000
const COMPROBAR_MS = 1500
/** Si Spotify empieza más de esto antes del inicio pedido, se corrige con un salto (seek). */
const MARGEN_INICIO_MS = 2000
const VOLUMEN_CADA_MS = 350

export interface InfoVolumen {
  valor?: number | null
  soporta?: boolean
  dispositivo?: string
}

const AVISO_OTRA = 'En Spotify está sonando otra cosa. Pulsa la tarjeta para volver a su canción.'
const AVISO_NO_EMPIEZA = 'Spotify ha recibido la orden pero no ha empezado a sonar. Revisa la app de Spotify.'

// Playlists: Spotify NO garantiza el orden de ejecución entre órdenes del reproductor (play, shuffle, repeat…).
// Por eso cada orden se espera y se COMPRUEBA en el estado real antes de enviar la siguiente.
const PREGUNTA_MS = 400
const CONFIRMAR_INICIO_MS = 6000
const CONFIRMAR_MODO_MS = 3000
const VIGENCIA_TOTAL_MS = 10 * 60 * 1000
const espera = (ms: number) => new Promise((r) => window.setTimeout(r, ms))

export class MotorSpotifyConnect {
  private repetir = true
  private dispositivo: Dispositivo | null = null
  private actual: EnlaceSpotify | null = null
  private seg: Segmento = { inicio: null, fin: null }
  private sonando = false
  private generacion = 0
  private cola: Promise<unknown> = Promise.resolve()
  private sondeo = 0
  private corte = 0
  private comprobacion = 0
  // Volumen: se envía como mucho cada VOLUMEN_CADA_MS y siempre el último valor pedido.
  private volumenPendiente: number | null = null
  private volumenOcupado = false
  private ultimoCambioVolumen = 0
  /** Hay una orden de pausar/reanudar en camino: se ignoran las repetidas. */
  private alternando = false
  /** Preferencias de la playlist que suena (null si no es una playlist). */
  private opciones: DatosOpciones | null = null
  /** Número de canciones por playlist (si Spotify lo da), para elegir una al azar. */
  private totales = new Map<string, { total: number | null; t: number }>()

  constructor(
    private informar: Informe,
    private alDispositivo: (nombre: string) => void,
    private alVolumen: (v: InfoVolumen) => void,
    private alLista: (info: InfoLista | null) => void = () => {},
  ) {}

  private get esLista() {
    return this.actual?.tipo === 'playlist'
  }

  private get suelta() {
    return this.actual?.tipo === 'track' || this.actual?.tipo === 'episode'
  }

  private vigente(g: number) {
    return g === this.generacion
  }

  /**
   * Reproduce SIEMPRE la pista pedida. Si es la misma que ya se pidió y Spotify la tiene sonando, no la reinicia;
   * si la tiene en pausa, la reanuda; si Spotify cambió a otra cosa, la vuelve a poner.
   */
  reproducir(e: EnlaceSpotify, seg: Segmento, misma: boolean, opciones?: DatosOpciones | null): Promise<void> {
    const g = ++this.generacion
    this.actual = e
    this.seg = seg
    this.opciones = e.tipo === 'playlist' ? (opciones ?? opcionesPorDefecto(this.repetir)) : null
    if (e.tipo !== 'playlist') this.alLista(null)
    this.limpiarTemporizadores()
    const tarea = this.cola
      .then(() => this.ejecutar(g, e, seg, misma))
      .catch((err) => {
        // El error de una orden ya sustituida por otra no se muestra.
        if (this.vigente(g)) throw err
      })
    this.cola = tarea.catch(() => {})
    return tarea
  }

  private async ejecutar(g: number, e: EnlaceSpotify, seg: Segmento, misma: boolean) {
    if (!this.vigente(g)) return // ya hay una orden más nueva
    if (misma) {
      const s = await estadoActual().catch(() => null)
      if (!this.vigente(g)) return
      if (suenaEsto(s, e)) {
        if (s!.dispositivo) this.usarDispositivo(s!.dispositivo)
        if (!s!.sonando) await reanudar(this.dispositivo?.id)
        if (!this.vigente(g)) return
        this.sonando = true
        if (this.esLista) this.publicarLista(e, s!)
        this.informar('sonando', '')
        this.programarCorte(g, s!.progreso ?? seg.inicio ?? 0)
        this.empezarSondeo(g)
        return
      }
    }
    if (e.tipo === 'playlist' && this.opciones) return this.ejecutarLista(g, e, this.opciones)
    const d = await elegirDispositivo()
    if (!this.vigente(g)) return
    if (!d) throw new ErrorSpotify('sin-dispositivo')
    this.usarDispositivo(d)
    await reproducirEn(d, e, seg.inicio)
    if (!this.vigente(g)) return
    this.sonando = true
    this.informar('sonando', '')
    this.aplicarRepetir()
    this.programarCorte(g, seg.inicio ?? 0)
    this.empezarSondeo(g)
    // Spotify acepta la orden antes de sonar: se comprueba que de verdad suena lo pedido… y DESDE DONDE se pidió.
    this.comprobacion = window.setTimeout(() => {
      void estadoActual()
        .then(async (s) => {
          if (!this.vigente(g)) return
          if (s && s.sonando && suenaEsto(s, e)) return this.asegurarInicio(g, e, s.progreso)
          this.sonando = false
          this.informar('pausa', s && s.uri && !suenaEsto(s, e) ? AVISO_OTRA : AVISO_NO_EMPIEZA)
        })
        .catch(() => {})
    }, COMPROBAR_MS)
  }

  private usarDispositivo(d: Dispositivo) {
    const cambia = this.dispositivo?.id !== d.id
    this.dispositivo = d
    this.alDispositivo(d.nombre)
    // El volumen se LEE del dispositivo; nunca se fuerza un valor al conectar.
    if (cambia || Date.now() - this.ultimoCambioVolumen > 2500)
      this.alVolumen({ valor: d.volumen, soporta: d.soportaVolumen, dispositivo: d.nombre })
  }

  alternar() {
    if (this.alternando) return
    this.alternando = true
    const g = this.generacion
    const id = this.dispositivo?.id
    const siguiente = !this.sonando
    window.clearTimeout(this.corte)
    ;(siguiente ? reanudar(id) : pausar(id))
      .finally(() => {
        this.alternando = false
      })
      .then(async () => {
        if (!this.vigente(g)) return
        this.sonando = siguiente
        this.informar(siguiente ? 'sonando' : 'pausa')
        if (siguiente && this.seg.fin != null) {
          const s = await estadoActual().catch(() => null)
          if (this.vigente(g)) this.programarCorte(g, s?.progreso ?? this.seg.inicio ?? 0)
        }
      })
      .catch((err: unknown) => this.informar('error', err instanceof ErrorSpotify ? err.message : 'Spotify no ha respondido.'))
  }

  /**
   * Spotify no tiene «stop»: se pausa. Pero solo si sigue sonando lo que puso DFY: si en la app de Spotify
   * ya suena otra cosa, no se toca. Si entretanto se pide otra pista (nuevo turno), tampoco.
   */
  detener() {
    const g = ++this.generacion
    this.limpiarTemporizadores()
    const e = this.actual
    const id = this.dispositivo?.id
    if (this.sonando && e)
      void estadoActual()
        .then((s) => (this.vigente(g) && s?.sonando && suenaEsto(s, e) ? pausar(id) : undefined))
        .catch(() => {})
    this.sonando = false
  }

  fijarRepetir(valor: boolean) {
    this.repetir = valor
    if (this.sonando) this.aplicarRepetir()
  }

  /** Cambia el volumen del dispositivo de Spotify (limitado en frecuencia; siempre el último valor). */
  fijarVolumen(valor: number) {
    this.ultimoCambioVolumen = Date.now()
    this.volumenPendiente = valor
    if (!this.volumenOcupado) void this.enviarVolumen()
  }

  private async enviarVolumen() {
    const valor = this.volumenPendiente
    if (valor == null || !this.dispositivo) return
    this.volumenOcupado = true
    this.volumenPendiente = null
    let espera = VOLUMEN_CADA_MS
    try {
      await fijarVolumenSpotify(valor, this.dispositivo.id)
    } catch (err) {
      if (err instanceof ErrorSpotify && err.codigo === 'limite') {
        if (this.volumenPendiente == null) this.volumenPendiente = valor
        espera = err.esperar * 1000
      } else if (err instanceof ErrorSpotify && err.codigo === 'sin-volumen') {
        this.volumenPendiente = null
        this.alVolumen({ soporta: false })
        this.informar(this.sonando ? 'sonando' : 'pausa', err.message)
      } else this.informar(this.sonando ? 'sonando' : 'pausa', err instanceof ErrorSpotify ? err.message : 'No se ha podido cambiar el volumen de Spotify.')
    }
    window.setTimeout(() => {
      this.volumenOcupado = false
      if (this.volumenPendiente != null) void this.enviarVolumen()
    }, espera)
  }

  private aplicarRepetir() {
    if (!this.actual) return
    // Playlist: «repetir» es repetir la LISTA (context) y solo se toca si sigue sonando la lista de DFY.
    if (this.esLista) return void this.repetirLista(this.generacion, this.repetir)
    // Con tramo, la repetición la hace la app (Spotify repetiría la canción entera).
    const modo = !this.repetir || (this.suelta && this.seg.fin != null) ? 'off' : this.suelta ? 'track' : 'context'
    modoRepetir(modo, this.dispositivo?.id).catch(() => {})
  }

  /**
   * Algunos dispositivos ignoran `position_ms` y empiezan en 0:00. Si Spotify suena con la canción de DFY pero muy
   * antes del inicio pedido, se salta allí con la operación oficial (seek). Nunca a una canción que DFY ya no controla.
   */
  private async asegurarInicio(g: number, e: EnlaceSpotify, progreso: number | null) {
    const inicio = this.seg.inicio
    if (!inicio || !this.suelta || progreso == null || progreso >= inicio - MARGEN_INICIO_MS) return
    await irA(inicio, this.dispositivo?.id).catch(() => {})
    if (this.vigente(g) && this.actual === e) this.programarCorte(g, inicio)
  }

  /** Fin del tramo (aproximado). Antes de actuar, comprueba que Spotify sigue con ESTA canción. */
  private programarCorte(g: number, posicion: number) {
    window.clearTimeout(this.corte)
    if (this.seg.fin == null || !this.suelta) return
    this.corte = window.setTimeout(async () => {
      if (!this.vigente(g) || !this.sonando || !this.dispositivo || !this.actual) return
      const s = await estadoActual().catch(() => null)
      if (!this.vigente(g) || !s || !suenaEsto(s, this.actual)) return
      if (this.repetir) {
        const actual = this.actual
        reproducirEn(this.dispositivo, actual, this.seg.inicio)
          .then(() => {
            if (!this.vigente(g)) return
            this.programarCorte(g, this.seg.inicio ?? 0)
            // También al repetir el tramo: si vuelve a 0:00, se corrige (solo si sigue sonando esta canción).
            window.setTimeout(() => {
              if (!this.vigente(g)) return
              void estadoActual()
                .then((s) => {
                  if (this.vigente(g) && s && s.sonando && suenaEsto(s, actual)) void this.asegurarInicio(g, actual, s.progreso)
                })
                .catch(() => {})
            }, COMPROBAR_MS)
          })
          .catch(() => {})
      }
      else
        pausar(this.dispositivo.id)
          .then(() => {
            if (!this.vigente(g)) return
            this.sonando = false
            this.informar('pausa')
          })
          .catch(() => {})
    }, Math.max(0, this.seg.fin - posicion))
  }

  /** Refleja lo que pasa en la app de Spotify: pausas, otra canción, cambio de dispositivo o de volumen. */
  private empezarSondeo(g: number) {
    window.clearInterval(this.sondeo)
    this.sondeo = window.setInterval(() => {
      if (!this.vigente(g) || !this.actual) return
      const e = this.actual
      estadoActual()
        .then((s) => {
          if (!this.vigente(g)) return
          if (s?.dispositivo) this.usarDispositivo(s.dispositivo)
          if (s && s.uri && !suenaEsto(s, e)) {
            // Han cambiado la canción desde fuera: DFY deja de considerarla suya.
            this.sonando = false
            window.clearTimeout(this.corte)
            this.informar('otra', AVISO_OTRA)
            return
          }
          // Playlist: otra canción de la MISMA lista (también si se cambió desde la app de Spotify) sigue siendo de DFY.
          if (s && e.tipo === 'playlist') this.publicarLista(e, s)
          const sonando = !!s?.sonando
          if (sonando === this.sonando) return
          this.sonando = sonando
          if (!sonando) window.clearTimeout(this.corte)
          this.informar(sonando ? 'sonando' : 'pausa')
        })
        .catch(() => {})
    }, SONDEO_MS)
  }

  // ───── Playlists ─────

  /** Pregunta a Spotify hasta que se cumpla `cond` (o se acabe el tiempo, o llegue otra orden). */
  private async esperarEstado(g: number, cond: (s: EstadoSpotify) => boolean, ms: number): Promise<EstadoSpotify | null> {
    const hasta = Date.now() + ms
    for (;;) {
      if (!this.vigente(g)) return null
      const s = await estadoActual().catch(() => null)
      if (!this.vigente(g)) return null
      if (s && cond(s)) return s
      if (Date.now() >= hasta) return null
      await espera(PREGUNTA_MS)
    }
  }

  private async totalDe(id: string): Promise<number | null> {
    const c = this.totales.get(id)
    if (c && Date.now() - c.t < VIGENCIA_TOTAL_MS) return c.total
    const total = await infoPlaylist(id)
      .then((i) => i.total)
      .catch(() => null)
    this.totales.set(id, { total, t: Date.now() })
    return total
  }

  private publicarLista(e: EnlaceSpotify, s: EstadoSpotify) {
    this.alLista({
      uri: e.uri,
      id: e.id,
      cancionUri: s.uri ?? undefined,
      cancion: s.nombre,
      artista: s.artista,
      aleatorio: s.aleatorio,
      repetir: s.repeticion == null ? null : s.repeticion === 'context',
      control: true,
    })
  }

  /**
   * Pone una playlist con sus preferencias, en orden y comprobando cada paso:
   * 1) se elige la canción de inicio (primera, concreta o al azar si se sabe cuántas hay);
   * 2) si el aleatorio estaba activado, se desactiva y se confirma (para que Spotify respete la canción de inicio);
   * 3) se reproduce la lista desde esa canción y se confirma que suena ESTA lista (y la canción pedida, si se sabe);
   * 4) solo entonces se activa (o no) el aleatorio para las siguientes y se fija «repetir la lista», confirmando cada uno.
   * Lo que no se puede garantizar se dice en el aviso; nunca se da por hecho.
   */
  private async ejecutarLista(g: number, e: EnlaceSpotify, op: DatosOpciones) {
    const avisos: string[] = []
    const d = await elegirDispositivo()
    if (!this.vigente(g)) return
    if (!d) throw new ErrorSpotify('sin-dispositivo')
    this.usarDispositivo(d)

    // 1) Canción de inicio.
    let desde: Desplazamiento = { position: 0 }
    let esperada: string | null = null
    if (op.inicio === 'concreta' && op.inicio_uri) {
      desde = { uri: op.inicio_uri }
      esperada = op.inicio_uri
    } else if (op.inicio === 'concreta' && op.inicio_posicion != null) {
      const total = await this.totalDe(e.id)
      if (total != null && op.inicio_posicion >= total) avisos.push(`La lista tiene ${total} canciones: no hay canción ${op.inicio_posicion + 1}. Empieza por la primera.`)
      else desde = { position: op.inicio_posicion }
    } else if (op.inicio === 'aleatoria') {
      const total = await this.totalDe(e.id)
      if (total && total > 0) desde = { position: Math.floor(Math.random() * total) }
      else avisos.push('No se ha podido elegir una canción al azar: Spotify no dice cuántas canciones tiene esta playlist. Empieza por la primera.')
    }
    if (!this.vigente(g)) return

    // 2) Aleatorio desactivado ANTES de empezar (si estaba activado), confirmado.
    const previo = await estadoActual().catch(() => null)
    if (!this.vigente(g)) return
    if (previo?.aleatorio) {
      await modoAleatorio(false, d.id).catch(() => {})
      await this.esperarEstado(g, (s) => s.aleatorio === false, CONFIRMAR_MODO_MS)
      if (!this.vigente(g)) return
    }

    // 3) Reproducir la lista desde la canción elegida. Si Spotify no acepta esa canción, desde la primera (avisando).
    try {
      await reproducirEn(d, e, null, desde)
    } catch (err) {
      const conInicio = 'uri' in desde || desde.position > 0
      if (!conInicio || !(err instanceof ErrorSpotify) || !['sin-dispositivo', 'otro'].includes(err.codigo)) throw err
      if (!this.vigente(g)) return
      avisos.push('Spotify no ha aceptado la canción de inicio elegida: empieza por la primera.')
      esperada = null
      await reproducirEn(d, e, null, { position: 0 })
    }
    if (!this.vigente(g)) return
    this.sonando = true
    this.informar('cargando', '')
    let s1 = await this.esperarEstado(g, (s) => s.sonando && suenaEsto(s, e), CONFIRMAR_INICIO_MS)
    if (!this.vigente(g)) return
    // Si antes no sonaba nada, Spotify no dijo si el aleatorio estaba activado. Si lo está, pudo ignorar la canción de
    // inicio: se desactiva, se confirma y se vuelve a poner desde la canción elegida (una sola vez).
    if (s1 && s1.aleatorio === true) {
      await modoAleatorio(false, d.id).catch(() => {})
      await this.esperarEstado(g, (s) => s.aleatorio === false, CONFIRMAR_MODO_MS)
      if (!this.vigente(g)) return
      await reproducirEn(d, e, null, esperada ? { uri: esperada } : desde).catch(() => {})
      if (!this.vigente(g)) return
      s1 = await this.esperarEstado(g, (s) => s.sonando && suenaEsto(s, e) && s.aleatorio === false, CONFIRMAR_INICIO_MS)
      if (!this.vigente(g)) return
    }
    if (!s1) {
      this.sonando = false
      const ahora = await estadoActual().catch(() => null)
      if (!this.vigente(g)) return
      this.informar('pausa', ahora?.uri && !suenaEsto(ahora, e) ? AVISO_OTRA : AVISO_NO_EMPIEZA)
      return
    }
    if (esperada && s1.uri !== esperada)
      avisos.push('Spotify ha empezado por otra canción: la elegida no está en esta playlist o Spotify no la ha encontrado.')

    // 4) Aleatorio para las siguientes y «repetir la lista», cada uno confirmado.
    const quiereAleatorio = op.continuar === 'aleatorio'
    let ultimo: EstadoSpotify = s1
    if ((s1.aleatorio ?? false) !== quiereAleatorio) {
      await modoAleatorio(quiereAleatorio, d.id).catch(() => {})
      const s2 = await this.esperarEstado(g, (s) => s.aleatorio === quiereAleatorio, CONFIRMAR_MODO_MS)
      if (!this.vigente(g)) return
      if (s2) ultimo = s2
      else avisos.push(`Spotify no ha confirmado el ${quiereAleatorio ? 'modo aleatorio' : 'orden de la lista'}: revísalo en la barra.`)
    }
    const confirmado = await this.repetirLista(g, this.repetir, false)
    if (!this.vigente(g)) return
    if (confirmado) ultimo = confirmado
    else avisos.push('Spotify no ha confirmado «repetir la lista»: revísalo en la barra.')

    this.publicarLista(e, ultimo)
    this.informar('sonando', avisos.join(' '))
    this.empezarSondeo(g)
  }

  /** Fija «repetir la lista» (context) o no (off), solo si sigue sonando la lista de DFY. Devuelve el estado confirmado. */
  private async repetirLista(g: number, valor: boolean, avisar = true): Promise<EstadoSpotify | null> {
    const e = this.actual
    if (!e || e.tipo !== 'playlist') return null
    const s = await estadoActual().catch(() => null)
    if (!this.vigente(g) || !s || !suenaEsto(s, e)) return null
    const modo = valor ? 'context' : 'off'
    if (s.repeticion !== modo) await modoRepetir(modo, this.dispositivo?.id).catch(() => {})
    const ok = s.repeticion === modo ? s : await this.esperarEstado(g, (x) => x.repeticion === modo, CONFIRMAR_MODO_MS)
    if (!this.vigente(g)) return null
    if (ok) this.publicarLista(e, ok)
    else if (avisar) this.informar(this.sonando ? 'sonando' : 'pausa', 'Spotify no ha confirmado «repetir la lista».')
    return ok
  }

  /** Comprueba que sigue sonando la lista de DFY antes de tocar nada; si no, no se altera lo que eligió el usuario en Spotify. */
  private async listaPropia(g: number): Promise<{ e: EnlaceSpotify; s: EstadoSpotify } | null> {
    const e = this.actual
    if (!e || e.tipo !== 'playlist') return null
    const s = await estadoActual().catch(() => null)
    if (!this.vigente(g)) return null
    if (!s || !suenaEsto(s, e)) {
      this.sonando = false
      this.informar('otra', AVISO_OTRA)
      return null
    }
    return { e, s }
  }

  /** Siguiente o anterior canción de la playlist de DFY (nunca de otra cosa que suene en Spotify). */
  saltarLista(hacia: 'next' | 'previous') {
    const g = this.generacion
    void (async () => {
      const propia = await this.listaPropia(g)
      if (!propia) return
      const { e, s } = propia
      try {
        await saltar(hacia, this.dispositivo?.id)
      } catch (err) {
        if (this.vigente(g)) this.informar(this.sonando ? 'sonando' : 'pausa', err instanceof ErrorSpotify ? err.message : 'Spotify no ha respondido.')
        return
      }
      // Spotify cambia poco después: se espera a ver otra canción (o la misma desde el principio, con «anterior»).
      const cambio = await this.esperarEstado(
        g,
        (x) => suenaEsto(x, e) && (x.uri !== s.uri || (hacia === 'previous' && (x.progreso ?? Infinity) < 3000)),
        CONFIRMAR_MODO_MS,
      )
      if (!this.vigente(g)) return
      const fin = cambio ?? (await estadoActual().catch(() => null))
      if (!this.vigente(g) || !fin) return
      if (!suenaEsto(fin, e)) return this.informar('otra', AVISO_OTRA)
      this.sonando = fin.sonando
      this.publicarLista(e, fin)
      this.informar(fin.sonando ? 'sonando' : 'pausa', '')
    })()
  }

  /** Activa o desactiva el aleatorio de la playlist que suena (sin cambiar la canción actual). */
  alternarAleatorio() {
    const g = this.generacion
    void (async () => {
      const propia = await this.listaPropia(g)
      if (!propia) return
      const { e, s } = propia
      const nuevo = !(s.aleatorio ?? false)
      try {
        await modoAleatorio(nuevo, this.dispositivo?.id)
      } catch (err) {
        if (this.vigente(g)) this.informar(this.sonando ? 'sonando' : 'pausa', err instanceof ErrorSpotify ? err.message : 'Spotify no ha respondido.')
        return
      }
      const ok = await this.esperarEstado(g, (x) => x.aleatorio === nuevo, CONFIRMAR_MODO_MS)
      if (!this.vigente(g)) return
      if (ok) this.publicarLista(e, ok)
      this.informar(this.sonando ? 'sonando' : 'pausa', ok ? '' : 'Spotify no ha confirmado el cambio de aleatorio.')
    })()
  }

  /** Reproduce una canción concreta de la playlist que suena, conservando su aleatorio y «repetir la lista». */
  cancionDeLista(uri: string, aleatorio: boolean | null) {
    const e = this.actual
    if (!e || e.tipo !== 'playlist') return Promise.resolve()
    const base = this.opciones ?? opcionesPorDefecto(this.repetir)
    const op: DatosOpciones = {
      ...base,
      inicio: 'concreta',
      inicio_uri: uri,
      inicio_posicion: null,
      continuar: (aleatorio ?? base.continuar === 'aleatorio') ? 'aleatorio' : 'secuencial',
    }
    const g = ++this.generacion
    this.limpiarTemporizadores()
    const tarea = this.cola
      .then(() => this.ejecutarLista(g, e, op))
      .catch((err) => {
        if (this.vigente(g)) this.informar('error', err instanceof ErrorSpotify ? err.message : 'Spotify no ha respondido.')
      })
    this.cola = tarea.catch(() => {})
    return tarea
  }

  private limpiarTemporizadores() {
    window.clearInterval(this.sondeo)
    window.clearTimeout(this.corte)
    window.clearTimeout(this.comprobacion)
  }
}

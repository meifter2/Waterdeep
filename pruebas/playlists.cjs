// Playlists de Spotify (bd/006): categoría, opciones (inicio, continuación, repetir), Spotify Connect y su secuencia de
// órdenes, controles de la barra, reproductor integrado, apertura externa con ambientes, sesiones, carpetas y copias.
// TODO es Spotify SIMULADO (Web API e iframe). Puertos: 4175 (modo local + Spotify) y 4176 (Supabase simulado + Spotify).
// El simulador reproduce comportamientos documentados o posibles de Spotify: órdenes que se aplican con retraso (no
// garantiza el orden), playlists ajenas sin contenido legible (modo desarrollo 2026), privadas sin permiso, offset rechazado.
const { chromium } = require('playwright');
const { SPOTIFY } = require('./falsos.cjs');
const { wav, comprobador } = require('./ayuda.cjs');
const { comprobar, fin } = comprobador();
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const cors = { 'access-control-allow-origin': '*' };

const id22 = (base) => (base + '0000000000000000000000').slice(0, 22);
const CANCIONES = ['Ciudad tranquila', 'Mercado', 'Callejones', 'Town in Chaos', 'Huida', 'Amanecer'];
const pista = (n) => ({ uri: `spotify:track:${id22('cancion' + n + 'x')}`, name: CANCIONES[n], artists: [{ name: 'Bardo' }] });
const LISTAS = {
  [id22('propia')]: { nombre: 'DnD Combat Music', propia: true, legible: 'si', canciones: CANCIONES.map((_, n) => pista(n)) },
  [id22('ajena')]: { nombre: 'Tavern Classics', propia: false, legible: 'metadatos', canciones: CANCIONES.map((_, n) => pista(n)) },
  [id22('privada')]: { nombre: 'Privada', propia: false, legible: 'no', canciones: CANCIONES.slice(0, 3).map((_, n) => pista(n)) },
  [id22('otra')]: { nombre: 'Otra del usuario', propia: true, legible: 'si', canciones: [pista(5)] },
};
const [PROPIA, AJENA, PRIVADA, OTRA] = Object.keys(LISTAS);
const web = (id) => `https://open.spotify.com/playlist/${id}`;
const ctxUri = (id) => `spotify:playlist:${id}`;

/** Spotify Web API simulada (estado del reproductor + playlists). */
function spotifySimulado() {
  const api = [];
  const sp = { contexto: null, i: 0, sonando: false, aleatorio: false, repeticion: 'off', progreso: 0 };
  const opciones = { retrasoPlay: 0, retrasoModo: 0, ignorarOffsetConAleatorio: true, ignorarAleatorio: false, fallarPlay: 0 };
  const lista = () => (sp.contexto ? LISTAS[sp.contexto.split(':')[2]] : null);
  const actual = () => lista()?.canciones[sp.i] ?? null;
  const dispositivo = { id: 'pc1', name: 'Mi PC', type: 'Computer', is_active: true, is_restricted: false, volume_percent: 60, supports_volume: true };
  const tarde = (fn) => (opciones.retrasoModo ? setTimeout(fn, opciones.retrasoModo) : fn());
  const ok = (r) => r.fulfill({ status: 204, body: '', headers: cors });
  const montar = async (ctx, base) => {
    await ctx.route(/accounts\.spotify\.com\/authorize/, (r) => {
      const u = new URL(r.request().url());
      return r.fulfill({ status: 302, headers: { location: `${base}spotify?code=c&state=${u.searchParams.get('state')}` } });
    });
    await ctx.route(/accounts\.spotify\.com\/api\/token/, (r) => r.fulfill({ json: { access_token: 'a', refresh_token: 'r', expires_in: 3600 }, headers: cors }));
    await ctx.route(/api\.spotify\.com\/v1/, async (r) => {
      const req = r.request();
      const u = new URL(req.url());
      const m = req.method();
      const ruta = u.pathname.replace('/v1', '');
      api.push({ m, ruta, q: u.search, cuerpo: req.postData() ? JSON.parse(req.postData()) : null, t: Date.now() });
      if (ruta === '/me/player/devices') return r.fulfill({ json: { devices: [dispositivo] }, headers: cors });
      if (ruta === '/me/player/play' && m === 'PUT') {
        if (opciones.retrasoPlay) await esperar(opciones.retrasoPlay);
        if (opciones.fallarPlay) { opciones.fallarPlay--; return r.fulfill({ status: 500, json: { error: { status: 500 } }, headers: cors }); }
        const c = req.postData() ? JSON.parse(req.postData()) : null;
        if (c?.context_uri) {
          const l = LISTAS[c.context_uri.split(':')[2]];
          let i = 0;
          if (c.offset?.uri) {
            i = l.canciones.findIndex((x) => x.uri === c.offset.uri);
            if (i < 0) return r.fulfill({ status: 400, json: { error: { status: 400, message: 'Invalid offset' } }, headers: cors });
          } else if (c.offset?.position != null) {
            if (c.offset.position >= l.canciones.length) return r.fulfill({ status: 400, json: { error: { status: 400 } }, headers: cors });
            i = c.offset.position;
          }
          // Comportamiento posible de Spotify: con aleatorio activado, ignora la canción de inicio pedida.
          if (sp.aleatorio && opciones.ignorarOffsetConAleatorio) i = (i + 2) % l.canciones.length;
          Object.assign(sp, { contexto: c.context_uri, i, sonando: true, progreso: 0 });
        } else if (c?.uris) Object.assign(sp, { contexto: null, i: 0, sonando: true });
        else sp.sonando = true;
        return ok(r);
      }
      if (ruta === '/me/player/shuffle') { const v = u.searchParams.get('state') === 'true'; if (!opciones.ignorarAleatorio) tarde(() => (sp.aleatorio = v)); return ok(r); }
      if (ruta === '/me/player/repeat') { const v = u.searchParams.get('state'); tarde(() => (sp.repeticion = v)); return ok(r); }
      if (ruta === '/me/player/next' && m === 'POST') {
        const n = lista()?.canciones.length ?? 1;
        if (sp.aleatorio) sp.i = (sp.i + 3) % n;
        else if (sp.i + 1 < n) sp.i++;
        else if (sp.repeticion === 'context') sp.i = 0;
        else sp.sonando = false;
        sp.progreso = 0;
        return ok(r);
      }
      if (ruta === '/me/player/previous' && m === 'POST') { sp.i = Math.max(0, sp.i - 1); sp.progreso = 0; return ok(r); }
      if (ruta === '/me/player/pause') { sp.sonando = false; return ok(r); }
      if (ruta === '/me/player' && m === 'GET') {
        if (!sp.contexto && !actual()) return r.fulfill({ status: 204, body: '', headers: cors });
        const item = actual();
        return r.fulfill({
          json: { is_playing: sp.sonando, progress_ms: sp.progreso, item, context: sp.contexto ? { uri: sp.contexto } : null, shuffle_state: sp.aleatorio, repeat_state: sp.repeticion, device: dispositivo },
          headers: cors,
        });
      }
      // Playlists: propias legibles; ajenas solo metadatos (sin «items»); privadas sin permiso (404).
      let mm;
      if ((mm = ruta.match(/^\/playlists\/(\w+)\/(items|tracks)$/))) {
        const l = LISTAS[mm[1]];
        if (!l || l.legible !== 'si') return r.fulfill({ status: 403, json: { error: { status: 403 } }, headers: cors });
        const desde = Number(u.searchParams.get('offset') || 0);
        const filas = l.canciones.slice(desde, desde + 50).map((x) => (mm[2] === 'items' ? { item: x } : { track: x }));
        return r.fulfill({ json: { items: filas, total: l.canciones.length, next: null }, headers: cors });
      }
      if ((mm = ruta.match(/^\/playlists\/(\w+)$/))) {
        const l = LISTAS[mm[1]];
        if (!l || l.legible === 'no') return r.fulfill({ status: 404, json: { error: { status: 404 } }, headers: cors });
        return r.fulfill({ json: { name: l.nombre, owner: { display_name: l.propia ? 'Yo' : 'Otro' }, ...(l.legible === 'si' ? { items: { total: l.canciones.length } } : {}) }, headers: cors });
      }
      return ok(r);
    });
    await ctx.route('https://open.spotify.com/embed/iframe-api/v1', (r) => r.fulfill({ contentType: 'text/javascript', body: SPOTIFY }));
    await ctx.route(/youtube\.com|open\.spotify\.com\/oembed/, (r) => r.fulfill({ body: '' }));
  };
  return { api, sp, opciones, montar };
}

/** Crea una tarjeta de Playlists con su enlace y, opcionalmente, configura sus opciones en el editor. */
async function crearPlaylist(p, nombre, enlace, configurar) {
  await p.getByRole('button', { name: /^Añadir playlist/ }).first().click();
  await p.waitForSelector('dialog[open] #ed-nombre');
  await p.fill('#ed-nombre', nombre);
  await p.getByRole('button', { name: 'Enlace', exact: true }).click();
  await p.fill('#nuevo-enlace', enlace);
  await p.getByRole('button', { name: 'Añadir enlace' }).click();
  await p.waitForSelector('.opciones-lista');
  if (configurar) await configurar(p.locator('dialog[open]'));
  await p.getByRole('button', { name: 'Guardar', exact: true }).click();
  await p.waitForSelector('dialog[open]', { state: 'detached', timeout: 15000 });
}

(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

  // ══════════ Modo local + Spotify (4175) ══════════
  {
    const BASE = 'http://localhost:4175/';
    const S = spotifySimulado();
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    await S.montar(ctx, BASE);
    await ctx.addInitScript(() => {
      window.__abiertos = [];
      window.open = (u) => { window.__abiertos.push(String(u)); return null; };
      Math.random = () => 0.5; // azar determinista para comprobar la posición pedida
    });
    await ctx.route('https://sonidos.dfy.test/**', (r) => r.fulfill({ status: 200, body: wav(20), headers: { 'content-type': 'audio/wav' } }));
    const p = await ctx.newPage();
    const errores = [];
    p.on('pageerror', (e) => errores.push(String(e)));
    await p.goto(BASE);
    await p.evaluate(() => { localStorage.clear(); localStorage.setItem('banda-sonora:mezcla', JSON.stringify({ transicion: 'instantaneo', entrada: 0, salida: 0 })); });
    await p.reload();
    await p.waitForSelector('.seccion-playlist');

    const boton = (n, exact = true) => p.getByRole('button', { name: n, exact });
    const estado = () => p.locator('.reproductor-estado').innerText();
    const guardado = () => p.evaluate(() => JSON.parse(localStorage.getItem('banda-sonora:biblioteca')));
    const plays = () => S.api.filter((x) => x.m === 'PUT' && x.ruta === '/me/player/play');
    const desdeAqui = (n) => S.api.slice(n);
    const sonandoTexto = (t, ms = 9000) =>
      p.waitForFunction((x) => document.querySelector('.reproductor-estado')?.textContent.includes(x), t, { timeout: ms }).catch(async (e) => {
        console.log('ESPERABA', t, '| ESTADO:', await estado(), '| AVISOS:', await p.locator('.reproductor-aviso').allInnerTexts(), '| API:', S.api.slice(-8).map((x) => `${x.m} ${x.ruta}${x.q}`).join(', '), '| SP:', JSON.stringify(S.sp));
        throw e;
      });

    comprobar('Nueva categoría «Playlists» en Main (8 categorías)', (await p.locator('.seccion').count()) === 8 && (await p.locator('.seccion-playlist h2').innerText()).startsWith('Playlists'));

    // ── Tarjetas ──
    await crearPlaylist(p, 'Combate', web(PROPIA), async (d) => {
      await d.getByLabel('Una canción concreta').check();
      await d.getByLabel('Enlace de la canción o su número en la lista').fill(`https://open.spotify.com/track/${id22('cancion3x')}`);
      await d.getByRole('button', { name: 'Usar' }).click();
      await d.getByLabel('Aleatorio').check();
    });
    await crearPlaylist(p, 'Música de taberna', web(AJENA), async (d) => {
      await d.getByLabel('Repetir la playlist al terminar').uncheck();
    });
    await crearPlaylist(p, 'Exploración', web(PROPIA), async (d) => {
      await d.getByLabel('Una canción al azar').check();
    });
    await crearPlaylist(p, 'Miedo', web(PRIVADA), async (d) => {
      await d.getByLabel('Una canción al azar').check();
    });
    await crearPlaylist(p, 'Drama', web(AJENA), async (d) => {
      await d.getByLabel('Una canción concreta').check();
      await d.getByLabel('Enlace de la canción o su número en la lista').fill('3');
      await d.getByRole('button', { name: 'Usar' }).click();
    });
    await crearPlaylist(p, 'Perdida', web(PROPIA), async (d) => {
      await d.getByLabel('Una canción concreta').check();
      await d.getByLabel('Enlace de la canción o su número en la lista').fill(`https://open.spotify.com/track/${id22('noEstaEnLaLista')}`);
      await d.getByRole('button', { name: 'Usar' }).click();
    });
    const g0 = await guardado();
    const opc = (nombre) => {
      const el = g0.elementos.find((e) => e.nombre === nombre);
      const pi = g0.pistas.find((x) => x.elemento_id === el.id);
      return g0.opciones_playlist.find((o) => o.pista_id === pi.id);
    };
    comprobar('Se guardan las preferencias por playlist', opc('Combate')?.inicio === 'concreta' && opc('Combate').continuar === 'aleatorio' && opc('Combate').repetir === true && opc('Música de taberna').repetir === false && opc('Exploración').inicio === 'aleatoria' && opc('Drama').inicio_posicion === 2, JSON.stringify(g0.opciones_playlist));
    comprobar('Las canciones no se convierten en tarjetas', (await p.locator('.seccion-playlist .tarjeta').count()) === 6 && g0.elementos.length === 6);
    comprobar('Indicador de aleatorio en la tarjeta', (await p.locator('.tarjeta', { hasText: 'Combate' }).locator('.tarjeta-lista').innerText()).includes('aleatoria'));

    // ── Reproductor integrado (sin conectar Spotify) ──
    await boton('Reproducir Combate').click();
    await p.waitForSelector('[data-lista].reproductor-aviso', { timeout: 8000 });
    comprobar('Integrado: dice qué opciones NO se pueden aplicar', (await p.locator('[data-lista].reproductor-aviso').innerText()).includes('desde su primera canción y en orden'));
    comprobar('Integrado: siguiente, anterior y aleatorio desactivados', (await boton('Canción siguiente').isDisabled()) && (await boton('Canción anterior').isDisabled()) && (await boton('Aleatorio').isDisabled()));
    comprobar('Integrado: no se envía nada a la API de Spotify', S.api.length === 0);
    await boton('Detener').click();

    // ── Conectar Spotify ──
    await boton('Conectar Spotify').click();
    await p.waitForSelector('text=Spotify conectado', { timeout: 10000 });

    // ── Canción concreta + aleatorio después (con el aleatorio previo ACTIVADO, que haría ignorar el inicio) ──
    S.sp.aleatorio = true;
    S.opciones.retrasoModo = 500; // las órdenes se aplican tarde, como avisa Spotify
    let n = S.api.length;
    await boton('Reproducir Combate').click();
    await sonandoTexto('Town in Chaos');
    await esperar(1200);
    let l = desdeAqui(n);
    // Antes no sonaba nada: Spotify no dice si el aleatorio está activado. DFY empieza, lo detecta, lo desactiva,
    // lo confirma y vuelve a poner la canción elegida; después activa el aleatorio y «repetir la lista».
    const iOff = l.findIndex((x) => x.ruta === '/me/player/shuffle' && x.q.includes('false'));
    const iPlay = l.findLastIndex((x) => x.ruta === '/me/player/play');
    const iOn = l.findIndex((x) => x.ruta === '/me/player/shuffle' && x.q.includes('true'));
    const iRep = l.findIndex((x) => x.ruta === '/me/player/repeat');
    comprobar('Secuencia: aleatorio OFF → play definitivo → aleatorio ON → repetir (en ese orden)', iOff >= 0 && iOff < iPlay && iPlay < iOn && iOn < iRep, l.map((x) => x.ruta + x.q).join(' | '));
    comprobar('Cada orden espera a que Spotify confirme la anterior', l.slice(iOff + 1, iPlay).some((x) => x.ruta === '/me/player' && x.m === 'GET') && l.slice(iPlay + 1, iOn).some((x) => x.ruta === '/me/player' && x.m === 'GET') && l.slice(iOn + 1, iRep).some((x) => x.ruta === '/me/player' && x.m === 'GET'));
    comprobar('Play con la playlist y la canción elegida (offset por URI)', plays().at(-1).cuerpo.context_uri === ctxUri(PROPIA) && plays().at(-1).cuerpo.offset?.uri === pista(3).uri);
    comprobar('Empieza por «Town in Chaos» y sigue en aleatorio con «repetir la lista»', S.sp.i === 3 && S.sp.aleatorio === true && S.sp.repeticion === 'context');
    comprobar('Barra: canción actual, aleatorio y repetir la playlist marcados', (await estado()).includes('Town in Chaos') && (await boton('Aleatorio').getAttribute('aria-pressed')) === 'true' && (await boton('Repetir la playlist').getAttribute('aria-pressed')) === 'true');
    S.opciones.retrasoModo = 0;

    // ── Siguiente en aleatorio ──
    n = S.api.length;
    await boton('Canción siguiente').click();
    await sonandoTexto(CANCIONES[0]);
    comprobar('Siguiente (aleatorio): cambia la canción y la barra la muestra', desdeAqui(n).some((x) => x.ruta === '/me/player/next') && S.sp.i === 0);

    // ── Primera canción, en orden; siguiente y anterior ──
    await boton('Reproducir Música de taberna').click();
    await sonandoTexto(CANCIONES[0]);
    comprobar('Primera canción: offset 0 y en orden, sin repetir', plays().at(-1).cuerpo.offset?.position === 0 && S.sp.aleatorio === false && S.sp.repeticion === 'off');
    await boton('Canción siguiente').click();
    await sonandoTexto(CANCIONES[1]);
    await boton('Canción anterior').click();
    await sonandoTexto(CANCIONES[0]);
    comprobar('Siguiente y anterior en orden', S.sp.i === 0);

    // ── Fin de la playlist sin repetición ──
    S.sp.i = 5;
    await boton('Canción siguiente').click();
    await p.waitForFunction(() => document.querySelector('.reproductor-estado')?.textContent.startsWith('En pausa'), null, { timeout: 9000 });
    comprobar('Fin de la playlist sin repetir: se detiene (En pausa)', S.sp.sonando === false);

    // ── Playlist ajena: sin contenido legible ──
    await boton('Reproducir Música de taberna').click();
    await sonandoTexto('Sonando');
    await boton('Canciones').click();
    await p.waitForSelector('.canciones-lista .aviso');
    comprobar('Ajena: «Canciones» explica que Spotify no deja leerla', (await p.locator('.canciones-lista .aviso').innerText()).includes('solo se pueden leer las tuyas o colaborativas'));
    await boton('Cerrar').click();

    // ── Canción por posición en una ajena (número 3) ──
    await boton('Reproducir Drama').click();
    await sonandoTexto(CANCIONES[2]);
    comprobar('Concreta por número en una ajena: offset posición 2', plays().at(-1).cuerpo.offset?.position === 2);

    // ── Aleatoria: propia (se sabe cuántas hay) y privada (no se sabe) ──
    await boton('Reproducir Exploración').click();
    await sonandoTexto(CANCIONES[3]);
    comprobar('Aleatoria en una propia: posición al azar dentro de la lista (6 canciones → 3)', plays().at(-1).cuerpo.offset?.position === 3 && !(await p.locator('.reproductor-aviso').count()));
    await boton('Reproducir Miedo').click();
    await sonandoTexto('Sonando');
    await esperar(300);
    comprobar('Aleatoria sin datos (privada): empieza por la primera y lo AVISA', plays().at(-1).cuerpo.offset?.position === 0 && (await p.locator('.reproductor-aviso').first().innerText()).includes('No se ha podido elegir una canción al azar'));

    // ── Canción elegida que no está en la playlist: Spotify la rechaza ──
    await boton('Reproducir Perdida').click();
    await sonandoTexto('Sonando');
    await esperar(300);
    comprobar('Canción que no está en la lista: empieza por la primera y lo avisa', S.sp.i === 0 && S.sp.contexto === ctxUri(PROPIA) && (await p.locator('.reproductor-aviso').first().innerText()).includes('no ha aceptado la canción de inicio'));

    // ── Elegir canción desde la barra (propia, legible) ──
    await boton('Reproducir Combate').click();
    await sonandoTexto('Town in Chaos');
    await boton('Canciones').click();
    await p.waitForSelector('.canciones-lista .cancion');
    comprobar('Propia: «Canciones» muestra la lista y marca la actual', (await p.locator('.canciones-lista .cancion').count()) === 6 && (await p.locator('.canciones-lista .cancion[aria-current="true"]').innerText()).includes('Town in Chaos'));
    n = S.api.length;
    await p.locator('.canciones-lista .cancion', { hasText: 'Huida' }).click();
    await sonandoTexto('Huida');
    l = desdeAqui(n);
    const jOff = l.findIndex((x) => x.ruta === '/me/player/shuffle' && x.q.includes('false'));
    const jPlay = l.findIndex((x) => x.ruta === '/me/player/play');
    comprobar('Con el aleatorio activado y conocido: se desactiva ANTES del primer play (un solo play)', jOff >= 0 && jOff < jPlay && l.filter((x) => x.ruta === '/me/player/play').length === 1, l.map((x) => x.ruta + x.q).join(' | '));
    comprobar('Tocar una canción de la lista la pone y conserva el aleatorio', S.sp.i === 4 && S.sp.aleatorio === true && plays().at(-1).cuerpo.offset?.uri === pista(4).uri);

    // ── Cambiar aleatorio y repetir desde la barra ──
    await boton('Aleatorio').click();
    await p.waitForFunction(() => document.querySelector('[aria-label="Aleatorio"]')?.getAttribute('aria-pressed') === 'false', null, { timeout: 5000 });
    await boton('Repetir la playlist').click();
    await p.waitForFunction(() => document.querySelector('[aria-label="Repetir la playlist"]')?.getAttribute('aria-pressed') === 'false', null, { timeout: 5000 });
    comprobar('Barra: aleatorio y repetir la playlist se cambian durante la partida', S.sp.aleatorio === false && S.sp.repeticion === 'off');

    // ── Fin con repetición ──
    await boton('Repetir la playlist').click();
    await p.waitForFunction(() => document.querySelector('[aria-label="Repetir la playlist"]')?.getAttribute('aria-pressed') === 'true', null, { timeout: 5000 });
    S.sp.i = 5;
    await boton('Canción siguiente').click();
    await sonandoTexto(CANCIONES[0]);
    comprobar('Fin de la playlist con repetición: vuelve a la primera', S.sp.sonando && S.sp.i === 0);

    // ── Cambio externo desde la app de Spotify ──
    S.sp.i = 2; // el usuario pasa de canción en la app oficial (misma lista)
    await sonandoTexto(CANCIONES[2], 7000);
    comprobar('Cambio de canción desde Spotify (misma lista): DFY lo refleja', !(await estado()).includes('otra canción'));
    S.sp.contexto = ctxUri(OTRA);
    S.sp.i = 0;
    await sonandoTexto('Spotify está con otra canción', 7000);
    n = S.api.length;
    comprobar('Otra lista elegida en Spotify: DFY no la toca (controles desactivados)', (await boton('Canción siguiente').isDisabled()) && (await boton('Aleatorio').isDisabled()));
    await esperar(500);
    comprobar('… y no envía saltos, aleatorio ni repetir a lo que eligió el usuario', !desdeAqui(n).some((x) => /next|previous|shuffle|repeat|play/.test(x.ruta)));

    // ── Una tarjeta individual sustituye a la playlist ──
    await p.getByRole('button', { name: /^Añadir personaje/ }).first().click();
    await p.fill('#ed-nombre', 'Durnan');
    await boton('Enlace').click();
    await p.fill('#nuevo-enlace', `https://open.spotify.com/track/${id22('durnan')}`);
    await boton('Añadir enlace').click();
    await boton('Guardar').click();
    await p.waitForSelector('dialog[open]', { state: 'detached' });
    await boton('Reproducir Combate').click();
    await sonandoTexto('Town in Chaos');
    await boton('Reproducir Durnan').click();
    await sonandoTexto('Sonando: Tema principal');
    comprobar('Una tarjeta individual sustituye a la playlist (sin controles de lista)', plays().at(-1).cuerpo.uris?.[0]?.includes(id22('durnan')) && (await boton('Repetir').count()) === 1, JSON.stringify(plays().at(-1).cuerpo) + ' repetir=' + (await boton('Repetir').count()) + ' ' + (await estado()));

    // ── Cambiar de playlist rápidamente con Spotify lento ──
    S.opciones.retrasoPlay = 700;
    S.opciones.retrasoModo = 300;
    await boton('Reproducir Combate').click();
    await esperar(150);
    await boton('Reproducir Música de taberna').click();
    await sonandoTexto(CANCIONES[0], 12000);
    await esperar(1500);
    comprobar('Cambio rápido con Spotify lento: gana la última (orden y opciones de Taberna)', S.sp.contexto === ctxUri(AJENA) && S.sp.aleatorio === false && S.sp.repeticion === 'off');
    S.opciones.retrasoPlay = 0;
    S.opciones.retrasoModo = 0;

    // ── Spotify no confirma el aleatorio ──
    S.opciones.ignorarAleatorio = true;
    await boton('Reproducir Combate').click();
    await sonandoTexto('Town in Chaos');
    await p.waitForFunction(() => [...document.querySelectorAll('.reproductor-aviso')].some((x) => x.textContent.includes('no ha confirmado el modo aleatorio')), null, { timeout: 9000 });
    comprobar('Si Spotify no confirma el aleatorio, se avisa (no se da por hecho)', (await boton('Aleatorio').getAttribute('aria-pressed')) === 'false');
    S.opciones.ignorarAleatorio = false;

    // ── Error de la API ──
    S.opciones.fallarPlay = 2;
    await boton('Reproducir Exploración').click();
    await p.waitForFunction(() => document.querySelector('.reproductor-estado')?.textContent.startsWith('No se puede reproducir'), null, { timeout: 8000 });
    comprobar('Error de la API de Spotify: mensaje claro', (await p.locator('.reproductor-aviso').first().innerText()).includes('Spotify no ha respondido'));
    S.opciones.fallarPlay = 0;

    // ── Con ambientes sonando: se abre en la app de Spotify y se explica el límite ──
    await p.getByRole('button', { name: /^Añadir ambiente/ }).first().click();
    await p.fill('#ed-nombre', 'Lluvia');
    await boton('Archivo propio').click();
    await p.setInputFiles('input[aria-label="Archivos de audio"]', { name: 'lluvia.wav', mimeType: 'audio/wav', buffer: wav(8) });
    await p.waitForSelector('.fila-pista');
    await boton('Guardar').click();
    await p.waitForSelector('dialog[open]', { state: 'detached', timeout: 15000 });
    await p.getByRole('button', { name: 'Activar ambiente Lluvia' }).click();
    await p.waitForFunction(() => window.__mezclaEstado().ambientes.some((c) => c.estado === 'sonando'), null, { timeout: 8000 });
    n = S.api.length;
    await boton('Reproducir Combate').click();
    await esperar(600);
    const abiertos = await p.evaluate(() => window.__abiertos);
    const avisoMezcla = await p.locator('.reproductor-aviso[data-mezcla]').innerText();
    comprobar('Con ambientes: la playlist se abre en la app de Spotify (sin mezclarla en DFY)', abiertos.at(-1) === web(PROPIA) && !desdeAqui(n).some((x) => x.ruta === '/me/player/play'));
    comprobar('… y explica que DFY no puede garantizar el inicio ni controlar la secuencia', avisoMezcla.includes('Spotify decide por dónde empieza la playlist') && avisoMezcla.includes('sigue en aleatorio') && avisoMezcla.includes('ni controlar aleatorio, repetir o pasar canciones'), avisoMezcla);
    comprobar('… y el ambiente sigue sonando', await p.evaluate(() => window.__mezclaEstado().ambientes.some((c) => c.estado === 'sonando')));
    await p.getByRole('button', { name: 'Detener ambiente Lluvia' }).click();
    await p.waitForFunction(() => !window.__mezclaEstado().ambientes.some((c) => c.estado === 'sonando' || c.estado === 'cargando'), null, { timeout: 8000 });

    // ── Sesiones y carpetas ──
    await p.locator('.seccion-playlist').getByRole('button', { name: 'Nueva carpeta' }).click();
    await p.locator('.seccion-playlist .carpeta-form input').fill('Música de rol');
    await p.locator('.seccion-playlist .carpeta-form').getByRole('button', { name: 'Crear carpeta' }).click();
    await p.waitForSelector('.seccion-playlist .carpeta');
    await boton('Seleccionar tarjetas').click();
    await p.getByRole('button', { name: /^Seleccionar Combate\b/ }).click();
    await p.selectOption('#seleccion-carpeta', { label: 'Música de rol' });
    await boton('Mover a carpeta').click();
    await esperar(200);
    await boton('Hecho').click();
    comprobar('Carpeta temática dentro de Playlists', (await p.locator('.seccion-playlist .carpeta[data-soltar-nombre="Música de rol"] .tarjeta-nombre').allInnerTexts()).join() === 'Combate');
    await boton('+ Nueva sesión').click();
    await boton('Crear sesión').click();
    await p.waitForSelector('dialog[open]', { state: 'detached' });
    await boton('+ Nueva sesión').click();
    await boton('Crear sesión').click();
    await p.waitForSelector('dialog[open]', { state: 'detached' });
    await boton('Traer tarjetas de Main').click();
    await p.getByRole('button', { name: /^Seleccionar Combate\b/ }).click();
    await p.selectOption('#seleccion-destino', { label: 'Sesión 1' });
    await boton('Añadir a la sesión').click();
    await esperar(150);
    await p.selectOption('#seleccion-destino', { label: 'Sesión 2' });
    await boton('Añadir a la sesión').click();
    await esperar(150);
    await boton('Hecho').click();
    await p.locator('.sesion-chip', { hasText: 'Sesión 1' }).click();
    const g1 = await guardado();
    const combate = g1.elementos.find((e) => e.nombre === 'Combate').id;
    comprobar('Una playlist en varias sesiones sin duplicarse', g1.sesion_elementos.filter((r) => r.elemento_id === combate).length === 2 && g1.elementos.filter((e) => e.nombre === 'Combate').length === 1);
    comprobar('En la sesión: Playlists con tarjetas directas (sin carpetas)', (await p.locator('.seccion-playlist .tarjeta-nombre').allInnerTexts()).join() === 'Combate' && (await p.locator('.carpeta').count()) === 0);
    await boton('Reproducir Combate').click();
    await sonandoTexto('Town in Chaos');
    comprobar('Desde la sesión suena con sus preferencias', plays().at(-1).cuerpo.offset?.uri === pista(3).uri);

    // ── Persistencia y copias ──
    await p.reload();
    await p.waitForSelector('.seccion-playlist');
    await p.locator('.sesion-chip', { hasText: 'Main' }).click();
    await boton('Editar Combate').click();
    comprobar('Tras recargar: las opciones siguen en el editor', (await p.getByLabel('Una canción concreta').isChecked()) && (await p.getByLabel('Aleatorio').isChecked()) && (await p.locator('.opciones-concreta .ayuda-normal').innerText()).includes('Empieza por'));
    await boton('Cancelar').click();
    const copia = await p.evaluate(() => localStorage.getItem('banda-sonora:biblioteca'));
    comprobar('La copia incluye las playlists y sus preferencias', JSON.parse(copia).opciones_playlist.length === 6 && JSON.parse(copia).elementos.some((e) => e.tipo === 'playlist'));
    const q = await ctx.newPage();
    await q.goto(BASE);
    await q.evaluate(() => localStorage.removeItem('banda-sonora:biblioteca'));
    await q.reload();
    await q.waitForSelector('.seccion-playlist');
    await q.getByRole('button', { name: 'Copias' }).click();
    await q.getByLabel('Pega aquí el texto de una copia').fill(JSON.stringify({ version: 4, elementos: [{ id: 'e1', tipo: 'lugar', nombre: 'Antigua', descripcion: '', retrato_ruta: null, orden: 0 }], recursos: [], pistas: [] }));
    await q.getByRole('button', { name: 'Comprobar texto' }).click();
    await q.getByRole('button', { name: 'Añadir', exact: true }).click();
    await esperar(300);
    await q.getByLabel('Pega aquí el texto de una copia').fill(copia);
    await q.getByRole('button', { name: 'Comprobar texto' }).click();
    await q.getByRole('button', { name: 'Añadir', exact: true }).click();
    await esperar(1200);
    const gi = await q.evaluate(() => JSON.parse(localStorage.getItem('banda-sonora:biblioteca')));
    const elI = gi.elementos.find((e) => e.nombre === 'Combate');
    const piI = gi.pistas.find((x) => x.elemento_id === elI?.id);
    const opI = gi.opciones_playlist.find((o) => o.pista_id === piI?.id);
    comprobar('Copia antigua (sin playlists) y copia nueva: se importan las playlists con sus preferencias', gi.elementos.some((e) => e.nombre === 'Antigua') && opI?.inicio === 'concreta' && opI.continuar === 'aleatorio' && opI.inicio_uri === pista(3).uri);
    comprobar('Sin errores de JavaScript (local)', errores.length === 0, errores.join(' / '));
    await ctx.close();
  }

  // ══════════ Supabase simulado + Spotify (4176): sin bd/006, con bd/006, persistencia y cerrar sesión ══════════
  {
    const BASE = 'http://localhost:4176/';
    const S = spotifySimulado();
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const UID = '11111111-1111-1111-1111-111111111111';
    const usuario = { id: UID, aud: 'authenticated', role: 'authenticated', email: 'dm@example.com', user_metadata: {}, app_metadata: { provider: 'email' } };
    const JWT = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, exp, role: 'authenticated', aud: 'authenticated' })}.firma`;
    const token = JSON.stringify({ access_token: JWT, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'r', user: usuario });
    const tablas = { elementos: [], recursos: [], pistas: [], sesiones: [], sesion_elementos: [], elementos_comunes: [], carpetas: [], carpeta_elementos: [], opciones_playlist: [] };
    let sin006 = true;
    let n = 0;
    const cuerpos = [];
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    await S.montar(ctx, BASE);
    await ctx.route('https://prueba.supabase.co/**', async (r) => {
      const req = r.request();
      const u = new URL(req.url());
      const t = u.pathname.match(/^\/rest\/v1\/(\w+)/)?.[1];
      const id = u.searchParams.get('id')?.replace('eq.', '');
      if (u.pathname.startsWith('/auth/v1/')) return r.fulfill(u.pathname.includes('/user') ? { json: usuario } : { status: 204, body: '' });
      if (!t) return r.fulfill({ status: 404, body: '' });
      if (sin006 && t === 'opciones_playlist') return r.fulfill({ status: 404, json: { code: 'PGRST205', message: "Could not find the table 'public.opciones_playlist' in the schema cache" } });
      if (req.method() === 'GET') return r.fulfill({ json: tablas[t] });
      if (req.method() === 'POST') {
        const c = JSON.parse(req.postData());
        cuerpos.push(c);
        if (sin006 && t === 'elementos' && c.tipo === 'playlist')
          return r.fulfill({ status: 400, json: { code: '23514', message: 'new row for relation "elementos" violates check constraint "elementos_tipo_check"' } });
        const f = { id: `${t}-${++n}`, ...c };
        tablas[t].push(f);
        return r.fulfill({ status: 201, json: f });
      }
      if (req.method() === 'PATCH') { const c = JSON.parse(req.postData()); cuerpos.push(c); tablas[t] = tablas[t].map((f) => (f.id === id ? { ...f, ...c } : f)); return r.fulfill({ status: 204, body: '' }); }
      if (req.method() === 'DELETE') { tablas[t] = tablas[t].filter((f) => f.id !== id); return r.fulfill({ status: 204, body: '' }); }
      return r.fulfill({ status: 404, body: '' });
    });
    const p = await ctx.newPage();
    const errores = [];
    p.on('pageerror', (e) => errores.push(String(e)));
    await p.goto(BASE);
    await p.evaluate((s) => localStorage.setItem('sb-prueba-auth-token', s), token);
    await p.reload();
    await p.waitForSelector('.seccion-playlist');
    const boton = (x, exact = true) => p.getByRole('button', { name: x, exact });

    // Sin bd/006: crear una playlist explica qué falta (y no rompe nada)
    await p.getByRole('button', { name: /^Añadir playlist/ }).first().click();
    await p.fill('#ed-nombre', 'Combate');
    await boton('Enlace').click();
    await p.fill('#nuevo-enlace', web(PROPIA));
    await boton('Añadir enlace').click();
    await p.waitForSelector('.opciones-lista');
    comprobar('Sin bd/006: el editor avisa de que las opciones no se guardarán', (await p.locator('.opciones-lista .aviso').innerText()).includes('bd/006-playlists.sql'));
    await boton('Guardar').click();
    await p.waitForSelector('dialog[open] .aviso[role="alert"]');
    comprobar('Sin bd/006: guardar una tarjeta de Playlists pide ejecutar la 006', (await p.locator('dialog[open] .aviso[role="alert"]').innerText()).includes('bd/006-playlists.sql'));
    await boton('Cancelar').click();

    // Con bd/006
    sin006 = false;
    tablas.recursos = []; // el recurso creado en el intento anterior no importa aquí
    await p.reload();
    await p.waitForSelector('.seccion-playlist');
    await crearPlaylist(p, 'Combate', web(PROPIA), async (d) => {
      await d.getByLabel('Aleatorio').check();
    });
    comprobar('Supabase: se guardan tarjeta y preferencias (sin enviar user_id)', tablas.elementos.some((e) => e.tipo === 'playlist') && tablas.opciones_playlist.length === 1 && tablas.opciones_playlist[0].continuar === 'aleatorio' && cuerpos.every((c) => !('user_id' in c)));
    await p.reload();
    await p.waitForSelector('.seccion-playlist .tarjeta');
    await boton('Editar Combate').click();
    comprobar('Supabase: tras recargar, las preferencias siguen', await p.getByLabel('Aleatorio').isChecked());
    await boton('Cancelar').click();

    // Cerrar sesión con la playlist sonando: se pausa (era de DFY)
    await boton('Conectar Spotify').click();
    await p.waitForSelector('text=Spotify conectado', { timeout: 10000 });
    await boton('Reproducir Combate').click();
    await p.waitForFunction(() => document.querySelector('.reproductor-estado')?.textContent.startsWith('Sonando'), null, { timeout: 9000 });
    const antes = S.api.length;
    await boton('Salir').click();
    await esperar(1500);
    comprobar('Cerrar sesión: la playlist de DFY se pausa en Spotify', S.api.slice(antes).some((x) => x.ruta === '/me/player/pause') && S.sp.sonando === false);
    comprobar('Sin errores de JavaScript (Supabase)', errores.length === 0, errores.join(' / '));
    await ctx.close();
  }

  const f = fin();
  await b.close();
  process.exit(f ? 1 : 0);
})();

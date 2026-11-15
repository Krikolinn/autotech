/* ============================================
   AUTOTECH PRO — tests/core-correcciones.test.mjs
   Correcciones post-Fase 4: origen efectivo, vendedor, marcas de refacción,
   mapa base (MapTiler) y "la última solicitud gana".
   Pruebas de COMPORTAMIENTO sobre el núcleo puro (sin DOM ni red).
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  coordenadasDeFila,
  describirOrigen,
  etiquetaDistancia,
  resolverModoGuardado,
  crearGestorUltimaSolicitud,
  resolverVendedor,
  marcaPiezaDe,
  extraerMarcasPieza,
  filtrarPorMarcaPieza,
  construirConfigTeselas,
  construirConfigTeselasRespaldo,
  elegirConfigTeselas,
  clasificarRespuestaTeselas,
  resolverOrigen,
  agruparEnSubOrdenes,
  calcularResumenPedido,
  compartirEnCurso,
  revalidarDestinos,
} from '../logistics-core.js';

// ── Coordenadas: datos ausentes no son posiciones ──

test('coordenadasDeFila: null, vacío y espacios NO se convierten en 0,0', () => {
  for (const fila of [
    { latitud: null, longitud: null },
    { latitud: '', longitud: '' },
    { latitud: '  ', longitud: ' ' },
    { latitud: undefined, longitud: undefined },
    { latitud: 25.6, longitud: null },
    { latitud: null, longitud: -100.3 },
    { latitud: true, longitud: false },
    { latitud: [], longitud: [] },
    null,
    undefined,
  ]) {
    assert.equal(coordenadasDeFila(fila), null, JSON.stringify(fila));
  }
});

test('coordenadasDeFila: acepta números reales, cadenas numéricas y el cero legítimo', () => {
  assert.deepEqual(coordenadasDeFila({ latitud: '25.67', longitud: '-100.31' }), { lat: 25.67, lng: -100.31 });
  assert.deepEqual(coordenadasDeFila({ lat: 0, lng: 0 }), { lat: 0, lng: 0 });
  assert.equal(coordenadasDeFila({ latitud: 91, longitud: 0 }), null);
  assert.equal(coordenadasDeFila({ latitud: 0, longitud: 181 }), null);
});

// ── Origen efectivo ────────────────────────

test('[coordenadas simuladas] describirOrigen: un fallo GPS queda pendiente y no estima distancias', () => {
  const origen = resolverOrigen({ modo: 'gps', gps: { motivo: 'permiso_denegado' } });
  assert.equal(origen.estado, 'pendiente');
  assert.equal(origen.fuente, null);
  assert.equal(origen.etiqueta, 'Ubicación pendiente');
  assert.equal(Object.hasOwn(origen, 'lat'), false);
  assert.equal(Object.hasOwn(origen, 'lng'), false);
  const d = describirOrigen(origen);
  assert.equal(d.esReferencia, false);
  assert.equal(d.distanciasEstimadas, false);
  assert.equal(d.expressConfirmable, false);
  assert.match(d.detalle, /denegado/);
  assert.match(d.detalle, /No calculamos distancias ni envío/);
});

test('describirOrigen: solo el GPS real confirma el Express; una dirección guardada no', () => {
  const gps = describirOrigen({ fuente: 'gps', etiqueta: 'GPS', motivo: null });
  assert.equal(gps.expressConfirmable, true);
  assert.equal(gps.distanciasEstimadas, false);
  const dir = describirOrigen({ fuente: 'direccion', etiqueta: 'Casa', motivo: 'permiso_denegado' });
  assert.equal(dir.expressConfirmable, false);
  assert.equal(dir.esReferencia, false);
  assert.match(dir.titulo, /Casa/);
});

test('describirOrigen: sin origen no inventa una ubicación', () => {
  for (const origen of [null, undefined, {}, { etiqueta: 'x' }]) {
    const d = describirOrigen(origen);
    assert.equal(d.fuente, 'desconocido');
    assert.equal(d.expressConfirmable, false);
    assert.equal(d.distanciasEstimadas, false);
  }
});

test('describirOrigen: cada motivo pendiente conocido da una razón legible y uno desconocido no rompe', () => {
  for (const motivo of ['permiso_pendiente', 'permiso_denegado', 'gps_no_disponible', 'gps_sin_respuesta', 'gps_sin_soporte', 'contexto_inseguro', 'direccion_sin_coordenadas', 'motivo_raro']) {
    const d = describirOrigen({ estado: 'pendiente', fuente: null, etiqueta: 'Ubicación pendiente', motivo });
    assert.equal(d.titulo, 'Ubicación pendiente', motivo);
    assert.equal(d.esReferencia, false, motivo);
    assert.ok(d.detalle.length > 20, motivo);
  }
});

test('etiquetaDistancia: solo fuentes explícitas válidas muestran kilómetros; pendiente no inventa 0 km', () => {
  assert.equal(etiquetaDistancia(8.6, { fuente: 'gps' }), '8.6 km');
  assert.equal(etiquetaDistancia(8.6, { fuente: 'direccion' }), '8.6 km');
  assert.equal(etiquetaDistancia(8.6, { fuente: 'manual' }), '8.6 km');
  assert.equal(etiquetaDistancia(8.6, { estado: 'pendiente', fuente: null }), 'Distancia no disponible');
  assert.equal(etiquetaDistancia(0, { estado: 'pendiente', fuente: null }), 'Distancia no disponible');
  for (const km of [null, undefined, NaN, Infinity, -1]) {
    assert.equal(etiquetaDistancia(km, { fuente: 'gps' }), 'Distancia no disponible');
  }
});

// ── Modo de origen guardado ────────────────

// **Validates: Requirements 2.3, 3.2, 3.6**
test('resolverModoGuardado: conserva pendiente, gps, manual y una dirección vigente', () => {
  const direcciones = [{ id: 7, lat: 25.6, lng: -100.3 }];
  for (const modo of ['pendiente', 'gps', 'manual']) {
    assert.deepEqual(resolverModoGuardado(modo, direcciones), { modo, recuperado: true });
  }
  assert.deepEqual(resolverModoGuardado('dir:7', direcciones), { modo: 'dir:7', recuperado: true });
});

// **Validates: Requirements 2.3**
test('resolverModoGuardado: ref se migra exclusivamente a pendiente con su motivo dedicado', () => {
  assert.deepEqual(
    resolverModoGuardado('ref', [{ id: 7, lat: 25.6, lng: -100.3 }]),
    { modo: 'pendiente', recuperado: false, migrado: true, motivo: 'ref_retirada' },
  );
});

test('resolverModoGuardado: tras cerrar sesión o borrar la dirección vuelve a pendiente', () => {
  assert.deepEqual(resolverModoGuardado('dir:7', []), { modo: 'pendiente', recuperado: false });
  assert.deepEqual(resolverModoGuardado('dir:7', [{ id: 8, lat: 1, lng: 1 }]), { modo: 'pendiente', recuperado: false });
});

test('resolverModoGuardado: una dirección sin coordenadas válidas no se recupera', () => {
  const sinCoordenadas = [{ id: 7, lat: null, lng: null }];
  assert.deepEqual(resolverModoGuardado('dir:7', sinCoordenadas), { modo: 'pendiente', recuperado: false });
  assert.deepEqual(resolverModoGuardado('dir:7', [{ id: 7, latitud: '', longitud: '' }]), { modo: 'pendiente', recuperado: false });
});

// **Validates: Requirements 2.3, 3.6**
test('resolverModoGuardado: valores desconocidos caen a pendiente sin simular una migración ref', () => {
  for (const modo of ['', 'xyz', 'dir:', 42]) {
    const actual = resolverModoGuardado(modo, []);
    assert.equal(actual.modo, 'pendiente');
    assert.equal(actual.migrado, undefined);
    assert.notEqual(actual.motivo, 'ref_retirada');
  }
});

// ── La última solicitud gana ───────────────

test('gestor: una respuesta antigua que llega tarde NO sobrescribe la selección reciente', async () => {
  const gestor = crearGestorUltimaSolicitud();
  let origenAplicado = null;

  // Solicitud 1: GPS lento (tarda 30 ms). Solicitud 2: pendiente inmediata.
  const solicitud = (nombre, esperaMs) => {
    const token = gestor.iniciar();
    return new Promise((resolver) => setTimeout(resolver, esperaMs)).then(() => {
      if (gestor.esVigente(token)) origenAplicado = nombre;
    });
  };
  const lenta = solicitud('gps', 30);
  const rapida = solicitud('pendiente', 0);
  await Promise.all([lenta, rapida]);
  assert.equal(origenAplicado, 'pendiente', 'la respuesta antigua del GPS revirtió la elección');
});

test('gestor: invalidar descarta lo que estaba en vuelo (p. ej. al cerrar sesión)', async () => {
  const gestor = crearGestorUltimaSolicitud();
  const token = gestor.iniciar();
  gestor.invalidar();
  assert.equal(gestor.esVigente(token), false);
  assert.equal(gestor.esVigente(gestor.iniciar()), true);
});

test('gestor: varias solicitudes seguidas solo dejan vigente a la última', () => {
  const gestor = crearGestorUltimaSolicitud();
  const tokens = [gestor.iniciar(), gestor.iniciar(), gestor.iniciar()];
  assert.deepEqual(tokens.map((t) => gestor.esVigente(t)), [false, false, true]);
});

// ── Vendedor de cada pieza ─────────────────

const SUCURSALES = [
  { id: 1, nombre: 'AutoTech Central Monterrey', direccion: 'Av. Constitución 100', lat: 25.6714, lng: -100.309 },
  { id: 2, nombre: 'Express del Norte', direccion: null, lat: 25.7485, lng: -100.3015 },
  { id: 3, nombre: 'Sin coordenadas', direccion: 'Calle 3', lat: null, lng: null },
];

test('resolverVendedor: identifica la sucursal por refaccionaria_id, no por defecto a la 1', () => {
  const v2 = resolverVendedor(2, SUCURSALES);
  assert.equal(v2.estado, 'identificado');
  assert.equal(v2.nombre, 'Express del Norte');
  assert.equal(v2.direccion, null, 'sin dirección registrada no se inventa una');
  assert.equal(v2.tieneCoordenadas, true);
  assert.equal(resolverVendedor('2', SUCURSALES).nombre, 'Express del Norte', 'el id llega como texto desde algunos orígenes');
});

test('resolverVendedor: sin refaccionaria_id NO se asigna a la sucursal 1', () => {
  for (const id of [null, undefined, '']) {
    const v = resolverVendedor(id, SUCURSALES);
    assert.equal(v.estado, 'sin_id');
    assert.equal(v.nombre, null);
    assert.match(v.motivo, /no tiene refaccionaria asignada/);
  }
});

test('resolverVendedor: id que no está en las sucursales cargadas informa en vez de inventar', () => {
  const v = resolverVendedor(99, SUCURSALES);
  assert.equal(v.estado, 'sin_datos');
  assert.equal(v.nombre, null);
  assert.match(v.motivo, /#99/);
  assert.equal(resolverVendedor(1, []).estado, 'sin_datos');
  assert.equal(resolverVendedor(1, null).estado, 'sin_datos');
});

test('resolverVendedor: sucursal sin coordenadas se identifica pero explica por qué no hay mapa', () => {
  const v = resolverVendedor(3, SUCURSALES);
  assert.equal(v.estado, 'identificado');
  assert.equal(v.tieneCoordenadas, false);
  assert.match(v.motivo, /coordenadas/);
});

test('resolverVendedor: acepta filas crudas de refaccionarias', () => {
  const v = resolverVendedor(5, [{ id: 5, nombre_comercial: 'Cruda', direccion_base: 'Calle 5', latitud: 25, longitud: -100 }]);
  assert.equal(v.nombre, 'Cruda');
  assert.equal(v.direccion, 'Calle 5');
});

test('carrito: una pieza sin refaccionaria queda bloqueada con motivo y no cotiza envío', () => {
  const items = [{ id: 1, nombre: 'Pieza huérfana', precio: 100, cantidad: 1, refaccionariaId: null, destino: { tipo: 'direccion_guardada', direccionId: 1, lat: 25.7, lng: -100.3 } }];
  const subOrdenes = agruparEnSubOrdenes(items, { sucursales: SUCURSALES, coordenadasGps: null });
  assert.equal(subOrdenes[0].costoEnvio, null);
  assert.match(subOrdenes[0].motivoBloqueo, /no tiene refaccionaria asignada/);
  const resumen = calcularResumenPedido(subOrdenes, []);
  assert.equal(resumen.listoParaPagar, false);
  assert.ok(resumen.motivos.some((m) => /no tiene refaccionaria asignada/.test(m)));
});

test('carrito: el motivo de bloqueo distingue refaccionaria desconocida y sin coordenadas', () => {
  const destino = { tipo: 'direccion_guardada', direccionId: 1, lat: 25.7, lng: -100.3 };
  const mover = (refaccionariaId) => agruparEnSubOrdenes(
    [{ id: 1, nombre: 'P', precio: 10, cantidad: 1, refaccionariaId, destino }],
    { sucursales: SUCURSALES, coordenadasGps: null },
  )[0];
  assert.match(mover(99).motivoBloqueo, /#99/);
  assert.match(mover(3).motivoBloqueo, /Sin coordenadas.*no tiene coordenadas/);
  assert.equal(mover(1).motivoBloqueo, null, 'una sucursal válida no bloquea');
});

// ── Marcas de refacción (marca_pieza) ──────

const FILAS = [
  { id: 1, numero_parte: 'BAL-001', marca_pieza: 'Brembo', marca_vehiculo: 'Nissan', activo: true },
  { id: 2, numero_parte: 'BAL-001', marca_pieza: ' brembo ', marca_vehiculo: 'Nissan', activo: true },
  { id: 3, numero_parte: 'BUJ-9', marca_pieza: 'NGK', marca_vehiculo: 'Toyota', activo: true },
  { id: 4, numero_parte: 'FIL-2', marca_pieza: 'Brembo', marca_vehiculo: 'Ford', activo: true },
  { id: 5, numero_parte: 'X-1', marca_pieza: '', marca_vehiculo: 'Nissan', activo: true },
  { id: 6, numero_parte: 'X-2', marca_pieza: null, marca_vehiculo: 'Nissan', activo: true },
  { id: 7, numero_parte: 'Z-1', marca_pieza: 'Inactiva', marca_vehiculo: 'Nissan', activo: false },
  { id: 8, numero_parte: 'V-1', marca_vehiculo: 'Brembo' }, // marca_vehiculo NO es marca de pieza
];

test('extraerMarcasPieza: usa marca_pieza, agrupa sin distinguir mayúsculas ni espacios', () => {
  const marcas = extraerMarcasPieza(FILAS);
  assert.deepEqual(marcas.map((m) => m.nombre), ['Brembo', 'NGK']);
  const brembo = marcas.find((m) => m.clave === 'brembo');
  assert.equal(brembo.ofertas, 3);
  assert.equal(brembo.piezas, 2, 'BAL-001 en dos sucursales cuenta como una sola pieza');
});

test('extraerMarcasPieza: ignora vacías, nulas, inactivas y NO confunde marca_vehiculo', () => {
  const nombres = extraerMarcasPieza(FILAS).map((m) => m.nombre);
  assert.ok(!nombres.includes('Inactiva'));
  assert.ok(!nombres.includes(''));
  assert.deepEqual(extraerMarcasPieza([{ id: 8, marca_vehiculo: 'Nissan' }]), []);
  assert.deepEqual(extraerMarcasPieza(null), []);
});

test('filtrarPorMarcaPieza: filtra por marca_pieza y conserva todas con clave vacía', () => {
  assert.deepEqual(filtrarPorMarcaPieza(FILAS, 'brembo').map((f) => f.id), [1, 2, 4]);
  assert.deepEqual(filtrarPorMarcaPieza(FILAS, 'ngk').map((f) => f.id), [3]);
  assert.equal(filtrarPorMarcaPieza(FILAS, '').length, FILAS.length);
  assert.equal(filtrarPorMarcaPieza(FILAS, null).length, FILAS.length);
  assert.deepEqual(filtrarPorMarcaPieza(FILAS, 'nissan'), [], 'Nissan es marca de vehículo, no de pieza');
  assert.equal(marcaPiezaDe({ marca_pieza: '  Bosch ' }), 'Bosch');
});

// ── Mapa base (MapTiler) ───────────────────

test('mapa de respaldo: OpenStreetMap con atribución solo si la configuración lo habilita', () => {
  const r = construirConfigTeselasRespaldo({ respaldoDesarrollo: true });
  assert.equal(r.disponible, true);
  assert.equal(r.url, 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
  assert.match(r.atribucion, /openstreetmap\.org\/copyright/);
  assert.equal(r.opciones.className, 'teselas-respaldo');
  assert.equal(r.opciones.maxZoom, 19);
  for (const config of [{ respaldoDesarrollo: false }, { respaldoDesarrollo: 'true' }, {}, null, undefined])
    assert.deepEqual(construirConfigTeselasRespaldo(config), { disponible: false, motivo: 'sin_respaldo' }, JSON.stringify(config));
});

test('elegirConfigTeselas: MapTiler válido gana; sin clave usa el respaldo solo si está habilitado', () => {
  const valida = { proveedor: 'maptiler', claveApi: 'CLAVE_DE_PRUEBA', estilo: 'dataviz-dark', tamanoTesela: 512 };
  for (const respaldoDesarrollo of [true, false]) assert.match(elegirConfigTeselas({ ...valida, respaldoDesarrollo }).url, /api\.maptiler\.com/);
  const r = elegirConfigTeselas({ ...valida, claveApi: '', respaldoDesarrollo: true });
  assert.equal(r.respaldo, true); assert.equal(r.motivoPrincipal, 'sin_clave');
  assert.deepEqual(elegirConfigTeselas({ ...valida, claveApi: '' }), { disponible: false, motivo: 'sin_clave' });
  assert.equal(elegirConfigTeselas({ ...valida, estilo: '../x', respaldoDesarrollo: true }).motivoPrincipal, 'estilo_invalido');
});

test('configuración pública: producción sin respaldo OpenStreetMap; el paquete de staging lo habilita', async () => {
  const { CONFIG_MAPAS } = await import('../config-publica.js');
  assert.equal(CONFIG_MAPAS.respaldoDesarrollo, false);
  const fuente = (await import('node:fs')).readFileSync(new URL('../scripts/empaquetar.mjs', import.meta.url), 'utf8');
  assert.match(fuente, /if \(nombre === 'config-publica\.js' && entorno === 'staging'\) \{[\s\S]*?respaldoDesarrollo: true/);
});

const CONFIG = { proveedor: 'maptiler', claveApi: 'CLAVE_DE_PRUEBA', estilo: 'dataviz-dark', tamanoTesela: 512, zoomMinimo: 1, zoomMaximo: 20 };

test('construirConfigTeselas: 512 px usa endpoint sin /256/, tileSize 512, zoomOffset -1 y minZoom 1', () => {
  const t = construirConfigTeselas(CONFIG);
  assert.equal(t.disponible, true);
  assert.equal(t.url, 'https://api.maptiler.com/maps/dataviz-dark/{z}/{x}/{y}.png?key=CLAVE_DE_PRUEBA');
  assert.equal(t.opciones.tileSize, 512);
  assert.equal(t.opciones.zoomOffset, -1);
  assert.equal(t.opciones.minZoom, 1);
  assert.match(t.atribucion, /MapTiler/);
  assert.match(t.atribucion, /OpenStreetMap/);
});

test('construirConfigTeselas: 256 px usa /256/ con tileSize 256 y zoomOffset 0 (no mezcla opciones)', () => {
  const t = construirConfigTeselas({ ...CONFIG, tamanoTesela: 256 });
  assert.match(t.url, /\/dataviz-dark\/256\/\{z\}/);
  assert.equal(t.opciones.tileSize, 256);
  assert.equal(t.opciones.zoomOffset, 0);
});

test('construirConfigTeselas: sin clave no construye ninguna URL', () => {
  for (const claveApi of ['', '   ', null, undefined]) {
    const t = construirConfigTeselas({ ...CONFIG, claveApi });
    assert.deepEqual(t, { disponible: false, motivo: 'sin_clave' });
  }
  assert.equal(construirConfigTeselas(null).disponible, false);
});

test('construirConfigTeselas: estilo o tamaño inválidos se rechazan y la clave se codifica en la URL', () => {
  assert.equal(construirConfigTeselas({ ...CONFIG, estilo: '../secreto' }).motivo, 'estilo_invalido');
  assert.equal(construirConfigTeselas({ ...CONFIG, estilo: '' }).motivo, 'estilo_invalido');
  assert.equal(construirConfigTeselas({ ...CONFIG, tamanoTesela: 300 }).motivo, 'tamano_invalido');
  const t = construirConfigTeselas({ ...CONFIG, claveApi: 'a b&c=d' });
  assert.match(t.url, /key=a%20b%26c%3Dd$/);
});

test('clasificarRespuestaTeselas: distingue clave/origen rechazados, límite, servicio y red', () => {
  assert.equal(clasificarRespuestaTeselas(200).tipo, 'ok');
  assert.equal(clasificarRespuestaTeselas(403).tipo, 'clave_o_origen_rechazados');
  assert.equal(clasificarRespuestaTeselas(401).tipo, 'clave_o_origen_rechazados');
  assert.equal(clasificarRespuestaTeselas(429).tipo, 'limite');
  assert.equal(clasificarRespuestaTeselas(503).tipo, 'servicio');
  assert.equal(clasificarRespuestaTeselas(null).tipo, 'red');
  assert.equal(clasificarRespuestaTeselas(undefined).tipo, 'red');
  for (const e of [403, 429, 500, null]) assert.ok(clasificarRespuestaTeselas(e).mensaje.length > 10);
});

test('clasificarRespuestaTeselas: los mensajes no repiten la frase del directorio (la añade quien los muestra)', () => {
  for (const e of [200, 401, 403, 429, 500, 503, null, undefined]) {
    assert.doesNotMatch(clasificarRespuestaTeselas(e).mensaje, /directorio/i, `estado ${e}`);
  }
});


// ── Sondeo compartido (un solo diagnóstico para muchos tileerror) ──

const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

test('compartirEnCurso: 100 llamadas simultáneas ejecutan la operación UNA vez y comparten el resultado', async () => {
  let llamadas = 0;
  const sondear = compartirEnCurso(async (config) => { llamadas += 1; await esperar(15); return { estado: 403, config }; });
  const resultados = await Promise.all(Array.from({ length: 100 }, () => sondear('cfg')));
  assert.equal(llamadas, 1, 'se lanzó un sondeo por tesela');
  assert.ok(resultados.every((r) => r === resultados[0]), 'todas reciben la misma respuesta');
  assert.deepEqual(resultados[0], { estado: 403, config: 'cfg' });
});

test('compartirEnCurso: al terminar, la siguiente llamada vuelve a ejecutar', async () => {
  let llamadas = 0;
  const sondear = compartirEnCurso(async () => { llamadas += 1; await esperar(5); return llamadas; });
  assert.equal(await sondear(), 1);
  assert.equal(await sondear(), 2);
  assert.equal(llamadas, 2);
});

test('compartirEnCurso: un fallo se comparte y NO deja bloqueadas las llamadas futuras', async () => {
  let llamadas = 0;
  const sondear = compartirEnCurso(async () => { llamadas += 1; await esperar(5); if (llamadas === 1) throw new Error('red'); return 'ok'; });
  const simultaneas = await Promise.allSettled([sondear(), sondear(), sondear()]);
  assert.equal(llamadas, 1);
  assert.ok(simultaneas.every((r) => r.status === 'rejected' && r.reason.message === 'red'));
  assert.equal(await sondear(), 'ok', 'tras el fallo se puede volver a sondear');
});

test('compartirEnCurso: una excepción síncrona de la función también se convierte en rechazo', async () => {
  const sondear = compartirEnCurso(() => { throw new Error('sincrona'); });
  await assert.rejects(sondear(), /sincrona/);
  await assert.rejects(sondear(), /sincrona/);
});

// ── Revalidación de direcciones guardadas ──

const DIR_VIGENTES = [
  { id: 7, alias: 'Casa', etiqueta: 'Casa', lat: 25.68, lng: -100.25 },
  { id: 8, alias: 'Oficina', etiqueta: 'Oficina', lat: null, lng: null },
];
const destinoDir = (id, lat = 25.5, lng = -100.1) => ({ tipo: 'direccion_guardada', direccionId: id, lat, lng, etiqueta: 'Casa' });
const itemCon = (id, destino, extra = {}) => ({ id, nombre: `P${id}`, precio: 100, cantidad: 1, refaccionariaId: 1, destino, ...extra });

test('revalidarDestinos: una dirección eliminada pierde sus coordenadas antiguas y queda inválida con motivo', () => {
  const r = revalidarDestinos({ items: [itemCon(1, destinoDir(99, 25.5, -100.1))], direcciones: DIR_VIGENTES });
  const destino = r.items[0].destino;
  assert.equal(destino.invalido, true);
  assert.equal('lat' in destino, false, 'conserva la latitud de una dirección que ya no existe');
  assert.equal('lng' in destino, false, 'conserva la longitud de una dirección que ya no existe');
  assert.match(destino.motivo, /ya no está disponible/);
  assert.equal(r.nuevosInvalidos.length, 1);
  assert.equal(r.modificado, true);
});

test('revalidarDestinos: una dirección que pertenece a otra sesión (lista distinta) también se descarta', () => {
  const deOtraCuenta = itemCon(1, destinoDir(7));
  assert.equal(revalidarDestinos({ items: [deOtraCuenta], direcciones: [] }).items[0].destino.invalido, true);
  assert.equal(revalidarDestinos({ items: [deOtraCuenta], direcciones: [{ id: 700, lat: 1, lng: 1 }] }).items[0].destino.invalido, true);
});

test('revalidarDestinos: una dirección vigente refresca sus coordenadas desde la sesión actual', () => {
  const r = revalidarDestinos({ items: [itemCon(1, destinoDir(7, 1, 1))], direcciones: DIR_VIGENTES });
  assert.deepEqual(
    { lat: r.items[0].destino.lat, lng: r.items[0].destino.lng, invalido: r.items[0].destino.invalido },
    { lat: 25.68, lng: -100.25, invalido: undefined },
  );
  assert.equal(r.invalidos.length, 0);
});

test('revalidarDestinos: una dirección sin coordenadas válidas es inválida (null no se convierte en 0,0)', () => {
  const r = revalidarDestinos({ items: [itemCon(1, destinoDir(8, 0, 0))], direcciones: DIR_VIGENTES });
  assert.equal(r.items[0].destino.invalido, true);
  assert.equal('lat' in r.items[0].destino, false);
  assert.match(r.items[0].destino.motivo, /coordenadas válidas/);
});

test('revalidarDestinos: una dirección que reaparece vuelve a ser válida y no se avisa dos veces', () => {
  const invalida = revalidarDestinos({ items: [itemCon(1, destinoDir(7))], direcciones: [] });
  const otraVez = revalidarDestinos({ items: invalida.items, direcciones: [] });
  assert.equal(otraVez.nuevosInvalidos.length, 0, 'ya estaba marcada: no se vuelve a avisar');
  assert.equal(otraVez.invalidos.length, 1);
  const recuperada = revalidarDestinos({ items: invalida.items, direcciones: DIR_VIGENTES });
  assert.equal(recuperada.items[0].destino.invalido, undefined);
  assert.equal(recuperada.items[0].destino.lat, 25.68);
});

test('revalidarDestinos: no toca gps, recoger ni taller, no muta la entrada y descarta destinoPrevio obsoleto', () => {
  const items = [
    itemCon(1, { tipo: 'gps' }),
    itemCon(2, { tipo: 'recoger_tienda' }),
    itemCon(3, { tipo: 'taller', establecimientoId: 4, lat: 25.7, lng: -100.2, etiqueta: 'Taller' }),
    itemCon(4, { tipo: 'recoger_tienda' }, { destinoPrevio: destinoDir(99) }),
  ];
  const copia = JSON.parse(JSON.stringify(items));
  const r = revalidarDestinos({ items, direcciones: DIR_VIGENTES });
  assert.deepEqual(items, copia, 'mutó la entrada');
  assert.deepEqual(r.items.slice(0, 3).map((i) => i.destino), copia.slice(0, 3).map((i) => i.destino));
  assert.equal('destinoPrevio' in r.items[3], false, 'el destino previo apuntaba a una dirección eliminada');
  assert.equal(r.invalidos.length, 0);
});

test('revalidarDestinos: valida también los servicios (p. ej. grúa a casa)', () => {
  const servicio = { uid: 's1', tipo: 'grua', nombreProveedor: 'Grúas', total: 464, destino: destinoDir(99) };
  const r = revalidarDestinos({ servicios: [servicio], direcciones: DIR_VIGENTES });
  assert.equal(r.servicios[0].destino.invalido, true);
  assert.equal('lat' in r.servicios[0].destino, false);
});

test('bloqueo: un producto con dirección eliminada no cotiza envío y exige elegir otro destino', () => {
  const sucursales = [{ id: 1, nombre: 'AutoTech Central', lat: 25.6714, lng: -100.309 }];
  const { items } = revalidarDestinos({ items: [itemCon(1, destinoDir(99))], direcciones: DIR_VIGENTES });
  const subOrdenes = agruparEnSubOrdenes(items, { sucursales, coordenadasGps: null });
  assert.equal(subOrdenes[0].costoEnvio, null, 'se cotizó el envío con coordenadas de una dirección que ya no existe');
  assert.equal(subOrdenes[0].destinoCoord, null);
  assert.equal(subOrdenes[0].requiereGps, false);
  assert.match(subOrdenes[0].motivoBloqueo, /Elige otro destino/);
  const resumen = calcularResumenPedido(subOrdenes, []);
  assert.equal(resumen.listoParaPagar, false);
  assert.ok(resumen.motivos.some((m) => /ya no está disponible/.test(m)));
});

test('bloqueo: un servicio con dirección eliminada impide pagar aunque no haya productos', () => {
  const { servicios } = revalidarDestinos({ servicios: [{ uid: 's1', tipo: 'grua', nombreProveedor: 'G', total: 100, destino: destinoDir(99) }], direcciones: [] });
  const resumen = calcularResumenPedido([], servicios);
  assert.equal(resumen.listoParaPagar, false);
  assert.ok(resumen.motivos.some((m) => /ya no está disponible/.test(m)));
});

test('bloqueo: con la dirección vigente el mismo carrito sí cotiza y se puede pagar', () => {
  const sucursales = [{ id: 1, nombre: 'AutoTech Central', lat: 25.6714, lng: -100.309 }];
  const { items } = revalidarDestinos({ items: [itemCon(1, destinoDir(7, 0, 0))], direcciones: DIR_VIGENTES });
  const subOrdenes = agruparEnSubOrdenes(items, { sucursales, coordenadasGps: null });
  assert.ok(Number.isFinite(subOrdenes[0].costoEnvio));
  assert.equal(calcularResumenPedido(subOrdenes, []).listoParaPagar, true);
});

// ── Adaptador de navegador: direcciones explícitas ──

const RAIZ_ADAPTADOR = fileURLToPath(new URL('../', import.meta.url));
const ETIQUETA_COORDENADAS_SIMULADAS = '[coordenadas simuladas]';

function reemplazarGlobalAdaptador(nombre, valor) {
  const anterior = Object.getOwnPropertyDescriptor(globalThis, nombre);
  Object.defineProperty(globalThis, nombre, { configurable: true, writable: true, value: valor });
  return () => {
    if (anterior) Object.defineProperty(globalThis, nombre, anterior);
    else delete globalThis[nombre];
  };
}

async function conAdaptadorAislado(direcciones, verificar, almacenamientoInicial = {}) {
  const temporal = await mkdtemp(join(tmpdir(), 'autotech-adaptador-ubicacion-'));
  const [fuenteAdaptador, fuenteNucleo] = await Promise.all([
    readFile(join(RAIZ_ADAPTADOR, 'logistics-ecosystem.js'), 'utf8'),
    readFile(join(RAIZ_ADAPTADOR, 'logistics-core.js'), 'utf8'),
  ]);
  const adaptadorMjs = fuenteAdaptador.replace(
    /\.\/(app|auth|logistics-core|alta-comercial-core|config-publica|ui-motion)\.js/g,
    './$1.mjs',
  );

  await Promise.all([
    writeFile(join(temporal, 'logistics-ecosystem.mjs'), adaptadorMjs),
    writeFile(join(temporal, 'dialogos.js'), await readFile(join(RAIZ_ADAPTADOR, 'dialogos.js'), 'utf8')),
    writeFile(join(temporal, 'ui-sistema-diseno.js'), await readFile(join(RAIZ_ADAPTADOR, 'ui-sistema-diseno.js'), 'utf8')),
    writeFile(join(temporal, 'logistics-core.mjs'), fuenteNucleo),
    writeFile(join(temporal, 'alta-comercial-core.mjs'), await readFile(join(RAIZ_ADAPTADOR, 'alta-comercial-core.js'), 'utf8')),
    writeFile(join(temporal, 'app.mjs'), [
      "export const supabaseClient = { from() { throw new Error('Supabase no debe consultarse en esta prueba de origen'); } };",
      'export function showToast() {}',
    ].join('\n')),
    writeFile(join(temporal, 'auth.mjs'), [
      "export let currentUser = { id: 'sesion-a' };",
      'export function __establecerUsuario(usuario) { currentUser = usuario; }',
    ].join('\n')),
    writeFile(join(temporal, 'config-publica.mjs'), 'export const CONFIG_MAPAS = {};\n'),
    writeFile(join(temporal, 'ui-motion.mjs'), [
      'export function abrirDialogo() {}',
      'export function cerrarDialogo() {}',
      'export function registrarCierreConEscape() {}',
    ].join('\n')),
  ]);

  let lecturasDirecciones = 0;
  let intentosGps = 0;
  let alLeerDirecciones = null;
  const almacenamiento = new Map(
    Object.entries(almacenamientoInicial).map(([clave, valor]) => [
      clave,
      typeof valor === 'string' ? valor : JSON.stringify(valor),
    ]),
  );
  const windowSimulado = {
    isSecureContext: true,
    addEventListener() {},
    dispatchEvent() {},
    ProfileModule: {
      async obtenerDireccionesUsuario() {
        lecturasDirecciones += 1;
        if (alLeerDirecciones) await alLeerDirecciones();
        return direcciones.map((direccion) => ({ ...direccion }));
      },
    },
  };
  const restaurar = [
    reemplazarGlobalAdaptador('window', windowSimulado),
    reemplazarGlobalAdaptador('document', undefined),
    reemplazarGlobalAdaptador('CustomEvent', class CustomEventSimulado {
      constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
    }),
    reemplazarGlobalAdaptador('localStorage', {
      getItem(clave) { return almacenamiento.has(clave) ? almacenamiento.get(clave) : null; },
      setItem(clave, valor) { almacenamiento.set(clave, String(valor)); },
      removeItem(clave) { almacenamiento.delete(clave); },
    }),
    reemplazarGlobalAdaptador('navigator', {
      permissions: { async query() { return { state: 'granted' }; } },
      geolocation: {
        getCurrentPosition(_exito, error) {
          intentosGps += 1;
          error({ code: 2, message: 'posición simulada no disponible' });
        },
      },
    }),
  ];

  try {
    const sufijo = `?caso=${Date.now()}-${Math.random()}`;
    const modulo = await import(`${pathToFileURL(join(temporal, 'logistics-ecosystem.mjs')).href}${sufijo}`);
    const auth = await import(pathToFileURL(join(temporal, 'auth.mjs')).href);
    await verificar({
      modulo,
      auth,
      almacenamiento,
      lecturasDirecciones: () => lecturasDirecciones,
      intentosGps: () => intentosGps,
      alLeerDirecciones: (callback) => { alLeerDirecciones = callback; },
    });
  } finally {
    for (const restaurarGlobal of restaurar.reverse()) restaurarGlobal();
    await rm(temporal, { recursive: true, force: true });
  }
}

// **Validates: Requirements 2.3, 3.2, 3.6**
test('persistencia de origen: matriz conserva pendiente, gps, dir y manual confirmado', async () => {
  const manual = { lat: 25.68, lng: -100.31, confirmadoEn: 1_700_000_000_000 };
  const casos = [
    { nombre: 'pendiente', payload: { modo: 'pendiente' }, modo: 'pendiente' },
    { nombre: 'gps', payload: { modo: 'gps' }, modo: 'gps' },
    { nombre: 'dirección', payload: { modo: 'dir', direccionId: 7 }, modo: 'dir:7' },
    { nombre: 'manual confirmado', payload: { modo: 'manual', manual }, modo: 'manual' },
  ];

  for (const caso of casos) {
    const otrasClaves = {
      autotech_estrategia_v1: { estrategia: 'recoger' },
      clave_ajena: 'contenido-ajeno',
    };
    await conAdaptadorAislado([], async ({ modulo, almacenamiento, intentosGps }) => {
      assert.equal(modulo.obtenerModoOrigen(), caso.modo, caso.nombre);
      assert.equal(modulo.obtenerResultadoRestauracionOrigen().migrado, false, caso.nombre);
      assert.equal(modulo.obtenerResultadoRestauracionOrigen().motivo, null, caso.nombre);
      assert.deepEqual(JSON.parse(almacenamiento.get('autotech_origen_v1')), caso.payload, caso.nombre);
      assert.equal(almacenamiento.get('autotech_estrategia_v1'), JSON.stringify(otrasClaves.autotech_estrategia_v1));
      assert.equal(almacenamiento.get('clave_ajena'), otrasClaves.clave_ajena);

      if (caso.modo === 'manual') {
        const origen = await modulo.obtenerCoordenadasCliente({ modo: 'manual', silencioso: true });
        assert.deepEqual(origen, {
          estado: 'confirmada',
          fuente: 'manual',
          etiqueta: 'ubicación manual',
          lat: manual.lat,
          lng: manual.lng,
          precisionM: null,
          confirmadoEn: manual.confirmadoEn,
          motivo: null,
        });
        assert.equal(intentosGps(), 0, 'restaurar manual no debe pedir GPS');
      }
    }, { autotech_origen_v1: caso.payload, ...otrasClaves });
  }
});

// **Validates: Requirements 2.3, 3.6**
test('persistencia de origen: solo ref registra ref_retirada, ignora direccionId y selecciona pendiente', async () => {
  const otrasClaves = {
    autotech_estrategia_v1: { estrategia: 'rapida' },
    clave_ajena: 'no-tocar',
  };
  await conAdaptadorAislado([], async ({ modulo, almacenamiento }) => {
    assert.equal(modulo.obtenerModoOrigen(), 'pendiente');
    assert.deepEqual(
      modulo.obtenerResultadoRestauracionOrigen(),
      { modo: 'pendiente', migrado: true, motivo: 'ref_retirada' },
    );
    assert.deepEqual(JSON.parse(almacenamiento.get('autotech_origen_v1')), { modo: 'pendiente' });
    assert.equal(almacenamiento.get('autotech_origen_v1').includes('direccionId'), false);
    assert.equal(almacenamiento.get('autotech_estrategia_v1'), JSON.stringify(otrasClaves.autotech_estrategia_v1));
    assert.equal(almacenamiento.get('clave_ajena'), otrasClaves.clave_ajena);
    assert.throws(() => modulo.establecerModoOrigen('ref'), /modo de origen inválido/);
  }, {
    autotech_origen_v1: { modo: 'ref', direccionId: 99 },
    ...otrasClaves,
  });
});

// **Validates: Requirements 2.3, 3.6**
test('persistencia de origen: entradas desconocidas se saneen sin llamarse migración ref ni tocar otras claves', async () => {
  const casos = [
    { nombre: 'modo desconocido', entrada: { modo: 'referencia' } },
    { nombre: 'dirección inválida', entrada: { modo: 'dir', direccionId: 0 } },
    { nombre: 'manual no confirmado', entrada: { modo: 'manual', manual: { lat: 25.6 } } },
    { nombre: 'JSON dañado', entrada: '{json-da\u00f1ado' },
  ];

  for (const caso of casos) {
    await conAdaptadorAislado([], ({ modulo, almacenamiento }) => {
      assert.equal(modulo.obtenerModoOrigen(), 'pendiente', caso.nombre);
      assert.deepEqual(
        modulo.obtenerResultadoRestauracionOrigen(),
        { modo: 'pendiente', migrado: false, motivo: 'preferencia_invalida' },
        caso.nombre,
      );
      assert.deepEqual(JSON.parse(almacenamiento.get('autotech_origen_v1')), { modo: 'pendiente' }, caso.nombre);
      assert.equal(almacenamiento.get('clave_ajena'), 'intacta', caso.nombre);
    }, { autotech_origen_v1: caso.entrada, clave_ajena: 'intacta' });
  }
});

function afirmarOrigenPendienteDelAdaptador(origen, contexto) {
  assert.equal(origen.estado, 'pendiente', contexto);
  assert.equal(origen.fuente, null, contexto);
  assert.equal(origen.etiqueta, 'Ubicación pendiente', contexto);
  assert.equal(Object.hasOwn(origen, 'lat'), false, contexto);
  assert.equal(Object.hasOwn(origen, 'lng'), false, contexto);
}

// **Validates: Requirements 2.1, 2.3, 3.7**
test(`${ETIQUETA_COORDENADAS_SIMULADAS} adaptador: un fallo GPS no lee ni activa cero, una o varias direcciones no elegidas`, async () => {
  const listas = [
    [],
    [{ id: 5, user_id: 'sesion-a', alias: 'Casa', latitud: 25.61, longitud: -100.21 }],
    [
      { id: 5, user_id: 'sesion-a', alias: 'Casa', latitud: 25.61, longitud: -100.21 },
      { id: 12, user_id: 'sesion-a', alias: 'Trabajo', latitud: 25.72, longitud: -100.34 },
      { id: 99, user_id: 'sesion-a', alias: 'Más reciente', latitud: 25.8, longitud: -100.4 },
    ],
  ];

  for (const direcciones of listas) {
    await conAdaptadorAislado(direcciones, async ({ modulo, lecturasDirecciones, intentosGps }) => {
      const origen = await modulo.obtenerCoordenadasCliente({
        modo: 'gps',
        solicitarPermiso: true,
        silencioso: true,
        evidencia: ETIQUETA_COORDENADAS_SIMULADAS,
      });
      afirmarOrigenPendienteDelAdaptador(origen, `cantidad de direcciones: ${direcciones.length}`);
      assert.equal(intentosGps(), 1, 'la prueba no ejecutó el fallo GPS simulado');
      assert.equal(lecturasDirecciones(), 0, 'el fallo GPS consultó direcciones para buscar respaldo');
    });
  }
});

// **Validates: Requirements 2.1, 2.3, 3.2, 3.7**
test(`${ETIQUETA_COORDENADAS_SIMULADAS} adaptador: dir:{id} conserva solo la dirección exacta elegida`, async () => {
  const direcciones = [
    { id: 3, user_id: 'sesion-a', alias: 'Anterior', latitud: 25.5, longitud: -100.1 },
    { id: 7, user_id: 'sesion-a', alias: 'Casa elegida', latitud: 25.68, longitud: -100.25 },
    { id: 40, user_id: 'sesion-a', alias: 'Más reciente', latitud: 25.9, longitud: -100.5 },
  ];
  await conAdaptadorAislado(direcciones, async ({ modulo, lecturasDirecciones, intentosGps }) => {
    const origen = await modulo.obtenerCoordenadasCliente({ modo: 'dir:7', silencioso: true });
    assert.deepEqual(origen, {
      estado: 'confirmada',
      fuente: 'direccion',
      etiqueta: 'Casa elegida',
      direccionId: 7,
      lat: 25.68,
      lng: -100.25,
      precisionM: null,
      motivo: null,
    });
    assert.equal(lecturasDirecciones(), 1, 'la fila elegida debe validarse contra la sesión');
    assert.equal(intentosGps(), 0, 'elegir una dirección no debe solicitar GPS');
  });
});

// **Validates: Requirements 2.1, 2.3, 3.2, 3.7**
test(`${ETIQUETA_COORDENADAS_SIMULADAS} adaptador: una dirección ausente o sin coordenadas deja pendiente sin elegir otra`, async () => {
  const casos = [
    {
      nombre: 'id ausente entre varias direcciones',
      modo: 'dir:7',
      direcciones: [
        { id: 6, user_id: 'sesion-a', alias: 'Otra', latitud: 25.6, longitud: -100.2 },
        { id: 90, user_id: 'sesion-a', alias: 'Reciente', latitud: 25.9, longitud: -100.5 },
      ],
    },
    {
      nombre: 'id exacto sin coordenadas junto a otra válida',
      modo: 'dir:7',
      direcciones: [
        { id: 7, user_id: 'sesion-a', alias: 'Elegida incompleta', latitud: null, longitud: null },
        { id: 90, user_id: 'sesion-a', alias: 'Otra válida', latitud: 25.9, longitud: -100.5 },
      ],
    },
  ];

  for (const caso of casos) {
    await conAdaptadorAislado(caso.direcciones, async ({ modulo, lecturasDirecciones }) => {
      const origen = await modulo.obtenerCoordenadasCliente({ modo: caso.modo, silencioso: true });
      afirmarOrigenPendienteDelAdaptador(origen, caso.nombre);
      assert.equal(lecturasDirecciones(), 1, caso.nombre);
    });
  }
});

// **Validates: Requirements 2.1, 2.3, 3.2, 3.7**
test(`${ETIQUETA_COORDENADAS_SIMULADAS} adaptador: una respuesta de direcciones de otra sesión se descarta`, async () => {
  const direcciones = [{ id: 7, user_id: 'sesion-a', alias: 'Casa', latitud: 25.68, longitud: -100.25 }];
  await conAdaptadorAislado(direcciones, async ({ modulo, auth, alLeerDirecciones }) => {
    alLeerDirecciones(() => auth.__establecerUsuario({ id: 'sesion-b' }));
    const origen = await modulo.obtenerCoordenadasCliente({ modo: 'dir:7', silencioso: true });
    afirmarOrigenPendienteDelAdaptador(origen, 'la sesión cambió durante la lectura');
  });
});
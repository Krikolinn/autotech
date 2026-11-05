import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoriasPermitidas, validarSolicitud, validarOferta, accionesCliente, mensajeErrorServicio,
  SERVICIO_NO_ACTIVADO, ETIQUETAS_ESTADO_SOLICITUD, ETIQUETAS_ESTADO_OFERTA,
  htmlAvisoSeguridad, htmlOfertaCliente, htmlMisSolicitudes, htmlBandejaProveedor } from '../servicios-core.js';

const grua = { clave: 'grua', nombre: 'Grúa', activa: true, requiere_remolque: true, orden: 5 };
const solicitud = cambios => ({ categoria: grua, descripcion: ' Necesito traslado ', enViaRapida: false,
  hayPeligro: false, consentimientoUbicacion: true, origen: { estado: 'confirmada', lat: 25.67, lng: -100.31, fuente: 'manual' },
  referencia: 'Junto al estacionamiento', ...cambios });
const oferta = cambios => ({ precio: '1250.50', alcance: ' Traslado al taller ', tiempo: '', condiciones: '', ...cambios });
const malicioso = '<img src=x onerror="alert(1)"><script>robo()</script>\'&';
const ofertaRPC = cambios => ({ id: 71, estado: 'enviada', precio: 1250.5, alcance: 'Traslado', condiciones: 'Hasta 10 km',
  tiempo_estimado_min: 30, expira_en: '2030-01-01T12:00:00Z', establecimiento: { nombre: 'Grúas Ejemplo', verificado: true }, ...cambios });

test('catálogo: solo activas, ordenadas, sin mutar; vía rápida solo remolque', () => {
  const categorias = [{ clave: 'otro', nombre: 'Otro', activa: true, orden: null }, grua,
    { clave: 'bateria', nombre: 'Batería', activa: true, orden: 2, requiere_remolque: false },
    { ...grua, clave: 'inactiva', activa: false, orden: 0 }, { ...grua, clave: 'texto', requiere_remolque: 'true' }];
  const copia = structuredClone(categorias);
  assert.deepEqual(categoriasPermitidas(categorias).map(c => c.clave), ['bateria', 'grua', 'texto', 'otro']);
  assert.deepEqual(categoriasPermitidas(categorias, { enViaRapida: true }), [grua]);
  assert.deepEqual(categorias, copia);
});

test('solicitud: JSON exacto de RPC, sin consentimiento, fuente ni otros campos del formulario', () => {
  const resultado = validarSolicitud(solicitud({ campoExtra: 'no enviar' }));
  assert.equal(resultado.ok, true);
  assert.deepEqual(resultado.errores, []);
  assert.deepEqual(resultado.solicitud, { categoria: 'grua', descripcion: 'Necesito traslado', latitud: 25.67, longitud: -100.31,
    referencia_ubicacion: 'Junto al estacionamiento', en_via_rapida: false, hay_peligro: false });
  assert.equal(Object.hasOwn(resultado.solicitud, 'emergencia_atendida'), false);
  const peligro = validarSolicitud(solicitud({ hayPeligro: true, emergenciaAtendida: true, enViaRapida: true, referencia: undefined }));
  assert.deepEqual(peligro.solicitud, { categoria: 'grua', descripcion: 'Necesito traslado', latitud: 25.67, longitud: -100.31,
    referencia_ubicacion: null, en_via_rapida: true, hay_peligro: true, emergencia_atendida: true });
});

test('solicitud: consentimiento explícito, peligro atendido y categoría con remolque en vía rápida', () => {
  for (const cambios of [{ consentimientoUbicacion: false }, { consentimientoUbicacion: 'true' },
    { hayPeligro: true }, { hayPeligro: true, emergenciaAtendida: 'true' }, { categoria: null },
    { categoria: { ...grua, activa: false } }, { enViaRapida: 'false' }, { hayPeligro: null },
    { enViaRapida: true, categoria: { ...grua, requiere_remolque: false } }]) {
    const resultado = validarSolicitud(solicitud(cambios));
    assert.equal(resultado.ok, false, JSON.stringify(cambios));
    assert.equal(resultado.solicitud, null);
    assert.ok(resultado.errores.length);
  }
});

test('solicitud: solo origen confirmado con números finitos en rango', () => {
  for (const origen of [null, { estado: 'pendiente', lat: 25, lng: -100 },
    { estado: 'confirmada', lat: '25', lng: -100 }, { estado: 'confirmada', lat: 91, lng: 0 },
    { estado: 'confirmada', lat: 0, lng: -181 }, { estado: 'confirmada', lat: NaN, lng: 0 },
    { estado: 'confirmada', lat: 0, lng: Infinity }]) {
    assert.equal(validarSolicitud(solicitud({ origen })).ok, false);
  }
  for (const [lat, lng] of [[-90, -180], [90, 180], [0, -100]]) {
    assert.equal(validarSolicitud(solicitud({ origen: { estado: 'confirmada', lat, lng } })).ok, true);
  }
});

test('solicitud: límites de texto 3–1000 y referencia hasta 300, contando caracteres Unicode', () => {
  for (const descripcion of [null, 123, 'ab', '   ', 'a'.repeat(1001)]) assert.equal(validarSolicitud(solicitud({ descripcion })).ok, false);
  for (const descripcion of ['abc', 'a'.repeat(1000), '🚗'.repeat(1000)]) assert.equal(validarSolicitud(solicitud({ descripcion })).ok, true);
  for (const referencia of [null, '', 'r'.repeat(300)]) assert.equal(validarSolicitud(solicitud({ referencia })).ok, true);
  for (const referencia of [123, 'r'.repeat(301)]) assert.equal(validarSolicitud(solicitud({ referencia })).ok, false);
});

test('oferta: JSON exacto, números normalizados y opcionales nulos', () => {
  assert.deepEqual(validarOferta(oferta()).oferta, { precio: 1250.5, alcance: 'Traslado al taller', tiempo_estimado_min: null, condiciones: '' });
  assert.deepEqual(validarOferta(oferta({ precio: 0.01, tiempo: '600', condiciones: undefined })).oferta,
    { precio: 0.01, alcance: 'Traslado al taller', tiempo_estimado_min: 600, condiciones: null });
  assert.equal(validarOferta(oferta({ precio: 100000, tiempo: 1 })).ok, true);
});

test('oferta: precio positivo, hasta 100000 y máximo dos decimales sin coerciones peligrosas', () => {
  for (const precio of ['', ' ', null, false, true, [], {}, 'NaN', Infinity, -1, 0, 100000.01, 1.001, '0.001', 0.1 + 0.2]) {
    const resultado = validarOferta(oferta({ precio }));
    assert.equal(resultado.ok, false, String(precio));
    assert.equal(resultado.oferta, null);
  }
  for (const precio of ['0.01', '12.10', 0.29, 1.1, '100000.00']) assert.equal(validarOferta(oferta({ precio })).ok, true, String(precio));
});

test('oferta: tiempo opcional entero 1–600, alcance 3–500 y condiciones hasta 500', () => {
  for (const tiempo of [0, -1, 601, 1.2, ' ', true, NaN, Infinity]) assert.equal(validarOferta(oferta({ tiempo })).ok, false, String(tiempo));
  for (const tiempo of [undefined, null, '', '1', 600]) assert.equal(validarOferta(oferta({ tiempo })).ok, true);
  for (const alcance of ['', 'ab', null, 'x'.repeat(501)]) assert.equal(validarOferta(oferta({ alcance })).ok, false);
  for (const alcance of ['abc', 'x'.repeat(500)]) assert.equal(validarOferta(oferta({ alcance })).ok, true);
  for (const condiciones of [null, '', 'x'.repeat(500)]) assert.equal(validarOferta(oferta({ condiciones })).ok, true);
  for (const condiciones of [false, 'x'.repeat(501)]) assert.equal(validarOferta(oferta({ condiciones })).ok, false);
});

test('errores: todos los HINT, prioridad de hint, códigos de permisos y funciones ausentes', () => {
  const hints = ['peligro_inmediato', 'solo_grua_o_traslado', 'solicitud_activa_existente', 'limite_solicitudes',
    'oferta_no_vigente', 'proveedor_no_disponible', 'solicitud_no_vigente', 'oferta_existente', 'transicion_invalida',
    'motivo_obligatorio', 'estado_invalido', 'codigo_no_disponible', 'datos_invalidos', 'coordenadas_invalidas', 'configuracion_invalida'];
  const generico = mensajeErrorServicio({});
  for (const hint of hints) {
    const esperado = mensajeErrorServicio({ hint });
    assert.notEqual(esperado, generico, hint);
    assert.equal(mensajeErrorServicio(`Error: ${hint}`), esperado);
    assert.equal(mensajeErrorServicio({ message: hint }), esperado);
    assert.doesNotMatch(esperado, /_/);
  }
  assert.equal(mensajeErrorServicio({ hint: 'proveedor_no_disponible', message: 'peligro_inmediato' }), mensajeErrorServicio({ hint: 'proveedor_no_disponible' }));
  assert.match(mensajeErrorServicio({ code: '42501' }), /^No tienes permiso/);
  for (const code of ['PGRST202', '42883', 'PGRST205', '42P01']) assert.equal(mensajeErrorServicio({ code }), SERVICIO_NO_ACTIVADO);
  assert.equal(SERVICIO_NO_ACTIVADO, 'Las solicitudes de auxilio aún no están activadas.');
  assert.equal(mensajeErrorServicio(null), generico);
});

test('acciones: cancelar y consultar código solo en los estados permitidos', () => {
  for (const estado of Object.keys(ETIQUETAS_ESTADO_SOLICITUD)) {
    const resultado = accionesCliente({ estado, ofertas: [ofertaRPC(), ofertaRPC({ id: 72, estado: 'retirada' })] });
    assert.equal(resultado.cancelar, ['abierta', 'con_ofertas', 'aceptada', 'en_camino'].includes(estado), estado);
    assert.equal(resultado.verCodigo, ['aceptada', 'en_camino', 'en_servicio'].includes(estado), estado);
    assert.equal(resultado.ofertas.length, ['abierta', 'con_ofertas'].includes(estado) ? 1 : 0, estado);
    if (resultado.ofertas.length) assert.deepEqual(resultado.ofertas, [{ id: 71, aceptar: true, rechazar: true }]);
    assert.equal(resultado.aviso, estado === 'en_servicio' ? 'El trabajo ya comenzó; para cancelar habla con el prestador' : '');
  }
  assert.equal(ETIQUETAS_ESTADO_OFERTA.enviada, 'Oferta enviada');
});

test('seguridad: aviso fijo con 911 como único teléfono', () => {
  const html = htmlAvisoSeguridad();
  assert.match(html, /Si hay choque, humo, fuego, personas lesionadas/);
  assert.match(html, /triángulos solo si es seguro/);
  assert.deepEqual([...html.matchAll(/href="tel:([^\"]+)"/g)].map(m => m[1]), ['911']);
});

test('oferta: precio, alcance, condiciones, tiempo y vigencia declarados sin promesas', () => {
  const html = htmlOfertaCliente(ofertaRPC(), { puedeResponder: true });
  for (const patron of [/1,250\.50 MXN/, /cobrado directamente por el prestador/, /Alcance: Traslado/, /Condiciones: Hasta 10 km/,
    /Tiempo estimado declarado por el prestador: 30 min/, /Vigencia:/, /data-accion="aceptar"/, /data-accion="rechazar"/]) assert.match(html, patron);
  assert.match(htmlOfertaCliente(ofertaRPC({ tiempo_estimado_min: null })), /El prestador no declaró tiempo estimado/);
  assert.doesNotMatch(htmlOfertaCliente(ofertaRPC({ estado: 'aceptada' }), { puedeResponder: true }), /data-accion/);
});

test('establecimientos: DEMO nunca Verificado, verificación solo con booleano true', () => {
  for (const verificado of [true, 'true', false, 1]) {
    const html = htmlOfertaCliente(ofertaRPC({ establecimiento: { es_demo: true, verificado } }));
    assert.match(html, /DEMO · ficticio/);
    assert.doesNotMatch(html, /Verificado/);
  }
  for (const verificado of ['true', false, null, 1]) assert.doesNotMatch(htmlOfertaCliente(ofertaRPC({ establecimiento: { verificado } })), /Verificado/);
  assert.match(htmlOfertaCliente(ofertaRPC()), /Verificado/);
});

test('HTML del cliente: escapa nombres, descripciones, condiciones, identificadores y códigos', () => {
  const html = htmlMisSolicitudes([{ id: malicioso, estado: 'con_ofertas', categoria: malicioso, descripcion: malicioso,
    ofertas: [ofertaRPC({ id: malicioso, alcance: malicioso, condiciones: malicioso, establecimiento: { nombre: malicioso } })] }]);
  assert.doesNotMatch(html, /<img|<script|onclick=/);
  assert.match(html, /&lt;img/);
  assert.match(html, /data-id="&lt;img/);
  const conCodigo = htmlMisSolicitudes([{ id: 1, estado: 'en_servicio' }], { codigos: { 1: malicioso } });
  assert.doesNotMatch(conCodigo, /<img|<script/);
  assert.match(conCodigo, /Dáselo al prestador solo cuando el trabajo esté terminado/);
  assert.match(conCodigo, /Generar otro código/);
  assert.match(conCodigo, /El trabajo ya comenzó/);
  assert.doesNotMatch(conCodigo, /data-accion="cancelar"/);
  assert.doesNotMatch(htmlMisSolicitudes([{ id: 1, estado: 'completada' }], { codigos: { 1: '123456' } }), /123456/);
});

test('bandeja abierta: NUNCA renderiza ubicación ni referencia, incluso si llegan del servidor', () => {
  const abiertas = [{ id: 9, categoria: 'grua', descripcion: 'Traslado', distancia_aprox_km: 2.5,
    latitud: 25.123456, longitud: -100.987654, referencia_ubicacion: 'REFERENCIA_SECRETA',
    en_via_rapida: true, hay_peligro: true, es_demo: true }];
  for (const puede_ofertar of [true, false]) {
    const html = htmlBandejaProveedor({ puede_ofertar, abiertas }, { establecimientoId: 1 });
    assert.match(html, /≈ 2\.5 km del centro de tu cobertura/);
    assert.match(html, /Vía rápida/); assert.match(html, /Peligro reportado/); assert.match(html, /DEMO · ficticio/);
    assert.doesNotMatch(html, /25\.123456|-100\.987654|REFERENCIA_SECRETA|latitud|longitud|referencia_ubicacion|openstreetmap/);
    assert.equal(html.includes('data-formulario="oferta"'), puede_ofertar);
  }
  const noDisponible = htmlBandejaProveedor({ puede_ofertar: false });
  assert.match(noDisponible, /Disponible para ofertar: no/);
  assert.match(noDisponible, /Debes declarar disponibilidad/);
});

test('bandeja: oferta vigente con Retirar y sin segundo formulario de oferta', () => {
  const html = htmlBandejaProveedor({ puede_ofertar: true, abiertas: [{ id: 9, oferta: ofertaRPC() }] }, { establecimientoId: 1 });
  assert.match(html, /data-accion="retirar" data-id="71"/);
  assert.doesNotMatch(html, /data-formulario="oferta"/);
});

test('bandeja asignada: ubicación OSM, referencia y botones solo según transiciones', () => {
  const html = htmlBandejaProveedor({ asignadas: [{ id: 9, estado: 'aceptada', latitud: 25.12, longitud: -100.98,
    referencia_ubicacion: malicioso, transiciones: ['en_camino', 'cancelada_proveedor'] }] });
  assert.match(html, /https:\/\/www.openstreetmap.org\/\?mlat=25\.12&amp;mlon=-100\.98#map=17\/25\.12\/-100\.98/);
  assert.match(html, /data-accion="en_camino"/);
  assert.doesNotMatch(html, /data-accion="en_servicio"|<img|<script/);
  assert.match(html, /Motivo de cancelación \(obligatorio\)/);
  assert.match(html, /name="motivo"[^>]*required/);
});

test('bandeja: cierre con código, reporte de pago directo opcional y aviso de AutoTech', () => {
  const html = htmlBandejaProveedor({ asignadas: [{ id: 9, estado: 'en_servicio', descripcion: malicioso,
    oferta: ofertaRPC({ establecimiento: { nombre: malicioso } }), transiciones: ['cancelada_proveedor'] }] });
  assert.match(html, /Código del cliente/);
  assert.match(html, /name="cobro_reportado" type="checkbox"/);
  assert.match(html, /Recibí el pago directamente del cliente/);
  assert.match(html, /AutoTech no procesa pagos/);
  assert.doesNotMatch(html, /<img|<script|onclick=/);
  assert.doesNotMatch(htmlBandejaProveedor({ asignadas: [{ estado: 'completada' }] }), /data-formulario="completar"/);
});

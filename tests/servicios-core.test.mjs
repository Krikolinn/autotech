import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoriasPermitidas, validarSolicitud, validarOferta, accionesCliente, mensajeErrorServicio,
  SERVICIO_NO_ACTIVADO, ETIQUETAS_ESTADO_SOLICITUD, ETIQUETAS_ESTADO_OFERTA,
  htmlAvisoSeguridad, htmlOfertaCliente, htmlMisSolicitudes, htmlBandejaProveedor } from '../servicios-core.js';

const grua = { clave: 'grua', nombre: 'Grúa', activa: true, requiere_remolque: true, orden: 5 };
const solicitud = cambios => ({ categoria: grua, descripcion: ' Necesito traslado ', enViaRapida: false,
  hayPeligro: false, consentimientoUbicacion: true, origen: { estado: 'confirmada', lat: 25.67, lng: -100.31, fuente: 'manual' },
  referencia: 'Junto al estacionamiento', ...cambios });
const oferta = cambios => ({ precio: '1250.50', trasladaIva: 'si', alcance: ' Traslado al taller ', tiempo: '', condiciones: '', ...cambios });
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
  assert.deepEqual(validarOferta(oferta()).oferta, { precio: 1250.5, traslada_iva: true, alcance: 'Traslado al taller', tiempo_estimado_min: null, condiciones: '' });
  assert.deepEqual(validarOferta(oferta({ precio: 0.01, tiempo: '600', condiciones: undefined })).oferta,
    { precio: 0.01, traslada_iva: true, alcance: 'Traslado al taller', tiempo_estimado_min: 600, condiciones: null });
  assert.equal(validarOferta(oferta({ precio: 100000, tiempo: 1 })).ok, true);
});

test('oferta: declaración de IVA obligatoria y booleana en el JSON, sin cambiar el total', () => {
  for (const trasladaIva of [undefined, null, '', ' ', 'true', 'false', 0, 1, [], {}]) {
    const resultado = validarOferta(oferta({ trasladaIva }));
    assert.equal(resultado.ok, false);
    assert.equal(resultado.oferta, null);
    assert.ok(resultado.errores.includes('Indica si trasladas IVA en este servicio'));
  }
  for (const [trasladaIva, esperado] of [['si', true], ['no', false], [true, true], [false, false]]) {
    const resultado = validarOferta(oferta({ precio: 464, trasladaIva }));
    assert.equal(resultado.ok, true);
    assert.equal(resultado.oferta.traslada_iva, esperado);
    assert.equal(resultado.oferta.precio, 464);
    assert.equal(Object.hasOwn(resultado.oferta, 'trasladaIva'), false);
  }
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

test('oferta: aceptar y rechazar incluyen el nombre escapado del prestador', () => {
  const html = htmlOfertaCliente(ofertaRPC(), { puedeResponder: true });
  assert.match(html, /aria-label="Aceptar oferta de Grúas Ejemplo"/);
  assert.match(html, /aria-label="Rechazar oferta de Grúas Ejemplo"/);
  const peligroso = htmlOfertaCliente(ofertaRPC({ establecimiento: { nombre: malicioso } }), { puedeResponder: true });
  assert.doesNotMatch(peligroso, /<img|<script|aria-label="[^"]*"alert/);
  for (const accion of ['Aceptar', 'Rechazar']) {
    assert.ok(peligroso.includes(`aria-label="${accion} oferta de &lt;img src=x onerror=&quot;alert(1)&quot;&gt;`));
  }
});

test('categorías: nombre publicado en solicitudes del cliente y bandejas abiertas y asignadas', () => {
  const s = { id: 1, categoria: 'bateria', estado: 'aceptada' };
  const nombresCategoria = { bateria: 'Batería y paso de corriente' };
  const cliente = htmlMisSolicitudes([s], { nombresCategoria });
  const proveedor = htmlBandejaProveedor({ abiertas: [s], asignadas: [s] }, { nombresCategoria });
  assert.match(cliente, /Categoría: Batería y paso de corriente/);
  assert.equal(proveedor.split('Batería y paso de corriente').length - 1, 2);
  for (const html of [cliente, proveedor]) assert.doesNotMatch(html, /bateria/);
});

test('categorías: sin nombre se respalda en la clave; nombres y claves se escapan', () => {
  for (const renderizar of [
    (s, opciones) => htmlMisSolicitudes([s], opciones),
    (s, opciones) => htmlBandejaProveedor({ abiertas: [s], asignadas: [s] }, opciones),
  ]) {
    assert.match(renderizar({ categoria: 'bateria' }), /bateria/);
    assert.match(renderizar({ categoria: 'bateria' }, { nombresCategoria: { grua: 'Grúa' } }), /bateria/);
    for (const [categoria, nombresCategoria] of [['bateria', { bateria: malicioso }], [malicioso, {}]]) {
      const html = renderizar({ categoria }, { nombresCategoria });
      assert.doesNotMatch(html, /<img|<script/);
      assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
    }
  }
});

test('tarjeta del cliente: total destacado con IVA incluido, nunca añadido al total', () => {
  const html = htmlOfertaCliente(ofertaRPC({ precio: 464, traslada_iva: true, iva: 64, importe_neto: 400, tasa_iva: 0.16 }));
  assert.match(html, /<strong>Total a pagar al prestador: \$464\.00 MXN<\/strong>/);
  assert.match(html, /Incluye IVA: \$64\.00 \(neto \$400\.00\)/);
  assert.match(html, /cobrado directamente por el prestador/);
  assert.doesNotMatch(html, /538|528|no traslada IVA/);
});

test('tarjeta del cliente: declaración sin IVA y datos antiguos sin desglose inventado', () => {
  const sinIva = htmlOfertaCliente(ofertaRPC({ precio: 464, traslada_iva: false, iva: 0, importe_neto: 464, tasa_iva: null }));
  assert.match(sinIva, /Total a pagar al prestador: \$464\.00 MXN/);
  assert.match(sinIva, /El prestador declara que no traslada IVA/);
  assert.doesNotMatch(sinIva, /Incluye IVA|neto \$/);
  for (const cambios of [{}, { traslada_iva: true }, { traslada_iva: true, iva: null, importe_neto: 400 },
    { traslada_iva: true, iva: 64, importe_neto: '' }]) {
    const html = htmlOfertaCliente(ofertaRPC({ precio: 464, ...cambios }));
    assert.match(html, /Total a pagar al prestador: \$464\.00 MXN/);
    assert.doesNotMatch(html, /Incluye IVA|neto \$|no traslada IVA/);
  }
});

test('establecimientos: DEMO nunca Verificado, verificación solo con booleano true', () => {
  for (const verificado of [true, 'true', false, 1]) {
    const html = htmlOfertaCliente(ofertaRPC({ establecimiento: { es_demo: true, verificado } }));
    assert.match(html, /DEMO · no verificado como negocio real/);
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
    assert.match(html, /Vía rápida/); assert.match(html, /Peligro reportado/); assert.match(html, /DEMO · no verificado como negocio real/);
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

test('formulario de oferta: total y declaración fiscal obligatoria sin selección predeterminada', () => {
  const html = htmlBandejaProveedor({ puede_ofertar: true, abiertas: [{ id: 9 }] });
  assert.match(html, /Total que pagará el cliente \(MXN\)/);
  assert.match(html, /¿Trasladas IVA en este servicio\?/);
  assert.match(html, /<select name="trasladaIva"[^>]*required>/);
  assert.match(html, /<option value="">/);
  assert.match(html, /value="si">Sí: el total ya incluye IVA/);
  assert.match(html, /value="no">No traslado IVA \(según mi régimen\)/);
  assert.match(html, /Lo declaras tú según tu régimen fiscal; AutoTech no lo determina\./);
});

test('bandeja asignada: enlace geo privado, referencia y botones solo según transiciones', () => {
  const html = htmlBandejaProveedor({ asignadas: [{ id: 9, estado: 'aceptada', latitud: 25.12, longitud: -100.98,
    referencia_ubicacion: malicioso, transiciones: ['en_camino', 'cancelada_proveedor'] }] });
  assert.match(html, /href="geo:25\.12,-100\.98"/);
  assert.match(html, /Abrir en la app de mapas de tu dispositivo/);
  assert.match(html, /data-accion="copiar-coordenadas" data-coordenadas="25\.12,-100\.98">Copiar coordenadas/);
  assert.doesNotMatch(html, /openstreetmap|https?:/);
  assert.match(html, /data-accion="en_camino"/);
  assert.doesNotMatch(html, /data-accion="en_servicio"|<img|<script/);
  assert.match(html, /Motivo de cancelación \(obligatorio\)/);
  assert.match(html, /name="motivo"[^>]*required/);
});

test('bandeja: ubicación y copia solo en estados activos con coordenadas válidas; finales omiten datos recibidos', () => {
  const ubicacion = { latitud: 25.123456, longitud: -100.987654, referencia_ubicacion: 'REFERENCIA_SECRETA' };
  for (const estado of [...Object.keys(ETIQUETAS_ESTADO_SOLICITUD), 'desconocido']) {
    const html = htmlBandejaProveedor({ asignadas: [{ id: 9, estado, ...ubicacion }] });
    const activa = ['aceptada', 'en_camino', 'en_servicio'].includes(estado);
    assert.equal(html.includes('href="geo:'), activa, estado);
    assert.equal(html.includes('Copiar coordenadas'), activa, estado);
    assert.doesNotMatch(html, /openstreetmap/);
    if (!activa) {
      assert.match(html, /La ubicación ya no está disponible/);
      assert.doesNotMatch(html, /25\.123456|-100\.987654|REFERENCIA_SECRETA|data-coordenadas/);
    }
  }
  for (const coordenadas of [{}, { latitud: null, longitud: 0 }, { latitud: '25', longitud: -100 },
    { latitud: NaN, longitud: 0 }, { latitud: 0, longitud: Infinity },
    { latitud: 91, longitud: 0 }, { latitud: 0, longitud: -181 }]) {
    const html = htmlBandejaProveedor({ asignadas: [{ estado: 'aceptada', referencia_ubicacion: 'REFERENCIA_SECRETA', ...coordenadas }] });
    assert.doesNotMatch(html, /geo:|Copiar coordenadas|data-coordenadas|REFERENCIA_SECRETA/);
    assert.match(html, /Ubicación no disponible/);
  }
  for (const [latitud, longitud] of [[0, 0], [-90, -180], [90, 180]]) {
    assert.ok(htmlBandejaProveedor({ asignadas: [{ estado: 'aceptada', latitud, longitud }] }).includes(`href="geo:${latitud},${longitud}"`));
  }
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

test('bandeja: nombres accesibles explícitos en campos, áreas, declaración de IVA y cobro', () => {
  const html = htmlBandejaProveedor({ puede_ofertar: true, abiertas: [{ id: 8 }],
    asignadas: [{ id: 9, estado: 'en_servicio', transiciones: ['cancelada_proveedor'] }] });
  for (const [nombre, etiqueta] of [
    ['precio', 'Total que pagará el cliente (MXN)'],
    ['tiempo', 'Tiempo estimado en minutos (opcional)'],
    ['alcance', 'Alcance del servicio'], ['condiciones', 'Condiciones'],
    ['motivo', 'Motivo de cancelación (obligatorio)'], ['codigo', 'Código del cliente'],
    ['trasladaIva', '¿Trasladas IVA en este servicio?'],
    ['cobro_reportado', 'Recibí el pago directamente del cliente'],
  ]) {
    const control = [...html.matchAll(/<(?:input|textarea|select)\b[^>]*>/g)]
      .map(m => m[0]).find(tag => tag.includes(`name="${nombre}"`));
    assert.ok(control, nombre);
    assert.ok(control.includes(`aria-label="${etiqueta}"`), control);
  }
});

test('bandeja: ayuda del código asociada por solicitud, con identificadores escapados', () => {
  const id = '9"&<>\'';
  const escapado = '9&quot;&amp;&lt;&gt;&#39;';
  const html = htmlBandejaProveedor({ asignadas: [9, 10, id].map(id => ({ id, estado: 'en_servicio' })) });
  for (const sufijo of ['9', '10', escapado]) {
    const ayuda = `servicios-codigo-ayuda-${sufijo}`;
    assert.ok(html.includes(`aria-describedby="${ayuda}"`));
    assert.ok(html.includes(`<p id="${ayuda}">6 dígitos que te dicta el cliente al terminar el trabajo</p>`));
    assert.equal(html.split(`id="${ayuda}"`).length - 1, 1);
  }
  assert.equal([...html.matchAll(/name="codigo"[^>]*aria-describedby=/g)].length, 3);
  assert.ok(!html.includes(`aria-describedby="servicios-codigo-ayuda-${id}"`));
  assert.ok(!html.includes(`id="servicios-codigo-ayuda-${id}"`));
});

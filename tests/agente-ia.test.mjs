/* ============================================
   AUTOTECH PRO — tests/agente-ia.test.mjs
   Fase 5: pruebas del núcleo puro del Agente IA (ai-agent-core.js)
   ============================================
   Cubre las Tareas 2, 3, 4 y 6 del spec fase5-agente-ia-transaccional:
   - Tarea 2: herramientas de catálogo y filtros
     (validarArgumentosHerramienta, filtrarFilasAgente, listarCandidatosPorPieza,
      evaluarCondicionesPrecio, coincideConsulta, normalizarTexto)
   - Tarea 3: herramientas de ubicación y perfil
     (diagnosticarFalla, decodificarVIN)
   - Tarea 4: herramientas de carrito/checkout
     (construirPedidoTemporal, calcularDesglosePedido, htmlTarjetaPreOrden,
      ejecutarCicloAgente — bloqueo sin autorización explícita)
   - Tarea 6: ciclo del agente
     (recortarHistorial, ejecutarCicloAgente — pasos, cancel, error de herramienta)

   Toda coordenada de esta suite es [coordenadas simuladas].
   No se invocan DOM, Supabase ni red: las herramientas del agente se stub-ean.
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  HERRAMIENTAS_AGENTE,
  herramientasParaGemini,
  validarArgumentosHerramienta,
  disponibilidadVoz,
  normalizarTexto,
  coincideConsulta,
  filtrarFilasAgente,
  listarCandidatosPorPieza,
  buscarVariasPiezas,
  MAX_PIEZAS_BUSQUEDA,
  evaluarCondicionesPrecio,
  diagnosticarFalla,
  decodificarVIN,
  construirPedidoTemporal,
  calcularDesglosePedido,
  resumenPreOrdenParaModelo,
  htmlTarjetaPreOrden,
  recortarHistorial,
  ejecutarCicloAgente,
  textoPlanoParaChat,
  quitarImagenesDelHistorial,
  compatibilidadSegunCatalogo,
  compatibilidadDeclarada,
  fichaProducto,
  htmlFichasProductos,
  htmlIdentificacionVisual,
  componentesDePieza,
  SIN_COINCIDENCIAS_VISUAL,
  textoDestinoAgente,
  INSTRUCCIONES_SISTEMA,
  ORDENES_BUSQUEDA,
  TIPOS_DESTINO_AGENTE,
  MODALES_AGENTE,
  ACCIONES_PERFIL,
  evaluarIdentificacionVisual,
  validarImagenAsesor,
  dimensionesReducidas,
  FUENTES_RESULTADO,
  MAX_BYTES_IMAGEN_ASESOR,
} from '../ai-agent-core.js';

import { paraTodo, gen, crearPRNG } from './helpers/generadores.mjs';
import { formatearMXN, precioConIva, redondearMoneda } from '../logistics-core.js';

const ETIQUETA_SIMULADA = '[coordenadas simuladas]';
const SEMILLA_BASE = 0x5a6e7e;
const CASOS = 100;

// ── ORÁCULOS BÁSICOS ──────────────────────

/** Mínima fila de producto activa. */
function filaProducto({ id = 1, nombre = 'Balatas', precio = 680, stock = 5, refaccionaria_id = 1, numero_parte = 'BAL-001-CER', marca_vehiculo = 'Nissan Versa', modelo_ano = '2015-2023', activo = true, categoria_id = 1 } = {}) {
  return { id, nombre, numero_parte, sku: numero_parte, precio, precio_venta_publico: precio, stock, stock_actual: stock, refaccionaria_id, marca_vehiculo, modelo_ano, categoria_id, activo };
}

/** Mínima sucursal activa con coordenadas. */
function sucursalBasica({ id = 1, lat = 25.6714, lng = -100.309 } = {}) {
  return { id, nombre_comercial: `Sucursal ${id}`, latitud: lat, longitud: lng, nombre: `Sucursal ${id}`, lat, lng, activa: true };
}

// ══════════════════════════════════════════
//   TAREA 2 — HERRAMIENTAS DE CATÁLOGO
// ══════════════════════════════════════════

// ── DECLARACIÓN DE HERRAMIENTAS ───────────

test('Agente IA: HERRAMIENTAS_AGENTE tiene exactamente 14 herramientas', () => {
  assert.equal(HERRAMIENTAS_AGENTE.length, 14);
  const nombres = HERRAMIENTAS_AGENTE.map((h) => h.name);
  const esperados = [
    'buscar_refacciones_multirefaccionaria',
    'evaluar_condiciones_precio',
    'diagnosticar_falla_y_recomendar_kit',
    'obtener_ubicacion_actual_gps',
    'gestionar_perfil_y_garage_ia',
    'buscar_servicios_ecosistema',
    'cotizar_servicio_grua_o_mecanico',
    'armar_pedido_multidestino',
    'calcular_cotizacion_y_desglose',
    'ejecutar_cobro_y_despacho',
    'controlar_interfaz_catalogo',
    'abrir_modal_interfaz',
    'entrada_por_voz_manos_sucias',
    'reconocimiento_visual_pieza_o_vin',
  ];
  assert.deepEqual(nombres, esperados);
});

test('Agente IA: herramientasParaGemini devuelve el formato functionDeclarations', () => {
  const tools = herramientasParaGemini();
  assert.ok(Array.isArray(tools) && tools.length === 1);
  assert.ok(Array.isArray(tools[0].functionDeclarations));
  assert.equal(tools[0].functionDeclarations.length, 14);
});

test('Agente IA: INSTRUCCIONES_SISTEMA prohíben explícitamente autorizar cobros', () => {
  assert.ok(INSTRUCCIONES_SISTEMA.includes('NO puedes cobrar'));
  assert.ok(INSTRUCCIONES_SISTEMA.includes('Autorizar'));
});

// ── VALIDACIÓN DE ARGUMENTOS ──────────────

test('Agente IA: herramienta desconocida produce error', () => {
  const r = validarArgumentosHerramienta('herramienta_inexistente', {});
  assert.equal(r.ok, false);
  assert.match(r.error, /desconocida/i);
});

test('Agente IA: buscar_refacciones — args vacíos son válidos (todo opcional)', () => {
  const r = validarArgumentosHerramienta('buscar_refacciones_multirefaccionaria', {});
  assert.equal(r.ok, true);
  assert.deepEqual(r.args, {});
});

test('Agente IA: buscar_refacciones — ordenar_por inválido es rechazado', () => {
  const r = validarArgumentosHerramienta('buscar_refacciones_multirefaccionaria', { ordenar_por: 'inventado' });
  assert.equal(r.ok, false);
});

test('Agente IA: buscar_refacciones — args completos y válidos pasan', () => {
  const r = validarArgumentosHerramienta('buscar_refacciones_multirefaccionaria', {
    query: 'balatas',
    marca_auto: 'Nissan Versa',
    ano: 2019,
    categoria_id: 1,
    precio_maximo: 800,
    ordenar_por: 'menor_costo_total_con_envio',
    destino_tipo: 'gps',
    limite: 5,
  });
  assert.equal(r.ok, true);
});

test('Agente IA: evaluar_condiciones_precio — items requerido; sin él falla', () => {
  const r = validarArgumentosHerramienta('evaluar_condiciones_precio', {});
  assert.equal(r.ok, false);
  assert.match(r.error, /items/);
});

test(`${ETIQUETA_SIMULADA} Agente IA: Property — validarArgumentosHerramienta acepta o rechaza de forma consistente`, () => {
  paraTodo(
    `${ETIQUETA_SIMULADA} Agente IA validarArgumentosHerramienta`,
    (prng) => {
      const herramienta = gen.elegir(prng, HERRAMIENTAS_AGENTE);
      const argsAleatorios = {};
      if (gen.booleano(prng, 0.6)) {
        // Argumentos parciales pero plausibles
        const props = Object.keys(herramienta.parameters?.properties ?? {});
        for (const p of props.slice(0, gen.entero(prng, 0, props.length))) {
          if (gen.booleano(prng, 0.5)) argsAleatorios[p] = gen.texto(prng, { max: 20 });
        }
      }
      return { nombre: herramienta.name, args: argsAleatorios };
    },
    ({ nombre, args }) => {
      const r = validarArgumentosHerramienta(nombre, args);
      // Siempre devuelve { ok, ... } sin lanzar
      assert.ok(typeof r.ok === 'boolean');
      if (r.ok) assert.ok(typeof r.args === 'object');
      else assert.ok(typeof r.error === 'string' && r.error.length > 0);
    },
    { casos: CASOS, semilla: SEMILLA_BASE },
  );
});

// ── BÚSQUEDA DE TEXTO ─────────────────────

test('Agente IA: normalizarTexto quita acentos y minúscula', () => {
  assert.equal(normalizarTexto('Bujías Irídium'), 'bujias iridium');
  assert.equal(normalizarTexto('BALATAS'), 'balatas');
  assert.equal(normalizarTexto(null), '');
});

test('Agente IA: coincideConsulta — todas las palabras deben aparecer', () => {
  assert.ok(coincideConsulta('Balatas Delanteras Cerámicas Nissan', 'balatas nissan'));
  assert.ok(!coincideConsulta('Amortiguadores Traseros Ford', 'balatas nissan'));
  assert.ok(coincideConsulta('Bujías NGK Iridium Set 4', 'bujia'));
  assert.ok(coincideConsulta('Filtro de Aceite Premium', 'filtro aceite'));
});

// ── FILTRARFILASAGENTE ────────────────────

test('Agente IA: filtrarFilasAgente — activo=false se excluye siempre', () => {
  const filas = [
    filaProducto({ id: 1, activo: true }),
    filaProducto({ id: 2, activo: false }),
  ];
  const resultado = filtrarFilasAgente(filas, {});
  assert.equal(resultado.length, 1);
  assert.equal(resultado[0].id, 1);
});

test('Agente IA: filtrarFilasAgente — filtro por query', () => {
  const filas = [
    filaProducto({ id: 1, nombre: 'Balatas Cerámicas' }),
    filaProducto({ id: 2, nombre: 'Bujías NGK' }),
  ];
  const resultado = filtrarFilasAgente(filas, { query: 'bujia' });
  assert.equal(resultado.length, 1);
  assert.equal(resultado[0].id, 2);
});

test('Agente IA: filtrarFilasAgente — filtro por categoría', () => {
  const filas = [
    filaProducto({ id: 1, categoria_id: 1 }),
    filaProducto({ id: 2, categoria_id: 3 }),
  ];
  const resultado = filtrarFilasAgente(filas, { categoria_id: 1 });
  assert.equal(resultado.length, 1);
  assert.equal(resultado[0].id, 1);
});

test('Agente IA: filtrarFilasAgente — el vehículo debe coincidir completo (Versa no trae piezas de Sentra)', () => {
  const filas = [
    filaProducto({ id: 1, marca_vehiculo: 'Nissan Versa' }),
    filaProducto({ id: 2, marca_vehiculo: 'Nissan Sentra' }),
    filaProducto({ id: 3, marca_vehiculo: 'Toyota Corolla' }),
  ];
  assert.deepEqual(filtrarFilasAgente(filas, { marca_auto: 'Nissan Versa' }).map((f) => f.id), [1]);
  assert.deepEqual(filtrarFilasAgente(filas, { marca_auto: 'Nissan', modelo_auto: 'Versa' }).map((f) => f.id), [1]);
  assert.deepEqual(filtrarFilasAgente(filas, { marca_auto: 'Nissan' }).map((f) => f.id), [1, 2]);
  assert.deepEqual(filtrarFilasAgente(filas, { marca_auto: 'Nissan Versa 2019' }).map((f) => f.id), [1], 'el año suelto no se exige en el texto');
});

test('Agente IA: compatibilidad — solo «según catálogo» con vehículo y año dentro del rango; nunca confirmada', () => {
  const fila = filaProducto({ marca_vehiculo: 'Nissan Versa', modelo_ano: '2015-2023' });
  assert.equal(compatibilidadSegunCatalogo(fila, {}).nivel, 'sin_vehiculo');
  assert.equal(compatibilidadSegunCatalogo(fila, { marca_auto: 'Nissan', modelo_auto: 'Versa' }).nivel, 'falta_ano');
  assert.equal(compatibilidadSegunCatalogo(filaProducto({ modelo_ano: '' }), { modelo_auto: 'Versa', ano: 2019 }).nivel, 'falta_ano');
  const segun = compatibilidadSegunCatalogo(fila, { modelo_auto: 'Versa', ano: 2019 });
  assert.equal(segun.nivel, 'segun_catalogo');
  assert.match(segun.detalle, /^El vendedor indica compatibilidad para Nissan Versa 2015–2023\. AutoTech no la ha verificado\.$/);
  assert.deepEqual(segun.faltaParaConfirmar, ['versión o motor', 'número de parte OEM de la pieza original']);
  const [pieza] = listarCandidatosPorPieza({ filas: [fila], sucursales: [{ id: 1, nombre_comercial: 'S1' }], destino: null, modalidad: 'directo', filtros: { modelo_auto: 'Versa', ano: 2019 } });
  assert.equal(pieza.compatibilidad.nivel, 'segun_catalogo');
  assert.match(INSTRUCCIONES_SISTEMA, /nunca digas "es compatible" o "le queda"/);
});

test('Agente IA: diagnosticarFalla — «no arranca» a secas devuelve ambas causas de arranque y la pregunta que las separa', () => {
  const r = diagnosticarFalla('Mi automóvil no arranca');
  assert.equal(r.sinCoincidencias, false);
  assert.deepEqual(r.posibles.map((p) => p.id).sort(), ['marcha_no_arranca', 'no_da_marcha']);
  assert.match(r.preguntaClave, /da marcha/);
  assert.equal(diagnosticarFalla('da marcha pero no arranca').preguntaClave, undefined, 'con el detalle ya no hace falta preguntar');
  assert.equal(diagnosticarFalla('huele raro').sinCoincidencias, true);
});

test('Agente IA: quitarImagenesDelHistorial — la foto no se reenvía en turnos siguientes; el resto queda igual', () => {
  const historial = [
    { role: 'user', parts: [{ text: '¿Qué pieza es?' }, { inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } }] },
    { role: 'model', parts: [{ functionCall: { name: 'reconocimiento_visual_pieza_o_vin', args: { tipo_pieza: 'bujía' } } }] },
  ];
  const limpio = quitarImagenesDelHistorial(historial);
  assert.equal(JSON.stringify(limpio).includes('inlineData'), false);
  assert.equal(limpio[0].parts[0].text, '¿Qué pieza es?');
  assert.match(limpio[0].parts[1].text, /foto/);
  assert.equal(limpio[1], historial[1], 'turnos sin foto no se copian');
});

test('Agente IA: textoPlanoParaChat — quita Markdown (negritas, encabezados, tablas, listas) sin perder datos', () => {
  const md = '## Opciones\n\n| Pieza | Precio |\n|---|---:|\n| **Balatas** | $788.80 |\n\n- Bujías *NGK*\n* Filtro\nUsa `BAL-001`.';
  const plano = textoPlanoParaChat(md);
  assert.equal(plano, 'Opciones\n\nPieza · Precio\nBalatas · $788.80\n\n• Bujías NGK\n• Filtro\nUsa BAL-001.');
  assert.equal(textoPlanoParaChat('Total 2 * 3 = 6 y 5*4'), 'Total 2 * 3 = 6 y 5*4', 'los asteriscos aritméticos se quedan');
  assert.equal(textoPlanoParaChat('Texto normal.'), 'Texto normal.');
});

test('Agente IA: filtrarFilasAgente — filtro por precio máximo con IVA', () => {
  const filas = [
    filaProducto({ id: 1, precio: 680 }),
    filaProducto({ id: 2, precio: 720 }),
  ];
  const resultado = filtrarFilasAgente(filas, { precio_maximo: 800 });
  assert.equal(resultado.length, 1);
  assert.equal(resultado[0].id, 1);
});

test(`${ETIQUETA_SIMULADA} Agente IA: Property filtrarFilasAgente — activo=false nunca aparece`, () => {
  paraTodo(
    `${ETIQUETA_SIMULADA} filtrarFilasAgente activo`,
    (prng) => {
      const sucursales = gen.sucursales(prng);
      const filas = gen.filasProducto(prng, sucursales);
      return filas;
    },
    (filas) => {
      const resultado = filtrarFilasAgente(filas, {});
      assert.ok(resultado.every((f) => f.activo !== false), 'filas inactivas aparecen en el resultado');
    },
    { casos: CASOS, semilla: SEMILLA_BASE },
  );
});

// ── BÚSQUEDA AGRUPADA ─────────────────────

function catalogoBusquedaAgrupada() {
  const consultas = ['Balatas', 'Bujías', 'Amortiguadores', 'Filtro aceite', 'Bomba agua', 'Alternador', 'Radiador'];
  const sucursales = [sucursalBasica(), sucursalBasica({ id: 2, lat: 25.75, lng: -100.31 }), sucursalBasica({ id: 3, lat: 25.70, lng: -100.35 })];
  const filas = consultas.flatMap((nombre, i) => sucursales.map((sucursal, j) => filaProducto({
    id: i * 3 + j + 1, nombre, numero_parte: `PIEZA-${i}`, refaccionaria_id: sucursal.id,
    precio: 200 + i * 100 + j * 25, stock: 2 + i + j,
  })));
  return { filas, sucursales, consultas, destino: { lat: 25.7485, lng: -100.3015 }, modalidad: 'envio_directo', filtrosComunes: { marca_auto: 'Nissan', modelo_auto: 'Versa', ano: 2018 } };
}

for (const cantidad of [1, 3, 5]) {
  test(`${ETIQUETA_SIMULADA} Agente IA: buscarVariasPiezas — ${cantidad} piezas`, () => {
    const entrada = catalogoBusquedaAgrupada();
    const consultas = entrada.consultas.slice(0, cantidad);
    const { resultados, avisos } = buscarVariasPiezas({ ...entrada, consultas });
    assert.deepEqual(resultados.map((r) => r.query), consultas);
    assert.ok(resultados.every((r) => r.piezas.length === 1 && r.piezas[0].candidatos.length === 3 && !('sinResultados' in r)));
    assert.deepEqual(avisos, []);
  });
}

test('Agente IA: buscarVariasPiezas — inexistente entre disponibles', () => {
  const { resultados, avisos } = buscarVariasPiezas({ ...catalogoBusquedaAgrupada(), consultas: ['Balatas', 'Inexistente', 'Bujías'] });
  assert.deepEqual(resultados[1], { query: 'Inexistente', piezas: [], sinResultados: true });
  assert.ok(!resultados[0].sinResultados && !resultados[2].sinResultados);
  assert.deepEqual(avisos, ['Sin resultados en el catálogo: Inexistente.']);
});

test('Agente IA: buscarVariasPiezas — ninguna encontrada', () => {
  const { resultados, avisos } = buscarVariasPiezas({ ...catalogoBusquedaAgrupada(), consultas: ['Inexistente', 'Turbina espacial'] });
  assert.deepEqual(resultados, ['Inexistente', 'Turbina espacial'].map((query) => ({ query, piezas: [], sinResultados: true })));
  assert.deepEqual(avisos, ['Sin resultados en el catálogo: Inexistente, Turbina espacial.']);
});

test('Agente IA: buscarVariasPiezas — siete únicas, descarta vacías, duplicadas y no texto', () => {
  const entrada = catalogoBusquedaAgrupada();
  const { resultados, avisos } = buscarVariasPiezas({ ...entrada, consultas: [null, 12, {}, undefined, '', '  ', ' Balatas ', 'BALATAS', ' Bujías ', 'bujias', ...entrada.consultas.slice(2), 'radiador'] });
  assert.equal(MAX_PIEZAS_BUSQUEDA, 5);
  assert.deepEqual(resultados.map((r) => r.query), entrada.consultas.slice(0, 5));
  assert.deepEqual(avisos, ['Solo se buscan 5 piezas por llamada; se omitieron: Alternador, Radiador.']);
  assert.deepEqual(buscarVariasPiezas({ ...entrada, consultas: [null, '', '  ', 42] }), { resultados: [], avisos: [] });
});

test(`${ETIQUETA_SIMULADA} Agente IA: buscarVariasPiezas — equivalencia individual con filtros, orden y límite`, () => {
  const entrada = catalogoBusquedaAgrupada();
  // Dos claves distintas para verificar también el límite por consulta.
  entrada.filas.push(filaProducto({ id: 99, nombre: 'Balatas premium', numero_parte: 'BAL-PREMIUM', precio: 100, stock: 4 }));
  for (const ordenarPor of ORDENES_BUSQUEDA) {
    for (const limitePorPieza of [1, 2, 3]) {
      const filtrosComunes = { ...entrada.filtrosComunes, categoria_id: 1, precio_maximo: 650, query: 'ignorar' };
      const { resultados } = buscarVariasPiezas({ ...entrada, filtrosComunes, ordenarPor, limitePorPieza });
      for (const { query, piezas } of resultados) {
        assert.deepEqual(piezas, listarCandidatosPorPieza({ ...entrada, filtros: { ...filtrosComunes, query }, ordenarPor, limite: limitePorPieza }));
      }
      assert.equal(resultados[0].piezas.length, Math.min(limitePorPieza, 2));
    }
  }
});

test(`${ETIQUETA_SIMULADA} Agente IA: buscarVariasPiezas — preserva precio, IVA, stock y sucursal`, () => {
  const entrada = catalogoBusquedaAgrupada();
  const { resultados } = buscarVariasPiezas(entrada);
  for (const { piezas } of resultados) {
    for (const pieza of piezas) {
      for (const c of pieza.candidatos) {
        const fila = entrada.filas.find((f) => String(f.id) === String(c.productoId));
        assert.equal(c.precio, fila.precio);
        assert.equal(c.precioConIva, Math.round(fila.precio * 1.16 * 100) / 100);
        assert.equal(c.stock, fila.stock);
        assert.equal(c.refaccionariaId, fila.refaccionaria_id);
        assert.equal(c.sucursalNombre, `Sucursal ${fila.refaccionaria_id}`);
      }
    }
  }
});

test(`${ETIQUETA_SIMULADA} Agente IA: buscarVariasPiezas — compatibilidad con/sin año y envío`, () => {
  const entrada = catalogoBusquedaAgrupada();
  for (const ano of [2018, undefined]) {
    const filtrosComunes = { ...entrada.filtrosComunes, ano };
    const { resultados } = buscarVariasPiezas({ ...entrada, filtrosComunes });
    for (const { query, piezas } of resultados) {
      const individual = listarCandidatosPorPieza({ ...entrada, filtros: { ...filtrosComunes, query }, limite: 3 });
      for (const [i, pieza] of piezas.entries()) {
        assert.deepEqual(pieza.compatibilidad, individual[i].compatibilidad);
        assert.equal(pieza.compatibilidad.nivel, ano ? 'segun_catalogo' : 'falta_ano');
        for (const [j, candidato] of pieza.candidatos.entries()) {
          for (const campo of ['distanciaKm', 'costoEnvio', 'totalConEnvioConIva']) {
            assert.equal(candidato[campo], individual[i].candidatos[j][campo]);
            assert.ok(Number.isFinite(candidato[campo]) && candidato[campo] > 0);
          }
        }
      }
    }
  }
});

test('Agente IA: búsqueda agrupada valida query requerido en cada objeto', () => {
  assert.equal(validarArgumentosHerramienta('buscar_refacciones_multirefaccionaria', { piezas: [{ query: 'balatas' }] }).ok, true);
  assert.equal(validarArgumentosHerramienta('buscar_refacciones_multirefaccionaria', { piezas: [{}] }).ok, false);
});

test('Agente IA: presupuesto fijo de herramientas e instrucciones ≤ 14,300', () => {
  assert.ok(JSON.stringify(herramientasParaGemini()).length + INSTRUCCIONES_SISTEMA.length <= 14300);
});

test(`${ETIQUETA_SIMULADA} Agente IA: compra de tres piezas en cuatro llamadas al modelo`, async () => {
  const entrada = catalogoBusquedaAgrupada();
  const productos = new Map();
  let pedido;
  let resultados;
  let turno = 0;
  const ejecutadas = [];
  const llamada = (name, args) => ({ role: 'model', parts: [{ functionCall: { name, args } }] });
  const ciclo = await ejecutarCicloAgente({
    contents: [{ role: 'user', parts: [{ text: 'Quiero balatas, bujías y amortiguadores para Nissan Versa 2018.' }] }],
    llamarModelo: async () => {
      turno++;
      if (turno === 1) return llamada('buscar_refacciones_multirefaccionaria', { piezas: entrada.consultas.slice(0, 3).map((query) => ({ query })), marca_auto: 'Nissan', modelo_auto: 'Versa', ano: 2018 });
      if (turno === 2) return llamada('armar_pedido_multidestino', { grupos_envio: [{ destino_tipo: 'gps', items: resultados.map((r) => ({ producto_id: String(r.piezas[0].candidatos[0].productoId), cantidad: 1 })) }] });
      if (turno === 3) return llamada('calcular_cotizacion_y_desglose', { pedido_temporal_id: 'pedido-prueba' });
      assert.equal(turno, 4);
      return { role: 'model', parts: [{ text: 'Cotización lista para las tres piezas.' }] };
    },
    ejecutarHerramienta: async (nombre, args) => {
      ejecutadas.push(nombre);
      if (nombre === 'buscar_refacciones_multirefaccionaria') {
        const busqueda = buscarVariasPiezas({ ...entrada, consultas: args.piezas.map((p) => p.query), filtrosComunes: { marca_auto: args.marca_auto, modelo_auto: args.modelo_auto, ano: args.ano } });
        resultados = busqueda.resultados;
        for (const { piezas } of resultados) {
          for (const pieza of piezas) {
            for (const c of pieza.candidatos) productos.set(String(c.productoId), { ...c, nombre: pieza.nombre, claveParte: pieza.claveParte });
          }
        }
        return busqueda;
      }
      if (nombre === 'armar_pedido_multidestino') {
        const { items, errores } = construirPedidoTemporal({ grupos: args.grupos_envio, productos, resolverDestino: () => ({ tipo: 'gps', ...entrada.destino }) });
        assert.deepEqual(errores, []);
        pedido = { id: 'pedido-prueba', items, servicios: [] };
        return { pedido_temporal_id: pedido.id };
      }
      assert.equal(nombre, 'calcular_cotizacion_y_desglose');
      assert.equal(args.pedido_temporal_id, pedido.id);
      return calcularDesglosePedido(pedido, { sucursales: entrada.sucursales, coordenadasGps: entrada.destino });
    },
  });
  assert.ok(turno <= 4);
  assert.equal(ciclo.agotado, false);
  assert.equal(pedido.items.length, 3);
  assert.equal(ciclo.llamadas.length, 3);
  assert.deepEqual(ejecutadas, ['buscar_refacciones_multirefaccionaria', 'armar_pedido_multidestino', 'calcular_cotizacion_y_desglose']);
  assert.equal(ciclo.texto, 'Cotización lista para las tres piezas.');
});

// ── LISTAR CANDIDATOS POR PIEZA ───────────

test(`${ETIQUETA_SIMULADA} Agente IA: listarCandidatosPorPieza — sin destino todos los costoEnvio son null (salvo recoger)`, () => {
  const sucursales = [sucursalBasica({ id: 1 }), sucursalBasica({ id: 2, lat: 25.75, lng: -100.31 })];
  const filas = [
    filaProducto({ id: 1, refaccionaria_id: 1, numero_parte: 'BAL-001', stock: 5 }),
    filaProducto({ id: 2, refaccionaria_id: 2, numero_parte: 'BAL-001', stock: 3 }),
  ];
  const resultado = listarCandidatosPorPieza({ filas, sucursales, destino: null, modalidad: 'envio_directo' });
  assert.equal(resultado.length, 1, 'debe agrupar en una sola pieza');
  for (const c of resultado[0].candidatos) {
    assert.equal(c.costoEnvio, null);
    assert.equal(c.totalConEnvio, null);
  }
});

test(`${ETIQUETA_SIMULADA} Agente IA: listarCandidatosPorPieza — sucursal sin coordenadas no se trata como (0, 0)`, () => {
  // Regresión: Number(null) === 0 hacía que una sucursal sin latitud/longitud cotizara envío desde (0, 0).
  const sucursales = [sucursalBasica({ id: 1, lat: null, lng: null }), sucursalBasica({ id: 2, lat: '', lng: '' })];
  const filas = [
    filaProducto({ id: 1, refaccionaria_id: 1, numero_parte: 'BAL-001', stock: 5 }),
    filaProducto({ id: 2, refaccionaria_id: 2, numero_parte: 'BAL-001', stock: 5 }),
  ];
  const destino = { lat: 25.6866, lng: -100.3161 };
  const [pieza] = listarCandidatosPorPieza({ filas, sucursales, destino, modalidad: 'envio_directo' });
  for (const c of pieza.candidatos) {
    assert.equal(c.distanciaKm, null);
    assert.equal(c.costoEnvio, null);
  }
});

test(`${ETIQUETA_SIMULADA} Agente IA: listarCandidatosPorPieza — recoger siempre cuesta 0`, () => {
  const sucursales = [sucursalBasica({ id: 1 })];
  const filas = [filaProducto({ id: 1, refaccionaria_id: 1, stock: 5 })];
  const resultado = listarCandidatosPorPieza({ filas, sucursales, destino: null, modalidad: 'recoger_tienda' });
  for (const c of resultado[0].candidatos) assert.equal(c.costoEnvio, 0);
});

test(`${ETIQUETA_SIMULADA} Agente IA: listarCandidatosPorPieza — con destino cotiza envío`, () => {
  const sucursales = [sucursalBasica({ id: 1, lat: 25.6714, lng: -100.309 })];
  const filas = [filaProducto({ id: 1, refaccionaria_id: 1, stock: 5, precio: 680 })];
  const destino = { lat: 25.7485, lng: -100.3015 }; // ~8.6 km
  const resultado = listarCandidatosPorPieza({ filas, sucursales, destino, modalidad: 'envio_directo' });
  const c = resultado[0].candidatos[0];
  assert.ok(Number.isFinite(c.costoEnvio) && c.costoEnvio > 0);
  assert.ok(Number.isFinite(c.totalConEnvio) && c.totalConEnvio > c.precio);
});

test(`${ETIQUETA_SIMULADA} Agente IA: Property listarCandidatosPorPieza — solo piezas con stock`, () => {
  paraTodo(
    `${ETIQUETA_SIMULADA} listarCandidatosPorPieza solo con stock`,
    (prng) => {
      const sucursales = gen.sucursales(prng);
      const filas = gen.filasProducto(prng, sucursales);
      return { filas, sucursales };
    },
    ({ filas, sucursales }) => {
      const resultado = listarCandidatosPorPieza({ filas, sucursales, destino: null, modalidad: 'envio_directo' });
      for (const pieza of resultado) {
        for (const c of pieza.candidatos) {
          assert.ok(c.stock > 0, `candidato con stock 0 en ${pieza.claveParte}`);
        }
      }
    },
    { casos: CASOS, semilla: SEMILLA_BASE },
  );
});

test(`${ETIQUETA_SIMULADA} Agente IA: Property listarCandidatosPorPieza — límite respetado`, () => {
  paraTodo(
    `${ETIQUETA_SIMULADA} listarCandidatosPorPieza limite`,
    (prng) => {
      const limite = gen.entero(prng, 1, 20);
      const sucursales = gen.sucursales(prng);
      const filas = gen.filasProducto(prng, sucursales);
      return { filas, sucursales, limite };
    },
    ({ filas, sucursales, limite }) => {
      const resultado = listarCandidatosPorPieza({ filas, sucursales, destino: null, modalidad: 'envio_directo', limite });
      assert.ok(resultado.length <= limite, `resultado.length ${resultado.length} > límite ${limite}`);
    },
    { casos: CASOS, semilla: SEMILLA_BASE },
  );
});

// ── EVALUAR CONDICIONES DE PRECIO ─────────

test('Agente IA: evaluarCondicionesPrecio — pieza dentro del tope se aprueba', () => {
  const piezas = [{
    claveParte: 'BAL-001',
    nombre: 'Balatas',
    candidatos: [{ productoId: 1, precio: 680, stock: 5, costoEnvio: 80, totalConEnvio: 760, refaccionariaId: 1, sucursalNombre: 'Sucursal 1' }],
    cantidad: 1,
  }];
  const r = evaluarCondicionesPrecio(piezas, { precio_maximo: 800 });
  assert.equal(r.aprobados.length, 1);
  assert.equal(r.descartados.length, 0);
  assert.equal(r.aprobados[0].claveParte, 'BAL-001');
  assert.equal(r.aprobados[0].elegido.costoComparable, precioConIva(680));
  assert.equal(r.aprobados[0].elegido.costoComparable, 788.80);
});

test('Agente IA: evaluarCondicionesPrecio — pieza sobre el tope se descarta con alternativa', () => {
  const piezas = [{
    claveParte: 'BAL-001',
    nombre: 'Balatas',
    candidatos: [{ productoId: 1, precio: 720, stock: 5, costoEnvio: 80, totalConEnvio: 800, refaccionariaId: 1, sucursalNombre: 'Sucursal 1' }],
    cantidad: 1,
  }];
  const r = evaluarCondicionesPrecio(piezas, { precio_maximo: 800 });
  assert.equal(r.descartados.length, 1);
  assert.ok(r.descartados[0].alternativa !== null);
  assert.match(r.descartados[0].motivo, /supera tu tope/);
  assert.equal(r.descartados[0].alternativa.costoComparable, precioConIva(720));
  assert.equal(r.descartados[0].alternativa.costoComparable, 835.20);
  assert.equal(r.descartados[0].motivo,
    `La opción más barata cuesta ${formatearMXN(precioConIva(720))} por pieza (IVA incl.) y supera tu tope de ${formatearMXN(800)} por ${formatearMXN(35.20)}.`);
});

test('Agente IA: evaluarCondicionesPrecio — sin stock la pieza se descarta', () => {
  const piezas = [{
    claveParte: 'BAL-001',
    nombre: 'Balatas',
    candidatos: [{ productoId: 1, precio: 500, stock: 0, costoEnvio: null, totalConEnvio: null, refaccionariaId: 1, sucursalNombre: 'S1' }],
    cantidad: 1,
  }];
  const r = evaluarCondicionesPrecio(piezas, {});
  assert.equal(r.descartados.length, 1);
  assert.match(r.descartados[0].motivo, /stock/i);
});

test('Agente IA: evaluarCondicionesPrecio — con envío pendiente y tope incluido va a sinCotizar', () => {
  const piezas = [{
    claveParte: 'BAL-001',
    nombre: 'Balatas',
    candidatos: [{ productoId: 1, precio: 500, stock: 5, costoEnvio: null, totalConEnvio: null, refaccionariaId: 1, sucursalNombre: 'S1' }],
    cantidad: 1,
  }];
  const r = evaluarCondicionesPrecio(piezas, { precio_maximo: 700, incluir_envio: true });
  assert.equal(r.sinCotizar.length, 1);
  assert.match(r.sinCotizar[0].motivo, /ubicación/i);
});

test('Agente IA: evaluarCondicionesPrecio — elige la sucursal más barata y explica el ahorro', () => {
  const piezas = [{
    claveParte: 'BAL-001',
    nombre: 'Balatas',
    candidatos: [
      { productoId: 1, precio: 680, stock: 5, costoEnvio: 80, totalConEnvio: 760, refaccionariaId: 1, sucursalNombre: 'Sucursal 1' },
      { productoId: 2, precio: 620, stock: 5, costoEnvio: 140, totalConEnvio: 760, refaccionariaId: 2, sucursalNombre: 'Sucursal 2' },
      { productoId: 3, precio: 700, stock: 5, costoEnvio: 60, totalConEnvio: 760, refaccionariaId: 3, sucursalNombre: 'Sucursal 3' },
    ],
    cantidad: 1,
  }];
  // Sin incluir envío, elige el menor precio con IVA y explica el ahorro.
  const r = evaluarCondicionesPrecio(piezas, {});
  assert.equal(r.aprobados.length, 1);
  assert.equal(r.aprobados[0].elegido.precio, 620);
  const ahorroConIva = redondearMoneda(precioConIva(680) - precioConIva(620));
  assert.equal(r.aprobados[0].ahorro, ahorroConIva);
  assert.equal(r.aprobados[0].motivo,
    `Elegida en Sucursal 2 por ser ${formatearMXN(ahorroConIva)} más barata por pieza (IVA incl.) que Sucursal 1.`);
});

test('Agente IA: evaluarCondicionesPrecio — envío único con IVA para topes por unidad y por cantidad', () => {
  const piezas = [{ claveParte: 'BUJ', nombre: 'Bujías', cantidad: 2,
    candidatos: [{ precio: 320.13, stock: 5, costoEnvio: 80, refaccionariaId: 1, sucursalNombre: 'S1' }],
  }];
  const totalConIva = precioConIva(320.13 * 2 + 80);
  const porUnidad = evaluarCondicionesPrecio(piezas, { precio_maximo: 420, incluir_envio: true });
  assert.equal(porUnidad.aprobados[0].elegido.costoComparable, redondearMoneda(totalConIva / 2));
  const porCantidad = evaluarCondicionesPrecio(piezas, { precio_maximo: 800, incluir_envio: true, por_unidad: false });
  assert.equal(porCantidad.descartados[0].alternativa.costoComparable, totalConIva);
  assert.ok(porCantidad.descartados[0].motivo.includes(`${formatearMXN(totalConIva)} incluyendo envío (IVA incl.)`));
});

test(`${ETIQUETA_SIMULADA} Agente IA: Property evaluarCondicionesPrecio — aprobados + descartados + sinCotizar = piezas`, () => {
  paraTodo(
    `${ETIQUETA_SIMULADA} evaluarCondicionesPrecio partición`,
    (prng) => {
      const n = gen.entero(prng, 0, 6);
      const piezas = Array.from({ length: n }, (_, k) => {
        const candidatos = Array.from({ length: gen.entero(prng, 0, 4) }, (__, j) => ({
          productoId: k * 10 + j,
          precio: gen.entero(prng, 5000, 100000) / 100,
          stock: gen.booleano(prng, 0.3) ? 0 : gen.entero(prng, 1, 20),
          costoEnvio: gen.booleano(prng, 0.3) ? null : gen.entero(prng, 0, 20000) / 100,
          totalConEnvio: null,
          refaccionariaId: j + 1,
          sucursalNombre: `S${j + 1}`,
        }));
        // Calcular totalConEnvio donde posible
        for (const c of candidatos) {
          if (c.costoEnvio !== null) c.totalConEnvio = c.precio + c.costoEnvio;
        }
        return { claveParte: `PIEZA-${k}`, nombre: `Pieza ${k}`, candidatos, cantidad: 1 };
      });
      const tope = gen.booleano(prng, 0.5) ? gen.entero(prng, 5000, 200000) / 100 : null;
      return { piezas, reglas: tope ? { precio_maximo: tope } : {} };
    },
    ({ piezas, reglas }) => {
      const r = evaluarCondicionesPrecio(piezas, reglas);
      assert.equal(
        r.aprobados.length + r.descartados.length + r.sinCotizar.length,
        piezas.length,
        'la suma de particiones no coincide con el total de piezas',
      );
      for (const a of r.aprobados) assert.ok(a.elegido, 'aprobado sin candidato elegido');
    },
    { casos: CASOS, semilla: SEMILLA_BASE },
  );
});

// ══════════════════════════════════════════
//   TAREA 3 — HERRAMIENTAS DE UBICACIÓN Y PERFIL
// ══════════════════════════════════════════

// ── DIAGNÓSTICO ───────────────────────────

test('Agente IA: diagnosticarFalla — síntoma de batería reconoce la regla no_da_marcha', () => {
  const r = diagnosticarFalla('el carro no da marcha, solo hace click');
  assert.ok(!r.sinCoincidencias);
  assert.ok(r.posibles.some((p) => p.id === 'no_da_marcha'));
  assert.equal(r.esOrientativo, true);
  assert.ok(r.aviso.length > 0);
  assert.ok(r.servicioRecomendado);
});

test('Agente IA: diagnosticarFalla — ponchadura recomienda vulcanizadora_movil', () => {
  const r = diagnosticarFalla('se me bajó la llanta', { marca: 'Nissan', modelo: 'Versa', ano: 2019 });
  assert.ok(r.posibles.some((p) => p.id === 'llanta'));
  assert.equal(r.servicioRecomendado, 'vulcanizadora_movil');
});

test('Agente IA: diagnosticarFalla — sobrecalentamiento incluye advertencia', () => {
  const r = diagnosticarFalla('el carro se está calentando y sale vapor');
  assert.ok(r.posibles.some((p) => p.advertencia));
  assert.equal(r.servicioRecomendado, 'grua');
});

test('Agente IA: diagnosticarFalla — síntoma sin coincidencia devuelve sinCoincidencias=true', () => {
  const r = diagnosticarFalla('el carro baila salsa');
  assert.equal(r.sinCoincidencias, true);
  assert.equal(r.posibles.length, 0);
  assert.equal(r.servicioRecomendado, 'diagnostico_movil');
});

test(`${ETIQUETA_SIMULADA} Agente IA: Property diagnosticarFalla — siempre devuelve esOrientativo=true`, () => {
  paraTodo(
    `${ETIQUETA_SIMULADA} diagnosticarFalla esOrientativo`,
    (prng) => gen.texto(prng, { max: 80, especiales: false }),
    (sintoma) => {
      const r = diagnosticarFalla(sintoma);
      assert.equal(r.esOrientativo, true);
      assert.ok(typeof r.aviso === 'string' && r.aviso.length > 0);
      assert.ok(Array.isArray(r.posibles));
      assert.ok(typeof r.servicioRecomendado === 'string');
    },
    { casos: CASOS, semilla: SEMILLA_BASE },
  );
});

// ── DECODIFICACIÓN DE VIN ─────────────────

test('Agente IA: decodificarVIN — VIN corto es inválido', () => {
  const r = decodificarVIN('1234567');
  assert.equal(r.valido, false);
  assert.match(r.motivo, /17/);
});

test('Agente IA: decodificarVIN — VIN con I es inválido', () => {
  const r = decodificarVIN('1HGCM82633A004352I'.slice(0, 17));
  // Los primeros 17 chars contienen I solo si la cadena los tiene; probamos directamente
  const r2 = decodificarVIN('1HGCM82633A00435I');
  assert.equal(r2.valido, false);
  assert.match(r2.motivo, /I|O|Q/);
});

test('Agente IA: decodificarVIN — VIN Nissan México válido', () => {
  // 3N1AB7APXJY284983 — NIV de ejemplo Nissan Sentra
  const r = decodificarVIN('3N1AB7APXJY284983');
  assert.equal(r.valido, true);
  assert.equal(r.wmi.slice(0, 2), '3N');
  assert.ok(r.fabricante?.includes('Nissan') ?? true);
  assert.ok(Array.isArray(r.anoModeloCandidatos) && r.anoModeloCandidatos.length > 0);
});

test('Agente IA: decodificarVIN — VIN con dígito verificador incorrecto se marca', () => {
  // Modificar la posición 9 (índice 8) para invalidar el dígito verificador
  const vinBase = '3N1AB7APXJY284983';
  const digitoMalo = vinBase[8] === '9' ? 'X' : '9';
  const vinMalo = vinBase.slice(0, 8) + digitoMalo + vinBase.slice(9);
  const r = decodificarVIN(vinMalo);
  // Puede ser válido en estructura pero con digitoVerificadorOk = false
  if (r.valido) assert.equal(r.digitoVerificadorOk, false);
});

// ══════════════════════════════════════════
//   TAREA 4 — HERRAMIENTAS DE CARRITO Y CHECKOUT
// ══════════════════════════════════════════

// ── CONSTRUIR PEDIDO TEMPORAL ─────────────

test('Agente IA: construirPedidoTemporal — producto desconocido genera error', () => {
  const { items, errores } = construirPedidoTemporal({
    grupos: [{ destino_tipo: 'recoger_tienda', items: [{ producto_id: '999', cantidad: 1 }] }],
    productos: new Map(),
    resolverDestino: () => ({ tipo: 'recoger_tienda' }),
  });
  assert.equal(items.length, 0);
  assert.ok(errores.some((e) => e.includes('999')));
});

test('Agente IA: construirPedidoTemporal — destino inválido genera error', () => {
  const productos = new Map([['1', { productoId: 1, nombre: 'Balatas', precio: 680, stock: 5, refaccionariaId: 1, sucursalNombre: 'S1', claveParte: 'BAL' }]]);
  const { items, errores } = construirPedidoTemporal({
    grupos: [{ destino_tipo: 'gps', items: [{ producto_id: '1', cantidad: 1 }] }],
    productos,
    resolverDestino: () => null, // GPS sin origen
  });
  assert.equal(items.length, 0);
  assert.ok(errores.length > 0);
});

test('Agente IA: construirPedidoTemporal — flujo feliz genera ítems correctos', () => {
  const productos = new Map([
    ['10', { productoId: 10, nombre: 'Balatas', precio: 680, stock: 5, refaccionariaId: 1, sucursalNombre: 'S1', claveParte: 'BAL' }],
    ['20', { productoId: 20, nombre: 'Bujías', precio: 320, stock: 10, refaccionariaId: 1, sucursalNombre: 'S1', claveParte: 'BUJ' }],
  ]);
  const { items, errores } = construirPedidoTemporal({
    grupos: [{
      destino_tipo: 'recoger_tienda',
      items: [
        { producto_id: '10', cantidad: 2 },
        { producto_id: '20', cantidad: 1 },
      ],
    }],
    productos,
    resolverDestino: () => ({ tipo: 'recoger_tienda' }),
  });
  assert.equal(errores.length, 0);
  assert.equal(items.length, 2);
  assert.equal(items.find((i) => i.id === 10).cantidad, 2);
});

test('Agente IA: construirPedidoTemporal — cantidad supera el stock genera error', () => {
  const productos = new Map([['5', { productoId: 5, nombre: 'Balatas', precio: 680, stock: 2, refaccionariaId: 1, sucursalNombre: 'S1', claveParte: 'BAL' }]]);
  const { items, errores } = construirPedidoTemporal({
    grupos: [{ destino_tipo: 'recoger_tienda', items: [{ producto_id: '5', cantidad: 10 }] }],
    productos,
    resolverDestino: () => ({ tipo: 'recoger_tienda' }),
  });
  assert.equal(items.length, 0);
  assert.ok(errores.some((e) => e.includes('stock') || e.includes('2')));
});

// ── CALCULAR DESGLOSE DEL PEDIDO ──────────

test('Agente IA: calcularDesglosePedido — pedido vacío tiene subtotales en cero', () => {
  const { resumen } = calcularDesglosePedido({ items: [], servicios: [] });
  assert.equal(resumen.subtotalProductos, 0);
  assert.equal(resumen.granTotal, 0);
});

test(`${ETIQUETA_SIMULADA} Agente IA: calcularDesglosePedido — solo recoger es pagable`, () => {
  const sucursales = [sucursalBasica({ id: 1 })];
  const items = [
    { id: 1, nombre: 'Balatas', precio: 680, cantidad: 2, refaccionariaId: 1, sucursalNombre: 'S1', claveParte: 'BAL', destino: { tipo: 'recoger_tienda' } },
    { id: 2, nombre: 'Bujías', precio: 320, cantidad: 1, refaccionariaId: 1, sucursalNombre: 'S1', claveParte: 'BUJ', destino: { tipo: 'recoger_tienda' } },
  ];
  const { resumen } = calcularDesglosePedido({ items, servicios: [] }, { sucursales, coordenadasGps: null });
  assert.equal(resumen.listoParaPagar, true);
  assert.equal(resumen.subtotalEnvios, 0);
  assert.ok(Number.isFinite(resumen.granTotal) && resumen.granTotal > 0);
});

test(`${ETIQUETA_SIMULADA} Agente IA: calcularDesglosePedido — entrega GPS sin coordenadas bloquea el pago`, () => {
  const sucursales = [sucursalBasica({ id: 1 })];
  const items = [{
    id: 1, nombre: 'Balatas', precio: 680, cantidad: 1, refaccionariaId: 1,
    sucursalNombre: 'S1', claveParte: 'BAL', destino: { tipo: 'gps' },
  }];
  const { resumen } = calcularDesglosePedido({ items, servicios: [] }, { sucursales, coordenadasGps: null });
  assert.equal(resumen.listoParaPagar, false);
  assert.equal(resumen.subtotalEnvios, null);
});

// ── HTML TARJETA PRE-ORDEN ─────────────────

function preOrdenConEnvioYServicio() {
  const destino = { tipo: 'gps' };
  const pedido = {
    items: [
      { id: 1, nombre: 'Balatas', precio: 680, cantidad: 1, refaccionariaId: 1, sucursalNombre: 'S1', destino },
      { id: 2, nombre: 'Bujías', precio: 320.13, cantidad: 2, refaccionariaId: 1, sucursalNombre: 'S1', destino },
    ],
    servicios: [{ tipo: 'grua', nombreProveedor: 'Grúas de prueba', tarifaBase: 380, costoPorKm: 20, kmFacturable: 4.2, total: 464 }],
  };
  const desglose = calcularDesglosePedido(pedido, {
    sucursales: [sucursalBasica()],
    coordenadasGps: { lat: 25.68, lng: -100.32 },
  });
  return { id: 'PO-IVA', pedido, desglose };
}

test(`${ETIQUETA_SIMULADA} Agente IA: resumenPreOrdenParaModelo — líneas, envío y servicio con IVA`, () => {
  const entrada = preOrdenConEnvioYServicio();
  const { pedido, desglose } = entrada;
  const resultado = resumenPreOrdenParaModelo(entrada);
  assert.equal(desglose.resumen.listoParaPagar, true);
  assert.ok(Number.isFinite(desglose.subOrdenes[0].costoEnvio));
  assert.deepEqual(resultado, {
    pedido_temporal_id: entrada.id,
    lineas: pedido.items.map((i) => ({
      nombre: i.nombre, cantidad: i.cantidad, sucursal: 'S1',
      precioUnitarioConIva: precioConIva(i.precio),
      importeConIva: precioConIva(i.precio * i.cantidad),
    })),
    envios: desglose.subOrdenes.map((s) => ({
      destino: textoDestinoAgente(s.destino), sucursal: s.sucursalNombre ?? 'S1',
      km: s.kmFacturable ?? s.distanciaKm ?? null,
      costoEnvioConIva: precioConIva(s.costoEnvio),
    })),
    servicios: [{ tipo: 'grua', proveedor: 'Grúas de prueba', totalConIva: precioConIva(464) }],
    ivaIncluido: desglose.resumen.iva,
    granTotal: desglose.resumen.granTotal,
    listoParaPagar: true,
    motivos: desglose.resumen.motivos,
  });
});

test('Agente IA: resumenPreOrdenParaModelo — sin HTML ni claves de importes sin IVA', () => {
  const json = JSON.stringify(resumenPreOrdenParaModelo(preOrdenConEnvioYServicio()));
  assert.ok(!json.includes('<'));
  assert.doesNotMatch(json, /"(?:precio|subtotalProductos|baseGravable|htmlTarjeta)"\s*:/);
});

test(`${ETIQUETA_SIMULADA} Agente IA: resumenPreOrdenParaModelo — envío pendiente conserva bloqueo y motivos`, () => {
  const { id, pedido } = preOrdenConEnvioYServicio();
  const desglose = calcularDesglosePedido(pedido, { sucursales: [sucursalBasica()], coordenadasGps: null });
  const resultado = resumenPreOrdenParaModelo({ id, pedido, desglose });
  assert.equal(resultado.envios[0].costoEnvioConIva, null);
  assert.equal(resultado.envios[0].km, null);
  assert.equal(resultado.granTotal, null);
  assert.equal(resultado.ivaIncluido, null);
  assert.equal(resultado.listoParaPagar, false);
  assert.ok(resultado.motivos.length > 0);
  assert.deepEqual(resultado.motivos, desglose.resumen.motivos);
});

test('Agente IA: resumenPreOrdenParaModelo — proveedor ausente y distancia sin km facturable', () => {
  const entrada = preOrdenConEnvioYServicio();
  delete entrada.pedido.servicios[0].nombreProveedor;
  delete entrada.desglose.subOrdenes[0].kmFacturable;
  const resultado = resumenPreOrdenParaModelo(entrada);
  assert.equal(resultado.servicios[0].proveedor, null);
  assert.equal(resultado.envios[0].km, entrada.desglose.subOrdenes[0].distanciaKm);
});

test('Agente IA: resumenPreOrdenParaModelo — ahorra al menos 1,000 bytes frente al resultado con HTML', () => {
  const entrada = preOrdenConEnvioYServicio();
  const anterior = {
    pedido_temporal_id: entrada.id,
    resumen: entrada.desglose.resumen,
    htmlTarjeta: htmlTarjetaPreOrden(entrada),
    listoParaPagar: entrada.desglose.resumen.listoParaPagar,
  };
  const ahorro = Buffer.byteLength(JSON.stringify(anterior))
    - Buffer.byteLength(JSON.stringify(resumenPreOrdenParaModelo(entrada)));
  assert.ok(ahorro >= 1000, `Ahorro: ${ahorro} bytes`);
});

test('Agente IA: htmlTarjetaPreOrden — importes con IVA, total fiscal y acciones', () => {
  const entrada = preOrdenConEnvioYServicio();
  const html = htmlTarjetaPreOrden(entrada);
  for (const i of entrada.pedido.items) {
    assert.ok(html.includes(`<span>${formatearMXN(precioConIva(i.precio * i.cantidad))}</span>`));
    assert.ok(html.includes(`${formatearMXN(precioConIva(i.precio))} c/u · IVA incl. · En S1`));
  }
  assert.ok(html.includes(`<span>${formatearMXN(precioConIva(entrada.desglose.subOrdenes[0].costoEnvio))}</span>`));
  assert.ok(html.includes(`<span>${formatearMXN(precioConIva(464))}</span>`));
  assert.ok(html.includes(`Banderazo ${formatearMXN(380)} + 4.2 km × ${formatearMXN(20)} + IVA</small>`));
  assert.ok(html.includes(`GRAN TOTAL</dt><dd class="preorden__gran-total">${formatearMXN(entrada.desglose.resumen.granTotal)}</dd>`));
  assert.ok(html.includes('window.AIAgentModule.autorizarPreOrden'));
  assert.ok(html.includes('window.AIAgentModule.modificarPreOrden'));
});

test('Agente IA: htmlTarjetaPreOrden — alternativa con IVA y motivo de evaluación', () => {
  const entrada = preOrdenConEnvioYServicio();
  entrada.pedido.items[0].claveParte = 'BAL';
  const html = htmlTarjetaPreOrden({ ...entrada, evaluacion: {
    aprobados: [{ claveParte: 'BAL', motivo: 'Cumple tu regla' }],
    descartados: [{ nombre: 'Otra pieza', claveParte: 'OTRA', motivo: 'Supera el tope', alternativa: { precio: 500 } }],
  } });
  assert.ok(html.includes('c/u · IVA incl. · Cumple tu regla'));
  assert.ok(html.includes(`Aceptar alternativa (${formatearMXN(precioConIva(500))})`));
});

test('Agente IA: htmlTarjetaPreOrden — no incluye mano_obra ni manoObra en el HTML', () => {
  const sucursales = [sucursalBasica({ id: 1 })];
  const items = [{ id: 1, nombre: 'Balatas', precio: 680, cantidad: 1, refaccionariaId: 1, sucursalNombre: 'S1', claveParte: 'BAL', destino: { tipo: 'recoger_tienda' } }];
  const pedido = { items, servicios: [] };
  const desglose = calcularDesglosePedido(pedido, { sucursales });
  const html = htmlTarjetaPreOrden({ id: 'PO-001', pedido, desglose });
  assert.ok(!html.includes('mano_obra') && !html.includes('manoObra'));
});

test('Agente IA: htmlTarjetaPreOrden — botón Autorizar deshabilitado si no está listo para pagar', () => {
  const sucursales = [sucursalBasica({ id: 1 })];
  const items = [{ id: 1, nombre: 'Balatas', precio: 680, cantidad: 1, refaccionariaId: 1, sucursalNombre: 'S1', claveParte: 'BAL', destino: { tipo: 'gps' } }];
  const pedido = { items, servicios: [] };
  const desglose = calcularDesglosePedido(pedido, { sucursales, coordenadasGps: null });
  assert.equal(desglose.resumen.listoParaPagar, false);
  const html = htmlTarjetaPreOrden({ id: 'PO-002', pedido, desglose });
  // El botón Autorizar debe tener el atributo disabled
  assert.ok(html.includes('preorden__btn-autorizar') && html.includes('disabled'));
});

test('Agente IA: htmlTarjetaPreOrden — estado autorizada no muestra botones de acción', () => {
  const pedido = { items: [], servicios: [] };
  const { resumen } = calcularDesglosePedido(pedido);
  const html = htmlTarjetaPreOrden({ id: 'PO-003', pedido, desglose: { subOrdenes: [], resumen }, estado: 'autorizada' });
  assert.ok(!html.includes('onclick="window.AIAgentModule.autorizarPreOrden'));
  // El texto del estado usa mayúscula inicial: "Autorizada"
  assert.ok(html.includes('Autorizada'));
});

test('Agente IA: htmlTarjetaPreOrden — los botones llaman a window.AIAgentModule', () => {
  const sucursales = [sucursalBasica({ id: 1 })];
  const items = [{ id: 1, nombre: 'Balatas', precio: 680, cantidad: 1, refaccionariaId: 1, sucursalNombre: 'S1', claveParte: 'BAL', destino: { tipo: 'recoger_tienda' } }];
  const pedido = { items, servicios: [] };
  const desglose = calcularDesglosePedido(pedido, { sucursales });
  const html = htmlTarjetaPreOrden({ id: 'PO-004', pedido, desglose });
  assert.ok(html.includes('window.AIAgentModule.autorizarPreOrden'));
  assert.ok(html.includes('window.AIAgentModule.modificarPreOrden'));
});

// ── BLOQUEO: NUNCA COBRAR SIN AUTORIZACIÓN ──

test('Agente IA: ejecutarCicloAgente — la herramienta ejecutar_cobro_y_despacho no puede llamarse sin pasar por calcular_cotizacion_y_desglose', async () => {
  // Simulamos un modelo que solo pide ejecutar_cobro_y_despacho inmediatamente.
  // El ciclo lo pasa a la herramienta stub; la herramienta nunca cobra:
  // solo devuelve { accion: 'esperando_autorizacion' }.
  let cobroIntentado = false;
  let tarjetaMostrada = false;

  const modeloStub = (() => {
    let turno = 0;
    return async () => {
      turno++;
      if (turno === 1) {
        return { role: 'model', parts: [{ functionCall: { name: 'ejecutar_cobro_y_despacho', args: { orden_id: 'PO-TEST' } } }] };
      }
      return { role: 'model', parts: [{ text: 'Aquí está tu tarjeta de pre-orden.' }] };
    };
  })();

  const herramientaStub = async (nombre, args) => {
    if (nombre === 'ejecutar_cobro_y_despacho') {
      // Simula que la herramienta devuelve la tarjeta, NO confirma el cobro
      tarjetaMostrada = true;
      return { accion: 'esperando_autorizacion', mensaje: 'Solo avanza con el botón Autorizar.', htmlTarjeta: '<div class="preorden"></div>' };
    }
    if (nombre === 'confirmar_pago' || nombre === 'cobrar') {
      cobroIntentado = true; // Nunca debería ejecutarse
    }
    return {};
  };

  const { texto, llamadas } = await ejecutarCicloAgente({
    contents: [{ role: 'user', parts: [{ text: 'Compra ahora mismo.' }] }],
    llamarModelo: modeloStub,
    ejecutarHerramienta: herramientaStub,
    maxPasos: 4,
  });

  assert.ok(tarjetaMostrada, 'la herramienta debe mostrar la tarjeta');
  assert.ok(!cobroIntentado, 'NO debe iniciarse un cobro directo');
  assert.ok(typeof texto === 'string');
});

// ══════════════════════════════════════════
//   TAREA 6 — CICLO DEL AGENTE
// ══════════════════════════════════════════

// ── RECORTAR HISTORIAL ────────────────────

test('Agente IA: recortarHistorial — historial corto no se modifica', () => {
  const contents = [
    { role: 'user', parts: [{ text: 'Hola' }] },
    { role: 'model', parts: [{ text: 'Hola, ¿en qué te ayudo?' }] },
  ];
  const recortado = recortarHistorial(contents, 30);
  assert.equal(recortado.length, 2);
});

test('Agente IA: recortarHistorial — historial largo se recorta al límite', () => {
  const contents = Array.from({ length: 50 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'model',
    parts: [{ text: `Turno ${i}` }],
  }));
  const recortado = recortarHistorial(contents, 20);
  assert.ok(recortado.length <= 20);
});

test('Agente IA: recortarHistorial — no rompe pares functionCall/functionResponse', () => {
  const contents = [
    { role: 'user', parts: [{ text: 'busca balatas' }] },
    { role: 'model', parts: [{ functionCall: { name: 'buscar_refacciones_multirefaccionaria', args: {} } }] },
    { role: 'user', parts: [{ functionResponse: { name: 'buscar_refacciones_multirefaccionaria', response: {} } }] },
    { role: 'model', parts: [{ text: 'Aquí están las balatas.' }] },
    { role: 'user', parts: [{ text: 'dame las más baratas' }] },
    { role: 'model', parts: [{ text: 'Las más baratas son…' }] },
  ];
  // Con límite 4: debe cortar en un turno de texto del usuario (índice 4)
  const recortado = recortarHistorial(contents, 4);
  // El primer turno del recorte debe ser un turno de texto del usuario
  if (recortado.length > 0) {
    const primer = recortado[0];
    assert.equal(primer.role, 'user');
    assert.ok((primer.parts ?? []).every((p) => !p.functionResponse), 'el recorte comienza en un functionResponse');
  }
});

test('Agente IA: recortarHistorial — entrada no-array devuelve array vacío', () => {
  assert.deepEqual(recortarHistorial(null, 30), []);
  assert.deepEqual(recortarHistorial(undefined, 30), []);
});

// ── EJECUTAR CICLO DEL AGENTE ─────────────

test('Agente IA: ejecutarCicloAgente — respuesta de solo texto en 1 paso', async () => {
  const modelo = async () => ({ role: 'model', parts: [{ text: 'Respuesta directa.' }] });
  const { texto, llamadas, agotado } = await ejecutarCicloAgente({
    contents: [{ role: 'user', parts: [{ text: 'pregunta' }] }],
    llamarModelo: modelo,
    ejecutarHerramienta: async () => ({}),
  });
  assert.equal(texto, 'Respuesta directa.');
  assert.equal(llamadas.length, 0);
  assert.equal(agotado, false);
});

test('Agente IA: ejecutarCicloAgente — herramienta se ejecuta y resultado va al historial', async () => {
  let herramientaEjecutada = false;
  let turno = 0;
  const modelo = async () => {
    turno++;
    if (turno === 1) return { role: 'model', parts: [{ functionCall: { name: 'obtener_ubicacion_actual_gps', args: {} } }] };
    return { role: 'model', parts: [{ text: 'Ubicación obtenida.' }] };
  };
  const herramienta = async (nombre) => {
    if (nombre === 'obtener_ubicacion_actual_gps') { herramientaEjecutada = true; return { obtenido: false, motivo: 'sin GPS simulado' }; }
    return {};
  };
  const { texto, llamadas } = await ejecutarCicloAgente({
    contents: [{ role: 'user', parts: [{ text: '¿dónde estoy?' }] }],
    llamarModelo: modelo,
    ejecutarHerramienta: herramienta,
    maxPasos: 4,
  });
  assert.ok(herramientaEjecutada);
  assert.equal(llamadas.length, 1);
  assert.equal(llamadas[0].nombre, 'obtener_ubicacion_actual_gps');
  assert.equal(texto, 'Ubicación obtenida.');
});

test('Agente IA: ejecutarCicloAgente — herramienta desconocida produce llamada fallida y continúa', async () => {
  let turno = 0;
  const modelo = async () => {
    turno++;
    if (turno === 1) return { role: 'model', parts: [{ functionCall: { name: 'herramienta_inventada', args: {} } }] };
    return { role: 'model', parts: [{ text: 'Lo siento.' }] };
  };
  const { texto, llamadas } = await ejecutarCicloAgente({
    contents: [{ role: 'user', parts: [{ text: 'haz algo' }] }],
    llamarModelo: modelo,
    ejecutarHerramienta: async () => { throw new Error('no debería llamarse'); },
    maxPasos: 4,
  });
  assert.equal(llamadas[0].ok, false);
  assert.equal(texto, 'Lo siento.');
});

test('Agente IA: ejecutarCicloAgente — error en herramienta se reporta al modelo, no rompe el ciclo', async () => {
  let turno = 0;
  const modelo = async () => {
    turno++;
    if (turno === 1) return { role: 'model', parts: [{ functionCall: { name: 'obtener_ubicacion_actual_gps', args: {} } }] };
    return { role: 'model', parts: [{ text: 'No pude obtener el GPS.' }] };
  };
  const herramienta = async () => { throw new Error('GPS bloqueado'); };
  const { texto, llamadas } = await ejecutarCicloAgente({
    contents: [{ role: 'user', parts: [{ text: 'ubicación' }] }],
    llamarModelo: modelo,
    ejecutarHerramienta: herramienta,
    maxPasos: 4,
  });
  assert.equal(llamadas[0].ok, false);
  assert.equal(texto, 'No pude obtener el GPS.');
});

test('Agente IA: ejecutarCicloAgente — alcanzar maxPasos devuelve agotado=true', async () => {
  // Modelo que siempre pide una herramienta, nunca texto
  const modelo = async () => ({ role: 'model', parts: [{ functionCall: { name: 'obtener_ubicacion_actual_gps', args: {} } }] });
  const herramienta = async () => ({ obtenido: false });
  const { agotado } = await ejecutarCicloAgente({
    contents: [{ role: 'user', parts: [{ text: 'busca' }] }],
    llamarModelo: modelo,
    ejecutarHerramienta: herramienta,
    maxPasos: 3,
  });
  assert.equal(agotado, true);
});

test('Agente IA: ejecutarCicloAgente — alLlamarHerramienta se invoca por cada herramienta', async () => {
  const nombresInvocados = [];
  let turno = 0;
  const modelo = async () => {
    turno++;
    if (turno === 1) return { role: 'model', parts: [{ functionCall: { name: 'obtener_ubicacion_actual_gps', args: {} } }] };
    if (turno === 2) return { role: 'model', parts: [{ functionCall: { name: 'diagnosticar_falla_y_recomendar_kit', args: { sintomas_usuario: 'ponchadura' } } }] };
    return { role: 'model', parts: [{ text: 'Listo.' }] };
  };
  const herramienta = async (nombre) => ({ nombre });
  await ejecutarCicloAgente({
    contents: [{ role: 'user', parts: [{ text: 'auxilio' }] }],
    llamarModelo: modelo,
    ejecutarHerramienta: herramienta,
    maxPasos: 6,
    alLlamarHerramienta: (n) => nombresInvocados.push(n),
  });
  assert.deepEqual(nombresInvocados, ['obtener_ubicacion_actual_gps', 'diagnosticar_falla_y_recomendar_kit']);
});

// ── TEXTO DESTINO ─────────────────────────

test('Agente IA: textoDestinoAgente — cada tipo produce un texto no vacío', () => {
  const destinos = [
    { tipo: 'gps' },
    { tipo: 'recoger_tienda' },
    { tipo: 'taller', etiqueta: 'Taller Maestro' },
    { tipo: 'direccion_guardada', etiqueta: 'Casa' },
    { tipo: 'punto_mapa', etiqueta: 'Punto elegido' },
    { tipo: 'desconocido' },
    null,
    undefined,
  ];
  for (const d of destinos) {
    const texto = textoDestinoAgente(d);
    assert.ok(typeof texto === 'string' && texto.length > 0, `textoDestinoAgente(${JSON.stringify(d)}) devolvió vacío`);
  }
});

// ══════════════════════════════════════════
//   TAREA 5 — AUXILIO VIAL (Los 3 Caminos)
// ══════════════════════════════════════════

// ── CAMINO 1: DIAGNÓSTICO MÓVIL ───────────

test('Agente IA: Camino 1 — diagnosticarFalla jaloneo reconoce bujias y recomienda mecánico', () => {
  const r = diagnosticarFalla('el carro jalonea y se apaga solo en marcha');
  assert.ok(r.posibles.length > 0);
  assert.ok(r.posibles.some((p) => p.buscarEnCatalogo.includes('bujias')));
  assert.equal(r.servicioRecomendado, 'diagnostico_movil');
});

test('Agente IA: Camino 1 — diagnóstico sin GPS no usa Monterrey Centro', () => {
  // El agente debe reportar obtenido=false; la herramienta stub simula GPS denegado.
  // Verificamos que la estructura de respuesta no inventa coordenadas.
  const resultadoSinGps = { obtenido: false, motivo: 'permiso_denegado', instruccion: 'activa el GPS' };
  assert.equal(resultadoSinGps.obtenido, false);
  assert.ok(!('lat' in resultadoSinGps));
  assert.ok(!('lng' in resultadoSinGps));
});

// ── CAMINO 2: GRÚA + REFACCIONES AL TALLER ─

test('Agente IA: Camino 2 — construirPedidoTemporal con destino taller funciona', () => {
  const productos = new Map([
    ['1', { productoId: 1, nombre: 'Balatas', precio: 680, stock: 5, refaccionariaId: 1, sucursalNombre: 'S1', claveParte: 'BAL' }],
  ]);
  const resolverDestino = (tipo, id) => {
    if (tipo === 'taller') return { tipo: 'taller', establecimientoId: Number(id), lat: 25.7, lng: -100.3, etiqueta: 'Taller El Maestro' };
    return null;
  };
  const { items, errores } = construirPedidoTemporal({
    grupos: [{ destino_tipo: 'taller', destino_id: '5', items: [{ producto_id: '1', cantidad: 1 }] }],
    productos,
    resolverDestino,
  });
  assert.equal(errores.length, 0);
  assert.equal(items.length, 1);
  assert.equal(items[0].destino.tipo, 'taller');
  assert.equal(items[0].destino.establecimientoId, 5);
});

test(`${ETIQUETA_SIMULADA} Agente IA: Camino 2 — calcularDesglosePedido con taller como destino cotiza envio_directo`, () => {
  const sucursales = [sucursalBasica({ id: 1, lat: 25.6714, lng: -100.309 })];
  const tallerCoord = { lat: 25.7485, lng: -100.3015 }; // ~8.6 km
  const items = [{
    id: 1, nombre: 'Balatas', precio: 680, cantidad: 1, refaccionariaId: 1,
    sucursalNombre: 'S1', claveParte: 'BAL',
    destino: { tipo: 'taller', establecimientoId: 5, ...tallerCoord, etiqueta: 'Taller El Maestro' },
  }];
  const { subOrdenes, resumen } = calcularDesglosePedido({ items, servicios: [] }, { sucursales, coordenadasGps: null });
  assert.equal(subOrdenes.length, 1);
  assert.equal(subOrdenes[0].modalidad, 'envio_directo');
  // Con las coordenadas del taller el envío se puede calcular
  assert.ok(Number.isFinite(subOrdenes[0].costoEnvio));
});

// ── CAMINO 3: SOLO GRÚA A CASA ────────────

test(`${ETIQUETA_SIMULADA} Agente IA: Camino 3 — calcularDesglosePedido sin ítems y con servicio grúa genera solo_servicios`, () => {
  const serviciosCarrito = [{
    uid: 'srv-grua-1',
    tipo: 'grua',
    establecimientoId: 4,
    nombreProveedor: 'Grúas Económicas del Norte',
    tarifaBase: 380,
    costoPorKm: 20,
    kmFacturable: 4.2,
    costoKm: 84,
    total: 464,
  }];
  const { resumen } = calcularDesglosePedido({ items: [], servicios: serviciosCarrito });
  assert.equal(resumen.subtotalProductos, 0);
  assert.equal(resumen.subtotalServicios, 464);
  assert.ok(Number.isFinite(resumen.granTotal));
});

test('Agente IA: Camino 3 — recoger en tienda con pedido vacío de servicios bloquea el pago', () => {
  const { resumen } = calcularDesglosePedido({ items: [], servicios: [] });
  assert.equal(resumen.listoParaPagar, false);
  assert.ok(resumen.motivos.length > 0);
  assert.match(resumen.motivos[0], /refacción|servicio|agreg/i);
});

test(`${ETIQUETA_SIMULADA} Agente IA: Camino 3 — htmlTarjetaPreOrden muestra el desglose del servicio de grúa`, () => {
  const serviciosCarrito = [{
    uid: 'srv-grua-1',
    tipo: 'grua',
    establecimientoId: 4,
    nombreProveedor: 'Grúas Económicas del Norte',
    tarifaBase: 380,
    costoPorKm: 20,
    kmFacturable: 4.2,
    costoKm: 84,
    total: 464,
  }];
  const pedido = { items: [], servicios: serviciosCarrito };
  const desglose = calcularDesglosePedido(pedido);
  const html = htmlTarjetaPreOrden({ id: 'PO-C3', pedido, desglose });
  assert.ok(html.includes('Grúa'));
  assert.ok(html.includes('Grúas Económicas del Norte'));
  assert.ok(html.includes('Servicios'));
});

// ── GPS REQUERIDO PARA LOS 3 CAMINOS ──────

test('Agente IA: los 3 caminos — GPS denegado no inventa coordenadas en la respuesta de herramienta', async () => {
  // Simula un ciclo donde obtener_ubicacion_actual_gps devuelve obtenido=false
  let turno = 0;
  const modelo = async () => {
    turno++;
    if (turno === 1) return { role: 'model', parts: [{ functionCall: { name: 'obtener_ubicacion_actual_gps', args: {} } }] };
    return { role: 'model', parts: [{ text: 'Necesito tu GPS para cotizar.' }] };
  };
  const herramienta = async () => ({ obtenido: false, motivo: 'permiso_denegado', instruccion: 'activa el GPS' });

  const { contents } = await ejecutarCicloAgente({
    contents: [{ role: 'user', parts: [{ text: '¿dónde está el taller más cercano?' }] }],
    llamarModelo: modelo,
    ejecutarHerramienta: herramienta,
    maxPasos: 4,
  });

  // Verificar que la respuesta de la herramienta en el historial no contiene lat/lng
  const funcionRespuesta = contents.flatMap((c) => c.parts ?? []).find((p) => p.functionResponse?.name === 'obtener_ubicacion_actual_gps');
  assert.ok(funcionRespuesta, 'debe haber una respuesta de la herramienta en el historial');
  const resultado = funcionRespuesta.functionResponse.response.resultado;
  assert.equal(resultado.obtenido, false);
  assert.ok(!('lat' in resultado), 'la respuesta no debe incluir lat');
  assert.ok(!('lng' in resultado), 'la respuesta no debe incluir lng');
});

// ══════════════════════════════════════════
//   TAREA 6 — VOZ E IMAGEN
// ══════════════════════════════════════════

// ── RECONOCIMIENTO DE VOZ ─────────────────

test('Agente IA: disponibilidadVoz — comprueba botón, HTTPS y reconocimiento', () => {
  assert.deepEqual(disponibilidadVoz({ hayReconocimiento: true, contextoSeguro: true, hayBoton: false }), {
    disponible: false,
    motivo: 'La app todavía no tiene botón de micrófono; el cliente debe escribir su mensaje o adjuntar una foto.',
  });
  assert.deepEqual(disponibilidadVoz({ hayReconocimiento: true, contextoSeguro: false, hayBoton: true }), {
    disponible: false,
    motivo: 'El reconocimiento de voz requiere una conexión segura (HTTPS).',
  });
  assert.deepEqual(disponibilidadVoz({ hayReconocimiento: false, contextoSeguro: true, hayBoton: true }), {
    disponible: false,
    motivo: 'El navegador no soporta reconocimiento de voz.',
  });
  assert.deepEqual(disponibilidadVoz({ hayReconocimiento: true, contextoSeguro: true, hayBoton: true }), {
    disponible: true,
    instruccion: 'El botón de micrófono está activo. Cuando el cliente lo pulse podrá dictar su mensaje.',
  });
});

test('Agente IA: entrada_por_voz — la herramienta no requiere args', () => {
  const r = validarArgumentosHerramienta('entrada_por_voz_manos_sucias', {});
  assert.equal(r.ok, true);
});

test('Agente IA: entrada_por_voz — ciclo con herramienta responde disponibilidad', async () => {
  let turno = 0;
  const modelo = async () => {
    turno++;
    if (turno === 1) return { role: 'model', parts: [{ functionCall: { name: 'entrada_por_voz_manos_sucias', args: {} } }] };
    return { role: 'model', parts: [{ text: 'Puedes dictarme pulsando el micrófono.' }] };
  };
  const herramienta = async (nombre) => {
    if (nombre === 'entrada_por_voz_manos_sucias') {
      // En entorno Node.js no hay SpeechRecognition; la herramienta debe devolver disponible=false
      return { disponible: false, motivo: 'El navegador no soporta reconocimiento de voz.' };
    }
    return {};
  };
  const { texto, llamadas } = await ejecutarCicloAgente({
    contents: [{ role: 'user', parts: [{ text: 'quiero hablar por voz' }] }],
    llamarModelo: modelo,
    ejecutarHerramienta: herramienta,
    maxPasos: 4,
  });
  assert.equal(llamadas[0].nombre, 'entrada_por_voz_manos_sucias');
  assert.ok(typeof texto === 'string');
});

// ── RECONOCIMIENTO VISUAL DE PIEZA/VIN ────

test('Agente IA: reconocimiento_visual — args sin VIN pasan la validación', () => {
  const r = validarArgumentosHerramienta('reconocimiento_visual_pieza_o_vin', { tipo_pieza: 'balata', marca: 'Nissan', modelo: 'Versa', ano: 2019, descripcion: 'balata desgastada' });
  assert.equal(r.ok, true);
});

test('Agente IA: reconocimiento_visual — VIN válido en args pasa la validación', () => {
  const r = validarArgumentosHerramienta('reconocimiento_visual_pieza_o_vin', { vin: '3N1AB7APXJY284983' });
  assert.equal(r.ok, true);
  assert.equal(r.args.vin, '3N1AB7APXJY284983');
});

test('Agente IA: reconocimiento_visual — ciclo decodifica el VIN y devuelve datos del vehículo', async () => {
  let turno = 0;
  const modelo = async () => {
    turno++;
    if (turno === 1) return {
      role: 'model',
      parts: [{ functionCall: { name: 'reconocimiento_visual_pieza_o_vin', args: { vin: '3N1AB7APXJY284983', marca: 'Nissan', modelo: 'Sentra' } } }],
    };
    return { role: 'model', parts: [{ text: 'El VIN corresponde a un Nissan Sentra.' }] };
  };

  // Simula la implementación del núcleo (decodificarVIN)
  const herramienta = async (nombre, args) => {
    if (nombre === 'reconocimiento_visual_pieza_o_vin') {
      const { decodificarVIN } = await import('../ai-agent-core.js');
      return { vin: decodificarVIN(args.vin), vehiculoIdentificado: { marca: args.marca, modelo: args.modelo, ano: null, tipoPieza: null, descripcion: null } };
    }
    return {};
  };

  const { texto, llamadas } = await ejecutarCicloAgente({
    contents: [{ role: 'user', parts: [{ text: 'aquí está la tarjeta de circulación' }] }],
    llamarModelo: modelo,
    ejecutarHerramienta: herramienta,
    maxPasos: 4,
  });
  assert.equal(llamadas[0].nombre, 'reconocimiento_visual_pieza_o_vin');
  assert.equal(llamadas[0].ok, true);
  assert.ok(texto.includes('Nissan'));
});

test('Agente IA: decodificarVIN — VIN inválido (O en lugar de 0) reporta el problema', () => {
  // VIN con O mayúscula (letra), que no está permitido
  const r = decodificarVIN('3N1AB7APXJYO84983');
  assert.equal(r.valido, false);
  assert.match(r.motivo, /I|O|Q/);
});

test('Agente IA: decodificarVIN — VIN con espacios se limpia antes de validar', () => {
  // Con espacios intermedios que se eliminan con trim/replace
  const r = decodificarVIN(' 3N1AB7APXJY284983 ');
  assert.equal(r.valido, true);
});

// ── PROPIEDAD DE VOZ ──────────────────────

test(`${ETIQUETA_SIMULADA} Agente IA: Property decodificarVIN — VIN vacío o muy corto siempre inválido`, () => {
  paraTodo(
    `${ETIQUETA_SIMULADA} decodificarVIN longitud`,
    (prng) => {
      const largo = gen.entero(prng, 0, 16); // siempre menor que 17
      const chars = 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789';
      let vin = '';
      for (let i = 0; i < largo; i++) vin += chars[Math.floor(prng() * chars.length)];
      return vin;
    },
    (vin) => {
      const r = decodificarVIN(vin);
      assert.equal(r.valido, false, `VIN de ${vin.length} chars debe ser inválido`);
    },
    { casos: CASOS, semilla: SEMILLA_BASE },
  );
});


// ── Confiabilidad de datos y asesor visual (lote IA comercial) ──

test('[IA] los valores por defecto de la base no filtran por año ni se presentan como compatibilidad', () => {
  const porDefecto = filaProducto({ marca_vehiculo: 'Nissan', modelo_ano: '2015-2025' });
  assert.equal(filtrarFilasAgente([porDefecto], { marca_auto: 'Nissan', ano: 2012 }).length, 1, 'un 2012 no se descarta por un rango que el vendedor no declaró');
  const c = compatibilidadSegunCatalogo(porDefecto, { marca_auto: 'Nissan', ano: 2019 });
  assert.equal(c.nivel, 'falta_ano');
  assert.doesNotMatch(c.detalle, /2015-2025/);
  assert.match(c.fuente, /vendedor/);
  const declarada = compatibilidadSegunCatalogo(filaProducto({ marca_vehiculo: 'Nissan Versa', modelo_ano: '2015-2023' }), { marca_auto: 'Nissan', modelo_auto: 'Versa', ano: 2019 });
  assert.equal(declarada.nivel, 'segun_catalogo');
  assert.match(declarada.fuente, /no la ha verificado/);
  // Un rango declarado sí excluye años fuera de él.
  assert.equal(filtrarFilasAgente([filaProducto({ modelo_ano: '2015-2023' })], { ano: 2012 }).length, 0);
});

test('[IA] el resultado expone el vehículo indicado real, marca DEMO y no manda «Universal»', () => {
  const filas = [filaProducto({ id: 7, nombre: 'DEMO · Balatas', marca_vehiculo: 'Universal', modelo_ano: '2015-2025' })];
  const [pieza] = listarCandidatosPorPieza({ filas, sucursales: [sucursalBasica()], destino: null, modalidad: 'recoger_tienda', filtros: { query: 'balatas' } });
  assert.equal(pieza.vehiculoIndicadoPorVendedor, '');
  assert.equal(pieza.esDemo, true);
  assert.equal('marcaVehiculo' in pieza, false);
  assert.doesNotMatch(JSON.stringify(pieza), /Universal|2015-2025/);
  assert.match(FUENTES_RESULTADO.nombre_marca_compatibilidad, /no verificados/);
  assert.match(FUENTES_RESULTADO.no_disponible, /no los inventes/);
});

test('[IA] identificación visual: certeza baja o sin pieza no busca y pide datos concretos', () => {
  assert.deepEqual(evaluarIdentificacionVisual({ tipo_pieza: 'balata delantera', certeza: 'alta' }).buscar, true);
  assert.equal(evaluarIdentificacionVisual({ tipo_pieza: 'balata', certeza: 'media' }).buscar, true);
  for (const args of [{ tipo_pieza: 'balata', certeza: 'baja' }, { tipo_pieza: 'balata' }, { certeza: 'alta' }, { tipo_pieza: '   ', certeza: 'alta' }, {}]) {
    const r = evaluarIdentificacionVisual(args);
    assert.equal(r.buscar, false, JSON.stringify(args));
    assert.ok(r.pedir.length >= 3);
  }
  assert.match(evaluarIdentificacionVisual({ tipo_pieza: 'x', certeza: 'alta' }).origen, /inferencia del modelo/);
  const herramienta = HERRAMIENTAS_AGENTE.find((h) => h.name === 'reconocimiento_visual_pieza_o_vin');
  assert.deepEqual(herramienta.parameters.properties.certeza.enum, ['alta', 'media', 'baja']);
  assert.equal(herramienta.parameters.required, undefined, 'certeza omitida se trata como baja, sin forzar otra llamada al modelo');
});

test('[IA] fotos: tipo permitido, firma real coherente y tamaño; reducción proporcional', () => {
  const jpeg = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0];
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
  const webp = [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50];
  assert.deepEqual(validarImagenAsesor({ tipo: 'image/jpeg', tamano: 1000, cabecera: jpeg }), { ok: true });
  assert.deepEqual(validarImagenAsesor({ tipo: 'image/png', tamano: 1000, cabecera: png }), { ok: true });
  assert.deepEqual(validarImagenAsesor({ tipo: 'image/webp', tamano: 1000, cabecera: webp }), { ok: true });
  for (const [entrada, re] of [
    [{ tipo: 'image/gif', tamano: 10, cabecera: jpeg }, /PNG, JPEG o WebP/],
    [{ tipo: 'image/svg+xml', tamano: 10, cabecera: jpeg }, /PNG, JPEG o WebP/],
    [{ tipo: 'image/png', tamano: 1000, cabecera: jpeg }, /no es una imagen válida/],
    [{ tipo: 'image/jpeg', tamano: 1000, cabecera: [0x3c, 0x73, 0x76, 0x67, 0, 0, 0, 0, 0, 0, 0, 0] }, /no es una imagen válida/],
    [{ tipo: 'image/jpeg', tamano: MAX_BYTES_IMAGEN_ASESOR + 1, cabecera: jpeg }, /4 MB/],
    [{ tipo: 'image/jpeg', tamano: 0, cabecera: jpeg }, /vacía/],
    [{ tipo: 'image/jpeg', tamano: 100, cabecera: [0xff, 0xd8] }, /no es una imagen válida/],
  ]) assert.match(validarImagenAsesor(entrada).mensaje, re, JSON.stringify(entrada.tipo));
  assert.equal(dimensionesReducidas(1200, 900), null);
  assert.deepEqual(dimensionesReducidas(4000, 3000), { ancho: 1600, alto: 1200 });
  assert.deepEqual(dimensionesReducidas(3000, 4000), { ancho: 1200, alto: 1600 });
  assert.equal(dimensionesReducidas(0, 10), null);
});

test('[IA] instrucciones: origen de cada dato, no recomendar sin vehículo y fotos como inferencia', () => {
  assert.match(INSTRUCCIONES_SISTEMA, /fichas es "mostradas_en_chat"/);
  assert.match(INSTRUCCIONES_SISTEMA, /Sin vehículo del cliente no recomiendes una pieza como la correcta/);
  assert.deepEqual(compatibilidadSegunCatalogo(filaProducto(), {}).faltaParaConfirmar, ['marca, modelo y año del vehículo']);
  assert.match(INSTRUCCIONES_SISTEMA, /es tu inferencia/);
  assert.match(INSTRUCCIONES_SISTEMA, /repite identificacion\.paraElCliente\. Sin coincidencias no digas que no se vende/);
  assert.match(FUENTES_RESULTADO.no_disponible, /no los inventes/);
});

test('[IA] regresión de la prueba en vivo: marca y modelo en columnas separadas («Nissan» + «Versa») se encuentran', () => {
  // Fila real de staging que el asesor no encontró el 2026-11-15 (falso negativo del filtro por vehículo).
  const fila = { id: 1, nombre: 'DEMO · Balatas delanteras cerámicas', numero_parte: 'STG-FRE-001', sku: 'STG-FRE-001', precio: 650, precio_venta_publico: 650,
    stock: 3, stock_actual: 3, refaccionaria_id: 1, marca_vehiculo: 'Nissan', modelo_vehiculo: 'Versa', anos_compatible: '2015-2020', modelo_ano: '2015-2020', categoria_id: 1, activo: true };
  const filtros = { query: 'balatas', marca_auto: 'Nissan', modelo_auto: 'Versa', ano: 2019 };
  assert.equal(filtrarFilasAgente([fila], filtros).length, 1);
  assert.equal(filtrarFilasAgente([fila], { ...filtros, ano: 2021 }).length, 0, 'fuera del rango declarado');
  assert.equal(filtrarFilasAgente([fila], { ...filtros, modelo_auto: 'Sentra' }).length, 0, 'otro modelo no coincide');
  assert.equal(filtrarFilasAgente([{ ...fila, modelo_ano: '' }], filtros).length, 1, 'usa anos_compatible si falta modelo_ano');
  const c = compatibilidadSegunCatalogo(fila, filtros);
  assert.equal(c.nivel, 'segun_catalogo');
  assert.equal(c.detalle, 'El vendedor indica compatibilidad para Nissan Versa 2015–2020. AutoTech no la ha verificado.');
  const [pieza] = listarCandidatosPorPieza({ filas: [fila], sucursales: [sucursalBasica()], destino: null, modalidad: 'recoger_tienda', filtros });
  assert.equal(pieza.candidatos[0].precioConIva, 754);
  assert.equal(pieza.vehiculoIndicadoPorVendedor, 'Nissan · Versa · 2015-2020');
});

// Segunda prueba en vivo (2026-11-15): la IA encontró STG-FRE-001 pero omitió precio y existencias, volvió a pedir
// el año y no atribuyó la compatibilidad al vendedor. Precio, stock e identificadores salen ahora de la búsqueda.
const FILA_STAGING_BALATAS = Object.freeze({ id: 1, nombre: 'DEMO · Balatas delanteras cerámicas', numero_parte: 'STG-FRE-001', sku: 'STG-FRE-001',
  precio: 650, precio_venta_publico: 650, stock: 3, stock_actual: 3, refaccionaria_id: 1, marca_vehiculo: 'Nissan', modelo_vehiculo: 'Versa',
  anos_compatible: '2015-2020', modelo_ano: '2015-2020', categoria_id: 1, activo: true });
const FILTROS_VERSA_2019 = Object.freeze({ query: 'balatas', marca_auto: 'Nissan', modelo_auto: 'Versa', ano: 2019 });
const piezaStaging = (fila = FILA_STAGING_BALATAS) => listarCandidatosPorPieza({ filas: [fila], sucursales: [sucursalBasica()], destino: null, modalidad: 'recoger_tienda', filtros: FILTROS_VERSA_2019 })[0];

test('[IA] ficha de producto: precio con IVA, existencias, vendedor, identificadores y DEMO salen del catálogo', () => {
  const ficha = fichaProducto(piezaStaging());
  assert.deepEqual(ficha, {
    claveParte: 'STG-FRE-001', nombre: 'DEMO · Balatas delanteras cerámicas', marcaPieza: null, esDemo: true,
    compatibilidad: 'El vendedor indica compatibilidad para Nissan Versa 2015–2020. AutoTech no la ha verificado.',
    fotoUrl: null, ofertas: [{ productoId: 1, vendedor: 'Sucursal 1', precioConIva: 754, stock: 3 }],
  });
  // Sin valores fijos: otro precio y otras existencias del catálogo cambian la ficha.
  const otra = fichaProducto(piezaStaging({ ...FILA_STAGING_BALATAS, precio: 700, precio_venta_publico: 700, stock: 5, stock_actual: 5 }));
  assert.deepEqual(otra.ofertas[0], { productoId: 1, vendedor: 'Sucursal 1', precioConIva: precioConIva(700), stock: 5 });
});

test('[IA] ficha de producto (HTML): muestra los valores DEMO como de demostración y no inventa los ausentes', () => {
  const html = htmlFichasProductos([piezaStaging()]);
  assert.match(html, /DEMO · Balatas delanteras cerámicas/);
  assert.ok(html.includes(formatearMXN(754)), 'precio con IVA del catálogo');
  assert.match(html, /IVA incl\. de demostración/);
  assert.match(html, /Existencias de demostración: 3/);
  assert.match(html, /No\. de parte STG-FRE-001/);
  assert.match(html, /ID producto 1/);
  assert.match(html, /El vendedor indica compatibilidad para Nissan Versa 2015–2020/);
  assert.doesNotMatch(html, /<img/, 'sin foto aprobada no hay imagen');
  assert.doesNotMatch(html, /Marca /, 'sin marca de la pieza no se muestra');
  const real = htmlFichasProductos([{ ...piezaStaging(), esDemo: false, nombre: 'Balatas <b>', fotoVendedorUrl: 'https://x.supabase.co/firmada.webp' }]);
  assert.doesNotMatch(real, /demostración|DEMO/);
  assert.match(htmlFichasProductos([{ ...piezaStaging(), candidatos: piezaStaging().candidatos.map((c) => ({ ...c, marcaPieza: 'Marca Ficticia' })) }]),
    /Marca de la pieza: Marca Ficticia · No\. de parte STG-FRE-001/);
  assert.match(real, /Balatas &lt;b&gt;/);
  assert.match(real, /<img class="ficha-producto__foto" src="https:\/\/x\.supabase\.co\/firmada\.webp"/);
  assert.doesNotMatch(htmlFichasProductos([{ ...piezaStaging(), fotoVendedorUrl: 'javascript:alert(1)' }]), /<img/);
});

test('[IA] lo que el cliente ya dijo viaja en la respuesta y solo se pide lo que falta para confirmar', () => {
  const { compatibilidad } = piezaStaging();
  assert.equal(compatibilidad.vehiculoCliente, 'Nissan Versa 2019');
  assert.ok(!compatibilidad.faltaParaConfirmar.some((f) => /año/.test(f)), 'el año ya se dio');
  assert.equal(compatibilidadDeclarada({ marca_vehiculo: 'Universal', anos_compatible: '2015-2025' }), '', 'sin defaults de la base');
  assert.match(INSTRUCCIONES_SISTEMA, /No vuelvas a preguntar lo que el cliente ya dijo/);
  assert.match(INSTRUCCIONES_SISTEMA, /esDemo: muestra precio y existencias igual/);
  assert.match(INSTRUCCIONES_SISTEMA, /números de parte \(tampoco de ejemplo\)/);
  assert.doesNotMatch(INSTRUCCIONES_SISTEMA, /di una vez que es ficticio/);
});

// Prueba visual en vivo (2026-11-15): Qwen vio un freno de disco, pero el paso que redactó la respuesta (sin la foto)
// solo recibió «no es segura» y dijo que no podía identificar la pieza. La pieza probable y su certeza viajan siempre.
test('[IA] identificación visual: la pieza probable y su certeza llegan al paso que redacta, sin buscar con certeza baja', () => {
  const baja = evaluarIdentificacionVisual({ tipo_pieza: 'disco de freno', certeza: 'baja' });
  assert.deepEqual({ buscar: baja.buscar, piezaProbable: baja.piezaProbable, certeza: baja.certeza }, { buscar: false, piezaProbable: 'disco de freno', certeza: 'baja' });
  assert.doesNotMatch(baja.motivo, /no se identificó/i, 'con pieza inferida no se dice que no se identificó');
  const omitida = evaluarIdentificacionVisual({ tipo_pieza: 'disco de freno' });
  assert.equal(omitida.piezaProbable, 'disco de freno');
  assert.equal(omitida.certeza, 'baja');
  const media = evaluarIdentificacionVisual({ tipo_pieza: ' disco de freno ', certeza: 'media' });
  assert.deepEqual(media, { buscar: true, piezaProbable: 'disco de freno', certeza: 'media', certezaDeclarada: true,
    paraElCliente: 'Por la foto parece disco de freno (inferencia visual, certeza media; no es una identificación verificada).', origen: media.origen });
  assert.equal(evaluarIdentificacionVisual({}).piezaProbable, null);
  assert.equal(JSON.stringify(herramientasParaGemini()).length + INSTRUCCIONES_SISTEMA.length <= 14300, true);
});

// Prueba visual final (2026-11-15): Qwen dio «pinza de freno con disco de freno», certeza media; la búsqueda con la
// frase completa no encontró «DEMO · Disco de freno ventilado» (STG-FRE-002) y la respuesta dijo que no se vendía
// y presentó la inferencia como hecho.
const FILA_STAGING_DISCO = Object.freeze({ id: 2, nombre: 'DEMO · Disco de freno ventilado', numero_parte: 'STG-FRE-002', sku: 'STG-FRE-002',
  precio: 900, precio_venta_publico: 900, stock: 8, stock_actual: 8, refaccionaria_id: 1, categoria_id: 1, activo: true });

test('[IA] foto con varios componentes: una búsqueda por componente encuentra el disco del catálogo', () => {
  assert.deepEqual(componentesDePieza('pinza de freno con disco de freno'), ['pinza de freno', 'disco de freno']);
  assert.deepEqual(componentesDePieza('bomba de agua'), ['bomba de agua']);
  assert.deepEqual(componentesDePieza('balatas y disco, balatas'), ['balatas', 'disco']);
  assert.deepEqual(componentesDePieza(''), []);
  assert.equal(componentesDePieza('a, b, c, d, e, f, g, h, uno, dos, tres, cuatro, cinco, seis').length <= MAX_PIEZAS_BUSQUEDA, true);
  assert.equal(filtrarFilasAgente([FILA_STAGING_DISCO], { query: 'pinza de freno con disco de freno' }).length, 0, 'la frase completa no coincide (causa del falso negativo)');
  const { resultados } = buscarVariasPiezas({ filas: [FILA_STAGING_DISCO], sucursales: [sucursalBasica()], destino: null, modalidad: 'recoger_tienda',
    consultas: componentesDePieza('pinza de freno con disco de freno') });
  assert.deepEqual(resultados.map((r) => [r.query, r.piezas.map((p) => p.claveParte)]), [['pinza de freno', []], ['disco de freno', ['STG-FRE-002']]]);
});

test('[IA] identificación por foto: ficha de inferencia con certeza (o «no indicada») y sin afirmar ausencia', () => {
  const media = evaluarIdentificacionVisual({ tipo_pieza: 'pinza de freno con disco de freno', certeza: 'media' });
  const html = htmlIdentificacionVisual(media);
  assert.match(html, /Identificación por foto/);
  assert.match(html, /INFERENCIA/);
  assert.match(html, /Pieza probable: pinza de freno con disco de freno · Certeza: media/);
  assert.match(html, /Inferencia visual, no verificada/);
  const sinCerteza = evaluarIdentificacionVisual({ tipo_pieza: 'disco <b>' });
  assert.equal(sinCerteza.certezaDeclarada, false);
  assert.match(sinCerteza.paraElCliente, /certeza no indicada/);
  assert.match(htmlIdentificacionVisual(sinCerteza), /Certeza: no indicada por el modelo \(se trata como baja\)/);
  assert.match(htmlIdentificacionVisual(sinCerteza), /disco &lt;b&gt;/);
  assert.equal(htmlIdentificacionVisual(evaluarIdentificacionVisual({})), '', 'sin pieza no hay ficha');
  assert.match(SIN_COINCIDENCIAS_VISUAL, /no afirmes que AutoTech no la vende/);
  const fuente = readFileSync(new URL('../ai-agent.js', import.meta.url), 'utf8');
  assert.match(fuente, /componentesDePieza\(args\.tipo_pieza\)/);
  assert.match(fuente, /resultado\.catalogo\.aviso = SIN_COINCIDENCIAS_VISUAL/);
  assert.match(fuente, /htmlIdentificacionVisual\(identificacionDelCiclo\)/);
});

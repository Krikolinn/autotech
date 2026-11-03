/* ============================================
   AUTOTECH PRO — línea base previa al bugfix
   Property 2: Preservation
   Toda coordenada de esta suite es [coordenadas simuladas].
   Solo observa entradas donde isBugCondition(input) = false.
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_EDAD_GPS_MS,
  agruparEnSubOrdenes,
  calcularResumenPedido,
  clasificarRespuestaTeselas,
  construirCatalogoOfertas,
  construirConfigTeselas,
  crearGestorUltimaSolicitud,
  normalizarEstablecimiento,
  normalizarSucursal,
  resolverModoGuardado,
  resolverOrigen,
  resolverVendedor,
  revalidarDestinos,
} from '../logistics-core.js';
import { gen, paraTodo } from './helpers/generadores.mjs';

const ETIQUETA_SIMULADA = '[coordenadas simuladas]';
const CASOS = 120;
const SEMILLA = 0x2a11ce;

const copiar = (valor) => JSON.parse(JSON.stringify(valor));

function generarEscenario(prng, indice) {
  const ahora = Date.UTC(2026, 0, 20, 12, 0, 0) + gen.entero(prng, 0, 86_400_000);
  const coordenadasGps = gen.coordenadaMonterrey(prng);
  const gps = {
    ...coordenadasGps,
    timestamp: ahora - gen.entero(prng, 0, MAX_EDAD_GPS_MS),
    // Se incluye para asegurar que la propiedad no confunda un fix válido con el fallback.
    // Property 2 no observa precisionM todavía: el código actual la pierde y ese defecto no se congela.
    precisionM: gen.entero(prng, 1, 250),
  };

  const cantidad = gen.entero(prng, 1, 4);
  const direcciones = Array.from({ length: cantidad }, (_, posicion) => {
    const coordenadas = gen.coordenadaMonterrey(prng);
    return {
      evidencia: ETIQUETA_SIMULADA,
      id: indice * 10 + posicion + 1,
      alias: `${ETIQUETA_SIMULADA} Dirección explícita ${posicion + 1}`,
      latitud: coordenadas.lat,
      longitud: coordenadas.lng,
    };
  });

  const sucursales = Array.from({ length: cantidad }, (_, posicion) => {
    const coordenadas = gen.coordenadaMonterrey(prng);
    return {
      evidencia: ETIQUETA_SIMULADA,
      id: posicion + 1,
      nombre_comercial: `${ETIQUETA_SIMULADA} Sucursal ${posicion + 1}`,
      direccion_base: `${ETIQUETA_SIMULADA} Domicilio comercial ${posicion + 1}`,
      latitud: coordenadas.lat,
      longitud: coordenadas.lng,
      activa: true,
    };
  });

  const productos = sucursales.map((sucursal, posicion) => ({
    evidencia: ETIQUETA_SIMULADA,
    id: indice * 100 + posicion + 101,
    refaccionaria_id: sucursal.id,
    sku: `SIM-${indice}-${posicion}`,
    numero_parte: `SIM-${indice}-${posicion}`,
    nombre: `${ETIQUETA_SIMULADA} Producto ${posicion + 1}`,
    precio: gen.entero(prng, 5_000, 100_000) / 100,
    precio_venta_publico: gen.entero(prng, 5_000, 100_000) / 100,
    stock: gen.entero(prng, 1, 50),
    stock_actual: gen.entero(prng, 1, 50),
    activo: true,
  }));

  const establecimientos = Array.from({ length: cantidad }, (_, posicion) => {
    const coordenadas = gen.coordenadaMonterrey(prng);
    return {
      evidencia: ETIQUETA_SIMULADA,
      id: 5_000 + indice * 10 + posicion,
      tipo: gen.elegir(prng, ['taller_mecanico', 'electrico_automotriz', 'vulcanizadora', 'grua']),
      nombre: `${ETIQUETA_SIMULADA} Establecimiento ${posicion + 1}`,
      direccion: `${ETIQUETA_SIMULADA} Domicilio de servicio ${posicion + 1}`,
      latitud: coordenadas.lat,
      longitud: coordenadas.lng,
      activo: true,
      verificado: true,
    };
  });

  return {
    evidencia: ETIQUETA_SIMULADA,
    isBugCondition: false,
    ahora,
    gps,
    direcciones,
    sucursales,
    productos,
    establecimientos,
    estadoTeselas: gen.elegir(prng, [200, 401, 403, 429, 503, null]),
    configMapTiler: {
      proveedor: 'maptiler',
      claveApi: `${ETIQUETA_SIMULADA}-clave-${indice}`,
      estilo: gen.elegir(prng, ['dataviz-dark', 'streets-v2']),
      tamanoTesela: gen.elegir(prng, [256, 512]),
      zoomMinimo: 1,
      zoomMaximo: 20,
    },
  };
}

function camposIndependientesDelCatalogo(ofertas, sucursales) {
  return ofertas
    .map((oferta) => ({
      productoId: oferta.productoId,
      claveParte: oferta.claveParte,
      precio: oferta.precio,
      stock: oferta.stock,
      refaccionariaId: oferta.refaccionariaId,
      sucursalNombre: oferta.sucursalNombre,
      vendedor: resolverVendedor(oferta.refaccionariaId, sucursales),
    }))
    .sort((a, b) => a.productoId - b.productoId);
}

function afirmarOrigenGpsValido(escenario) {
  const origen = resolverOrigen({
    modo: 'gps',
    gps: escenario.gps,
    // Una dirección disponible no debe desplazar un GPS válido.
    direccionActiva: escenario.direcciones.at(-1),
    ahora: escenario.ahora,
  });
  assert.equal(escenario.isBugCondition, false);
  assert.deepEqual(
    { lat: origen.lat, lng: origen.lng, fuente: origen.fuente, motivo: origen.motivo },
    { lat: escenario.gps.lat, lng: escenario.gps.lng, fuente: 'gps', motivo: null },
  );
  // No se afirma la ausencia ni el valor de precisionM: hacerlo congelaría la pérdida actual.
  return origen;
}

function afirmarDireccionesExplicitas(escenario) {
  return escenario.direcciones.map((direccion, indice) => {
    const otraDireccion = escenario.direcciones[(indice + 1) % escenario.direcciones.length];
    const modo = `dir:${direccion.id}`;
    const origen = resolverOrigen({
      modo,
      direccionSeleccionada: direccion,
      direccionActiva: otraDireccion,
      ahora: escenario.ahora,
    });
    assert.deepEqual(
      { lat: origen.lat, lng: origen.lng, fuente: origen.fuente, etiqueta: origen.etiqueta, motivo: origen.motivo },
      {
        lat: direccion.latitud,
        lng: direccion.longitud,
        fuente: 'direccion',
        etiqueta: direccion.alias,
        motivo: null,
      },
      `${ETIQUETA_SIMULADA} ${modo} no conservó exclusivamente la fila elegida`,
    );
    assert.deepEqual(resolverModoGuardado(modo, escenario.direcciones), { modo, recuperado: true });
    return origen;
  });
}

function afirmarCatalogoYRecogida(escenario, origenesExplicitos) {
  const observaciones = origenesExplicitos.map((origen) => camposIndependientesDelCatalogo(
    construirCatalogoOfertas(escenario.productos, escenario.sucursales, origen, 'barato'),
    escenario.sucursales,
  ));
  const lineaBase = observaciones[0];
  for (const observacion of observaciones) assert.deepEqual(observacion, lineaBase);

  const esperados = escenario.productos
    .map((producto) => {
      const sucursal = escenario.sucursales.find((fila) => fila.id === producto.refaccionaria_id);
      return {
        productoId: producto.id,
        claveParte: producto.numero_parte,
        precio: producto.precio_venta_publico,
        stock: producto.stock_actual,
        refaccionariaId: producto.refaccionaria_id,
        sucursalNombre: sucursal.nombre_comercial,
        vendedor: {
          estado: 'identificado',
          id: producto.refaccionaria_id,
          nombre: sucursal.nombre_comercial,
          direccion: sucursal.direccion_base,
          tieneCoordenadas: true,
          motivo: null,
        },
      };
    })
    .sort((a, b) => a.productoId - b.productoId);
  assert.deepEqual(lineaBase, esperados);

  const ofertasRecoger = construirCatalogoOfertas(
    escenario.productos,
    escenario.sucursales,
    origenesExplicitos[0],
    'recoger',
  );
  assert.ok(ofertasRecoger.length > 0);
  assert.ok(ofertasRecoger.every((oferta) => oferta.costoEnvio === 0));

  const items = escenario.productos.map((producto) => ({
    id: producto.id,
    nombre: producto.nombre,
    precio: producto.precio_venta_publico,
    cantidad: 1,
    refaccionariaId: producto.refaccionaria_id,
    destino: { tipo: 'recoger_tienda', etiqueta: `${ETIQUETA_SIMULADA} Recoger` },
  }));
  const subOrdenes = agruparEnSubOrdenes(items, { sucursales: escenario.sucursales });
  assert.ok(subOrdenes.every((orden) => orden.costoEnvio === 0));
  const resumen = calcularResumenPedido(subOrdenes, []);
  assert.equal(resumen.subtotalEnvios, 0);
  assert.equal(resumen.listoParaPagar, true);
}

function afirmarCoordenadasComerciales(escenario) {
  for (const fila of escenario.sucursales) {
    const normalizada = normalizarSucursal(fila);
    assert.deepEqual(
      { entidad: normalizada.entidad, id: normalizada.id, nombre: normalizada.nombre, lat: normalizada.lat, lng: normalizada.lng },
      { entidad: 'refaccionaria', id: fila.id, nombre: fila.nombre_comercial, lat: fila.latitud, lng: fila.longitud },
    );
  }
  for (const fila of escenario.establecimientos) {
    const normalizado = normalizarEstablecimiento(fila);
    assert.deepEqual(
      { entidad: normalizado.entidad, id: normalizado.id, nombre: normalizado.nombre, lat: normalizado.lat, lng: normalizado.lng },
      { entidad: 'establecimiento', id: fila.id, nombre: fila.nombre, lat: fila.latitud, lng: fila.longitud },
    );
  }
}

function afirmarIndependenciaMapTiler(escenario, origenesExplicitos) {
  const configuracionInicial = construirConfigTeselas(escenario.configMapTiler);
  const diagnosticoInicial = clasificarRespuestaTeselas(escenario.estadoTeselas);
  assert.equal(configuracionInicial.disponible, true);
  assert.match(configuracionInicial.atribucion, /MapTiler/);

  for (const origen of origenesExplicitos) {
    assert.ok(['gps', 'direccion'].includes(origen.fuente));
    assert.deepEqual(construirConfigTeselas(escenario.configMapTiler), configuracionInicial);
    assert.deepEqual(clasificarRespuestaTeselas(escenario.estadoTeselas), diagnosticoInicial);
  }
}

function afirmarAislamientoDeSesion(escenario) {
  const seleccionada = escenario.direcciones[0];
  const destinoPersistido = {
    tipo: 'direccion_guardada',
    direccionId: seleccionada.id,
    etiqueta: seleccionada.alias,
    ...gen.coordenadaMonterrey(() => 0.75),
  };
  const items = [{
    id: escenario.productos[0].id,
    nombre: escenario.productos[0].nombre,
    precio: escenario.productos[0].precio_venta_publico,
    cantidad: 1,
    refaccionariaId: escenario.productos[0].refaccionaria_id,
    destino: destinoPersistido,
  }];
  const entradaOriginal = copiar(items);

  const mismaSesion = revalidarDestinos({ items, direcciones: escenario.direcciones });
  assert.deepEqual(
    { lat: mismaSesion.items[0].destino.lat, lng: mismaSesion.items[0].destino.lng, invalido: mismaSesion.items[0].destino.invalido },
    { lat: seleccionada.latitud, lng: seleccionada.longitud, invalido: undefined },
  );

  const otraSesion = escenario.direcciones.map((direccion) => ({ ...direccion, id: direccion.id + 100_000 }));
  const aislado = revalidarDestinos({ items, direcciones: otraSesion }).items[0].destino;
  assert.equal(aislado.invalido, true);
  assert.equal(Object.hasOwn(aislado, 'lat'), false);
  assert.equal(Object.hasOwn(aislado, 'lng'), false);
  assert.deepEqual(items, entradaOriginal, 'la revalidación por sesión mutó la entrada');
}

function afirmarUltimaSolicitudGana(prng) {
  const gestor = crearGestorUltimaSolicitud();
  const tokens = Array.from({ length: gen.entero(prng, 2, 8) }, () => gestor.iniciar());
  assert.deepEqual(tokens.map((token) => gestor.esVigente(token)), tokens.map((_, indice) => indice === tokens.length - 1));
  const ultima = tokens.at(-1);
  gestor.invalidar();
  assert.equal(gestor.esVigente(ultima), false);
  const siguiente = gestor.iniciar();
  assert.equal(gestor.esVigente(siguiente), true);
}

// **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.8**
test(`${ETIQUETA_SIMULADA} Property 2: Preservation — orígenes explícitos y flujos independientes de ubicación`, () => {
  paraTodo(
    `${ETIQUETA_SIMULADA} Property 2: Preservation — línea base previa al arreglo`,
    generarEscenario,
    (escenario) => {
      assert.equal(escenario.evidencia, ETIQUETA_SIMULADA);
      assert.equal(escenario.isBugCondition, false);
      const origenGps = afirmarOrigenGpsValido(escenario);
      const origenesDireccion = afirmarDireccionesExplicitas(escenario);
      const origenesExplicitos = [origenGps, ...origenesDireccion];
      afirmarCatalogoYRecogida(escenario, origenesExplicitos);
      afirmarCoordenadasComerciales(escenario);
      afirmarIndependenciaMapTiler(escenario, origenesExplicitos);
      afirmarAislamientoDeSesion(escenario);
      afirmarUltimaSolicitudGana(() => (escenario.ahora % 10_000) / 10_000);
    },
    { casos: CASOS, semilla: SEMILLA },
  );
});

// **Validates: Requirements 3.1, 3.2, 3.4**
test(`${ETIQUETA_SIMULADA} ejemplo de borde: GPS vigente y dirección explícita conservan el punto; recoger cobra $0`, () => {
  const ahora = Date.UTC(2026, 0, 20, 12, 0, 0);
  const gps = { lat: 25.68, lng: -100.31, timestamp: ahora - MAX_EDAD_GPS_MS, precisionM: 34 };
  const direccion = {
    id: 77,
    alias: `${ETIQUETA_SIMULADA} Casa elegida`,
    latitud: 25.7,
    longitud: -100.28,
  };
  const origenGps = resolverOrigen({ modo: 'gps', gps, ahora });
  const origenDireccion = resolverOrigen({ modo: 'dir:77', direccionSeleccionada: direccion, ahora });
  assert.deepEqual({ lat: origenGps.lat, lng: origenGps.lng, fuente: origenGps.fuente }, { lat: gps.lat, lng: gps.lng, fuente: 'gps' });
  assert.deepEqual(
    { lat: origenDireccion.lat, lng: origenDireccion.lng, fuente: origenDireccion.fuente },
    { lat: direccion.latitud, lng: direccion.longitud, fuente: 'direccion' },
  );
  assert.equal(resolverModoGuardado('dir:77', [direccion]).modo, 'dir:77');
  assert.equal(
    calcularResumenPedido([{
      clave: 'recoger|1',
      items: [{ id: 1 }],
      subtotalProductos: 500,
      costoEnvio: 0,
    }], []).subtotalEnvios,
    0,
  );
});

// **Validates: Requirements 3.5, 3.6, 3.8**
test(`${ETIQUETA_SIMULADA} ejemplo: MapTiler, coordenadas comerciales, sesión y concurrencia permanecen aislados`, () => {
  const punto = { latitud: 25.7485, longitud: -100.3015 };
  const sucursal = normalizarSucursal({
    id: 2,
    nombre_comercial: `${ETIQUETA_SIMULADA} Sucursal comercial`,
    ...punto,
    activa: true,
  });
  const origen = resolverOrigen({
    modo: 'dir:9',
    direccionSeleccionada: { id: 9, alias: `${ETIQUETA_SIMULADA} Elegida`, ...punto },
  });
  const diagnosticoMapa = clasificarRespuestaTeselas(403);
  assert.deepEqual({ lat: sucursal.lat, lng: sucursal.lng }, { lat: punto.latitud, lng: punto.longitud });
  assert.deepEqual({ lat: origen.lat, lng: origen.lng, fuente: origen.fuente }, { lat: punto.latitud, lng: punto.longitud, fuente: 'direccion' });
  assert.equal(diagnosticoMapa.tipo, 'clave_o_origen_rechazados');
  assert.equal(origen.fuente, 'direccion', 'un fallo de MapTiler cambió el origen explícito');

  const gestor = crearGestorUltimaSolicitud();
  const antigua = gestor.iniciar();
  const reciente = gestor.iniciar();
  assert.equal(gestor.esVigente(antigua), false);
  assert.equal(gestor.esVigente(reciente), true);

  const destinoDeOtraSesion = revalidarDestinos({
    items: [{
      id: 1,
      destino: { tipo: 'direccion_guardada', direccionId: 9, etiqueta: `${ETIQUETA_SIMULADA} Ajena`, lat: 25.7, lng: -100.3 },
    }],
    direcciones: [{ id: 10, alias: `${ETIQUETA_SIMULADA} Otra cuenta`, ...punto }],
  }).items[0].destino;
  assert.equal(destinoDeOtraSesion.invalido, true);
  assert.equal(Object.hasOwn(destinoDeOtraSesion, 'lat'), false);
  assert.equal(Object.hasOwn(destinoDeOtraSesion, 'lng'), false);
});

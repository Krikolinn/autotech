/* ============================================
   AUTOTECH PRO — tests/helpers/generadores.mjs
   Helper de pruebas de la Fase 4 (solo node:*, sin dependencias npm)
   ============================================
   - crearPRNG: mulberry32 con semilla fija.
   - paraTodo: ejecuta una propiedad sobre N casos y, si falla, reporta la
     semilla, el índice del caso y la entrada en JSON.
   - gen: generadores con la forma de las filas reales de la base.
   - decodificar: inverso de las 5 entidades de escapeHTML.
   - analizarFuenteJS / analizarHTML: lectura léxica mínima de los fuentes
     para las pruebas estáticas (IDs, contratos y pureza del núcleo).
   ============================================ */

// ── PRNG CON SEMILLA FIJA ──────────────────

/**
 * Generador pseudoaleatorio mulberry32.
 * @param {number} semilla Entero de 32 bits.
 * @returns {() => number} Función que devuelve números en [0, 1).
 */
export function crearPRNG(semilla) {
  let estado = semilla >>> 0;
  return function siguiente() {
    estado = (estado + 0x6d2b79f5) >>> 0;
    let t = estado;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Semilla propia de cada caso, para reproducir un caso aislado con crearPRNG. */
function semillaDelCaso(semilla, indice) {
  let h = ((semilla >>> 0) ^ Math.imul(indice + 1, 0x9e3779b9)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** JSON legible de una entrada, incluidos undefined, NaN, ±Infinity y -0. */
function serializar(valor) {
  try {
    return JSON.stringify(valor, (_clave, v) => {
      if (v === undefined) return '[undefined]';
      if (typeof v === 'number' && !Number.isFinite(v)) return `[${v}]`;
      if (Object.is(v, -0)) return '[-0]';
      if (typeof v === 'bigint') return `[${v}n]`;
      if (typeof v === 'function') return `[function ${v.name}]`;
      if (typeof v === 'symbol') return `[${String(v)}]`;
      return v;
    });
  } catch {
    return String(valor);
  }
}

// ── PROPIEDADES ────────────────────────────

/**
 * Verifica una propiedad sobre `casos` entradas pseudoaleatorias.
 * Cada caso usa su propio PRNG derivado de (semilla, índice).
 * @param {string} nombre Nombre de la propiedad (aparece en el error).
 * @param {(prng: () => number, indice: number) => unknown} generar Construye la entrada del caso.
 * @param {(entrada: any, indice: number) => unknown} verificar Lanza (p. ej. con node:assert) o devuelve false si la propiedad no se cumple.
 * @param {{ casos?: number, semilla?: number }} [opciones]
 * @returns {number} Número de casos verificados.
 * @throws {Error} Con el nombre, la semilla, el índice del caso y la entrada en JSON.
 */
export function paraTodo(nombre, generar, verificar, { casos = 200, semilla = 0x5eed } = {}) {
  for (let indice = 0; indice < casos; indice++) {
    const semillaCaso = semillaDelCaso(semilla, indice);
    let entrada;
    try {
      entrada = generar(crearPRNG(semillaCaso), indice);
      if (verificar(entrada, indice) === false) throw new Error('la verificación devolvió false');
    } catch (error) {
      throw new Error(
        `Propiedad "${nombre}" falló en el caso de índice ${indice} (de ${casos}); ` +
          `semilla 0x${(semilla >>> 0).toString(16)}, semilla del caso 0x${semillaCaso.toString(16)}.\n` +
          `Entrada: ${serializar(entrada)}\n` +
          `Motivo: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }
  return casos;
}

// ── DATOS DE MUESTRA ───────────────────────

const ALFABETO_BASE = Object.freeze([
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.,',
  ' ', ' ', 'á', 'é', 'í', 'ó', 'ú', 'ñ', 'ü', 'Á', 'É', 'Í', 'Ó', 'Ú', 'Ñ', '¿', '¡',
]);
const ALFABETO_ESPECIAL = Object.freeze([
  '&', '<', '>', '"', "'", '\\', '/', '=', ';', '(', ')', '{', '}', '`', '$', '#', '%', '\n', '\t', '\u00a0',
  '🚗', '🔧', '⭐', '🛻', '📍', '&amp;', '&lt;', '&#39;', '&quot;', '</script>', '${x}', 'javascript:',
]);
const PARTES_BASE = Object.freeze([
  'BAL-001-CER', 'BAT-LTH-500', 'BUJ-NGK-7092', 'FIL-003-ACE', 'AMO-002-TRS',
  'ROT-008-VEN', 'SEN-010-OXI', 'EMB-006-KIT', 'ALT-007-90A', 'BOM-005-GAS',
]);
const NOMBRES_PIEZA = Object.freeze([
  'Balatas Delanteras Cerámicas', 'Batería 12V 45Ah', 'Bujías Iridium (Set 4)',
  'Filtro de Aceite "Premium"', 'Amortiguadores <Traseros>', "Rotores O'Brien & Co",
]);
const MARCAS_VEHICULO = Object.freeze([
  'Nissan Versa', 'nissan Sentra', 'NISSAN  March', 'Chevrolet Aveo', '  chevrolet Spark ', 'Ford Focus',
  'Toyota Corolla', 'Volkswagen Jetta', 'Mercedes-Benz Clase A', 'Citroën C3', 'Universal', '', '   ', null,
]);
const NOMBRES_SUCURSAL = Object.freeze([
  'AutoTech Central Monterrey', 'Refaccionaria Express del Norte', 'Mayorista de Autopartes Oriente',
  'Refacciones "La Única" & Cía', "Autopartes <O'Brien>",
]);
const SUFIJOS_SUCURSAL = Object.freeze(['', 'N', 'O', 'S', 'P']);
const TIPOS_ESTABLECIMIENTO = Object.freeze(['taller_mecanico', 'electrico_automotriz', 'vulcanizadora', 'grua']);
const NOMBRES_ESTABLECIMIENTO = Object.freeze([
  'Taller y Auxilio Mecánico "El Maestro"', 'Grúas Económicas del Norte', 'Titán 24/7',
  'Vulcanizadora <La 24> & Hijos', "Eléctrico Automotriz D'Ramírez",
]);
const ESPECIALIDADES = Object.freeze([
  'Diagnóstico con Escáner a Domicilio, Motor', 'Sistema eléctrico, Alternadores',
  'Desponchado y balanceo', 'Plataforma y arrastre', '',
]);
const ALIAS_DIRECCION = Object.freeze(['Casa', 'Oficina', 'Taller de mi compadre', 'Mecánico de confianza', "Casa de <mamá> & 'papá'"]);
const TIPOS_SERVICIO = Object.freeze(['grua', 'diagnostico_movil', 'vulcanizadora_movil']);
const REFERENCIA_MONTERREY = Object.freeze({ lat: 25.6714, lng: -100.309 });
const IMAGEN_PIEZA = 'https://images.unsplash.com/photo-1486006920555-c77dce18193b?w=200';
const USUARIO_PRUEBA = '00000000-0000-4000-8000-000000000001';

const redondear = (valor, decimales) => Number(valor.toFixed(decimales));
const fechaISO = (prng) => new Date(Date.UTC(2026, 9, 1) + gen.entero(prng, 0, 30 * 86400) * 1000).toISOString();

// ── GENERADORES ────────────────────────────

/**
 * Generadores deterministas: todos reciben el PRNG como primer argumento.
 * Las filas usan los nombres de columna de la base (productos, refaccionarias,
 * establecimientos_servicio, direcciones_clientes) y los objetos del carrito
 * siguen los modelos de datos JS de design.md.
 */
export const gen = {
  /** Entero uniforme en [min, max]. */
  entero(prng, min, max) {
    if (!Number.isInteger(min) || !Number.isInteger(max) || min > max) {
      throw new RangeError(`gen.entero: rango inválido [${min}, ${max}]`);
    }
    return min + Math.floor(prng() * (max - min + 1));
  },

  /** Decimal uniforme en [min, max). */
  decimal(prng, min, max) {
    return min + prng() * (max - min);
  },

  /** true con la probabilidad indicada. */
  booleano(prng, probabilidad = 0.5) {
    return prng() < probabilidad;
  },

  /** Un elemento de la lista. */
  elegir(prng, lista) {
    if (!lista || lista.length === 0) throw new RangeError('gen.elegir: lista vacía');
    return lista[Math.floor(prng() * lista.length)];
  },

  /** Copia barajada de la lista (Fisher–Yates); no muta la entrada. */
  barajar(prng, lista) {
    const copia = [...lista];
    for (let k = copia.length - 1; k > 0; k--) {
      const j = Math.floor(prng() * (k + 1));
      [copia[k], copia[j]] = [copia[j], copia[k]];
    }
    return copia;
  },

  /**
   * Texto de 0 a `max` símbolos. Con `especiales` incluye & < > " ' \, emoji,
   * entidades ya escritas (&amp;…), espacios raros y saltos de línea; siempre incluye tildes y espacios.
   */
  texto(prng, { max = 40, especiales = true } = {}) {
    const longitud = gen.entero(prng, 0, max);
    let salida = '';
    for (let k = 0; k < longitud; k++) {
      salida += gen.elegir(prng, especiales && prng() < 0.35 ? ALFABETO_ESPECIAL : ALFABETO_BASE);
    }
    return salida;
  },

  /** Coordenada válida en todo el globo, con los extremos ±90 / ±180 en ~10% de los casos. */
  coordenada(prng) {
    if (gen.booleano(prng, 0.1)) {
      return { lat: gen.elegir(prng, [-90, 0, 90]), lng: gen.elegir(prng, [-180, 0, 180]) };
    }
    return { lat: redondear(gen.decimal(prng, -90, 90), 6), lng: redondear(gen.decimal(prng, -180, 180), 6) };
  },

  /** Coordenada con al menos un componente no finito (NaN, ±Infinity) o fuera de rango. */
  coordenadaInvalida(prng) {
    const valida = gen.coordenada(prng);
    const noFinito = () => gen.elegir(prng, [NaN, Infinity, -Infinity]);
    const signo = () => gen.elegir(prng, [1, -1]);
    switch (gen.entero(prng, 0, 5)) {
      case 0: return { lat: noFinito(), lng: valida.lng };
      case 1: return { lat: valida.lat, lng: noFinito() };
      case 2: return { lat: signo() * redondear(gen.decimal(prng, 90.0001, 1000), 4), lng: valida.lng };
      case 3: return { lat: valida.lat, lng: signo() * redondear(gen.decimal(prng, 180.0001, 1000), 4) };
      case 4: return { lat: noFinito(), lng: noFinito() };
      default: return { lat: signo() * 90.000001, lng: signo() * 180.000001 };
    }
  },

  /** Coordenada a ±0.3° de Monterrey Centro (25.6714, −100.3090), para distancias realistas. */
  coordenadaMonterrey(prng) {
    return {
      lat: redondear(REFERENCIA_MONTERREY.lat + gen.decimal(prng, -0.3, 0.3), 6),
      lng: redondear(REFERENCIA_MONTERREY.lng + gen.decimal(prng, -0.3, 0.3), 6),
    };
  },

  /** Distancia en km ≥ 0: cero, cortas, en torno a los 5 km incluidos, en la frontera del redondeo y largas. */
  km(prng) {
    switch (gen.entero(prng, 0, 5)) {
      case 0: return 0;
      case 1: return redondear(gen.decimal(prng, 0, 5), 3);
      case 2: return gen.elegir(prng, [0.04, 0.05, 4.94, 4.95, 4.96, 5, 5.04, 5.05, 5.06]);
      case 3: return redondear(gen.entero(prng, 0, 600) / 10 + 0.05, 2);
      case 4: return redondear(gen.decimal(prng, 5, 60), 3);
      default: return redondear(gen.decimal(prng, 60, 1500), 3);
    }
  },

  /**
   * Lista de 1 a 4 Sucursales activas (filas de `refaccionarias`) con ids distintos del 1 al 8.
   * ~12% sin coordenadas y ~15% con las mismas coordenadas que otra (empates de distancia).
   */
  sucursales(prng) {
    const ids = gen.barajar(prng, [1, 2, 3, 4, 5, 6, 7, 8]).slice(0, gen.entero(prng, 1, 4));
    const lista = [];
    for (const id of ids) {
      const r = prng();
      let coordenadas;
      if (r < 0.12) {
        coordenadas = { lat: null, lng: null };
      } else if (r < 0.27 && lista.length > 0) {
        const otra = gen.elegir(prng, lista);
        coordenadas = { lat: otra.latitud, lng: otra.longitud };
      } else {
        coordenadas = gen.coordenadaMonterrey(prng);
      }
      lista.push({
        id,
        nombre_comercial: `${gen.elegir(prng, NOMBRES_SUCURSAL)} ${id}`,
        direccion_base: `Av. Constitución ${gen.entero(prng, 100, 9999)}, Monterrey, NL`,
        latitud: coordenadas.lat,
        longitud: coordenadas.lng,
        telefono: `81${gen.entero(prng, 10000000, 99999999)}`,
        activa: true,
        horario_atencion: gen.booleano(prng, 0.2)
          ? null
          : gen.elegir(prng, ['Lun-Sáb 8:00-20:00', 'Abierto 24 Horas', 'Lun-Dom 7:00-22:00']),
        abierto_24h: gen.booleano(prng, 0.3),
        calificacion_promedio: gen.entero(prng, 0, 500) / 100,
        total_resenas: gen.entero(prng, 0, 60),
      });
    }
    return lista;
  },

  /**
   * De 1 a 25 filas de `productos` con ids distintos. Las Clave_Parte se repiten entre
   * Sucursales (sku con sufijo por sucursal); ~30% con Stock_Efectivo 0; ~10% de una
   * Sucursal fuera de la lista; ~10% con activo = false; variantes de numero_parte
   * (minúsculas, espacios, vacío), pares stock/stock_actual y precio/precio_venta_publico
   * desincronizados y empates de precio dentro de una misma pieza.
   */
  filasProducto(prng, sucursales = []) {
    const cantidad = gen.entero(prng, 1, 25);
    const partes = gen.barajar(prng, PARTES_BASE).slice(0, gen.entero(prng, 1, 8));
    const idsSucursal = sucursales.map((sucursal) => sucursal.id);
    const idsProducto = gen.barajar(prng, Array.from({ length: cantidad }, (_, k) => 101 + k));
    const preciosPorParte = new Map();
    const filas = [];
    for (const id of idsProducto) {
      const base = gen.elegir(prng, partes);
      const refaccionariaId = idsSucursal.length > 0 && prng() >= 0.1 ? gen.elegir(prng, idsSucursal) : gen.entero(prng, 90, 99);
      const sufijo = SUFIJOS_SUCURSAL[refaccionariaId % SUFIJOS_SUCURSAL.length];

      const rn = prng();
      let numeroParte;
      if (rn < 0.7) numeroParte = base;
      else if (rn < 0.8) numeroParte = `  ${base.toLowerCase()} `;
      else if (rn < 0.9) numeroParte = base.charAt(0) + base.slice(1).toLowerCase();
      else numeroParte = gen.elegir(prng, ['', '   ', null]);

      const stock = gen.booleano(prng, 0.3) ? 0 : gen.entero(prng, 1, 60);
      const rs = prng();
      const columnasStock = rs < 0.8
        ? { stock, stock_actual: stock }
        : rs < 0.9
          ? { stock, stock_actual: null }
          : { stock: gen.entero(prng, 0, 60), stock_actual: stock };

      const precio = preciosPorParte.has(base) && gen.booleano(prng, 0.25)
        ? preciosPorParte.get(base)
        : gen.entero(prng, 5000, 500000) / 100;
      preciosPorParte.set(base, precio);
      const rp = prng();
      const columnasPrecio = rp < 0.8
        ? { precio, precio_venta_publico: precio }
        : rp < 0.9
          ? { precio, precio_venta_publico: gen.elegir(prng, [0, null]) }
          : { precio: gen.entero(prng, 5000, 500000) / 100, precio_venta_publico: precio };

      const fila = {
        id,
        refaccionaria_id: refaccionariaId,
        sku: sufijo ? `${base}-${sufijo}` : base,
        numero_parte: numeroParte,
        nombre: `${gen.elegir(prng, NOMBRES_PIEZA)} ${base}`,
        categoria_id: gen.entero(prng, 1, 5),
        marca_vehiculo: gen.elegir(prng, MARCAS_VEHICULO),
        modelo_ano: '2015-2023',
        ...columnasPrecio,
        ...columnasStock,
        imagen_url: gen.booleano(prng, 0.2) ? null : IMAGEN_PIEZA,
      };
      const ra = prng();
      if (ra < 0.1) fila.activo = false;
      else if (ra < 0.95) fila.activo = true;
      filas.push(fila);
    }
    return filas;
  },

  /**
   * Una fila de `establecimientos_servicio`. ~5% con un tipo desconocido ('otro'), ~10% sin
   * coordenadas, ~15% inactiva; `verificado` true, false o ausente (columna previa a la migración);
   * algunas columnas opcionales ausentes. Las tarifas siempre son números ≥ 0 con 2 decimales.
   */
  establecimiento(prng, { id = gen.entero(prng, 1, 9999) } = {}) {
    const coordenadas = gen.booleano(prng, 0.1) ? { lat: null, lng: null } : gen.coordenadaMonterrey(prng);
    const fila = {
      id,
      propietario_id: null,
      tipo: gen.booleano(prng, 0.05) ? 'otro' : gen.elegir(prng, TIPOS_ESTABLECIMIENTO),
      nombre: gen.elegir(prng, NOMBRES_ESTABLECIMIENTO),
      especialidades: gen.elegir(prng, ESPECIALIDADES),
      direccion: `Av. Eloy Cavazos ${gen.entero(prng, 100, 9999)}, Guadalupe, NL`,
      latitud: coordenadas.lat,
      longitud: coordenadas.lng,
      telefono: gen.booleano(prng)
        ? `81${gen.entero(prng, 10000000, 99999999)}`
        : `(81) ${gen.entero(prng, 1000, 9999)}-${gen.entero(prng, 1000, 9999)}`,
      horario_atencion: gen.elegir(prng, ['Abierto 24 Horas', 'Lun-Sáb 9:00-19:00', null]),
      abierto_24h: gen.booleano(prng, 0.4),
      servicio_a_domicilio_auxilio: gen.booleano(prng, 0.5),
      recibe_piezas_autotech: gen.booleano(prng, 0.4),
      tarifa_base_servicio: gen.entero(prng, 0, 80000) / 100,
      costo_por_km: gen.entero(prng, 0, 4000) / 100,
      calificacion_promedio: gen.entero(prng, 0, 500) / 100,
      total_resenas: gen.entero(prng, 0, 60),
      activo: !gen.booleano(prng, 0.15),
      created_at: fechaISO(prng),
    };
    const rv = prng();
    if (rv < 0.45) fila.verificado = true;
    else if (rv < 0.6) fila.verificado = false;
    for (const opcional of ['horario_atencion', 'abierto_24h', 'servicio_a_domicilio_auxilio', 'recibe_piezas_autotech', 'calificacion_promedio', 'total_resenas', 'especialidades']) {
      if (gen.booleano(prng, 0.1)) delete fila[opcional];
    }
    return fila;
  },

  /** Una fila de `direcciones_clientes`; ~20% sin coordenadas. */
  direccion(prng, { id = gen.entero(prng, 1, 9999) } = {}) {
    const coordenadas = gen.booleano(prng, 0.2) ? { lat: null, lng: null } : gen.coordenadaMonterrey(prng);
    return {
      id,
      user_id: USUARIO_PRUEBA,
      alias: gen.elegir(prng, ALIAS_DIRECCION),
      direccion_completa: `Calle ${gen.entero(prng, 1, 300)} #${gen.entero(prng, 100, 9999)}, Monterrey, NL`,
      latitud: coordenadas.lat,
      longitud: coordenadas.lng,
      codigo_postal: String(gen.entero(prng, 64000, 67999)),
      created_at: fechaISO(prng),
    };
  },

  /** Destino_Item de uno de los 4 tipos del carrito; las direcciones guardadas pueden venir sin coordenadas. */
  destino(prng) {
    switch (gen.entero(prng, 0, 3)) {
      case 0:
        return { tipo: 'gps', etiqueta: '📍 Mi GPS' };
      case 1: {
        const direccion = gen.direccion(prng);
        return { tipo: 'direccion_guardada', direccionId: direccion.id, lat: direccion.latitud, lng: direccion.longitud, etiqueta: direccion.alias };
      }
      case 2: {
        const { lat, lng } = gen.coordenadaMonterrey(prng);
        return { tipo: 'taller', establecimientoId: gen.entero(prng, 1, 9999), lat, lng, etiqueta: gen.elegir(prng, NOMBRES_ESTABLECIMIENTO) };
      }
      default:
        return { tipo: 'recoger_tienda', etiqueta: '🏪 Recoger en Mostrador' };
    }
  },

  /**
   * De 0 a 8 ítems del carrito (ids distintos) con destino asignado. Los destinos salen de un
   * grupo de 1 a 3, así que se repiten pares (destino, Sucursal); sin Sucursales, refaccionariaId es null.
   */
  itemsCarrito(prng, sucursales = []) {
    const destinos = Array.from({ length: gen.entero(prng, 1, 3) }, () => gen.destino(prng));
    const ids = gen.barajar(prng, Array.from({ length: 40 }, (_, k) => 201 + k)).slice(0, gen.entero(prng, 0, 8));
    return ids.map((id) => {
      const sucursal = sucursales.length > 0 ? gen.elegir(prng, sucursales) : null;
      const clave = gen.elegir(prng, PARTES_BASE);
      return {
        id,
        nombre: `${gen.elegir(prng, NOMBRES_PIEZA)} ${clave}`,
        precio: gen.entero(prng, 5000, 500000) / 100,
        imagenUrl: IMAGEN_PIEZA,
        cantidad: gen.entero(prng, 1, 5),
        refaccionariaId: sucursal ? sucursal.id : null,
        sucursalNombre: sucursal ? sucursal.nombre_comercial : null,
        claveParte: clave,
        sku: clave,
        destino: { ...gen.elegir(prng, destinos) },
      };
    });
  },

  /**
   * Un Servicio_Adicional cotizado de forma consistente al centavo:
   * costoKm = kmFacturable × costoPorKm y total = tarifaBase + costoKm.
   */
  servicio(prng) {
    const tipo = gen.elegir(prng, TIPOS_SERVICIO);
    const tarifaBase = gen.entero(prng, 0, 80000) / 100;
    const costoPorKm = gen.entero(prng, 0, 4000) / 100;
    const kmFacturable = Math.round(gen.km(prng) * 10) / 10;
    const costoKmCentavos = Math.round(kmFacturable * costoPorKm * 100);
    const vehiculo = gen.coordenadaMonterrey(prng);
    const baseProveedor = gen.coordenadaMonterrey(prng);
    let destino = { tipo: 'gps', lat: vehiculo.lat, lng: vehiculo.lng, etiqueta: '📍 Mi GPS' };
    if (tipo === 'grua') {
      destino = gen.destino(prng);
      if (destino.tipo === 'gps' || destino.tipo === 'recoger_tienda') {
        destino = { tipo: 'punto_mapa', ...gen.coordenadaMonterrey(prng), etiqueta: 'Punto del mapa' };
      }
    }
    return {
      uid: `srv-${gen.entero(prng, 1, 2 ** 31 - 1).toString(36)}`,
      tipo,
      establecimientoId: gen.entero(prng, 1, 9999),
      nombreProveedor: gen.elegir(prng, NOMBRES_ESTABLECIMIENTO),
      origen: tipo === 'grua'
        ? { ...vehiculo, etiqueta: 'Ubicación del vehículo' }
        : { ...baseProveedor, etiqueta: 'Base del proveedor' },
      destino,
      kmFacturable,
      tarifaBase,
      costoPorKm,
      costoKm: costoKmCentavos / 100,
      total: (Math.round(tarifaBase * 100) + costoKmCentavos) / 100,
      creadoEn: fechaISO(prng),
    };
  },
};

// ── INVERSO DE escapeHTML ──────────────────

const ENTIDADES_A_TEXTO = Object.freeze({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" });

/**
 * Decodifica en una sola pasada las 5 entidades que produce escapeHTML.
 * @param {string} texto
 * @returns {string}
 */
export function decodificar(texto) {
  return String(texto).replace(/&(?:amp|lt|gt|quot|#39);/g, (entidad) => ENTIDADES_A_TEXTO[entidad]);
}

// ── ANÁLISIS ESTÁTICO DE FUENTES ───────────

/** Carácter con el que analizarFuenteJS sustituye cada interpolación ${…} en `textos`. */
export const MARCADOR_INTERPOLACION = '0';

const PALABRAS_PREVIAS_A_REGEX = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await',
]);
const esInicioDeIdentificador = (c) => /[A-Za-z_$\u00aa-\uffff]/.test(c);
const esParteDeIdentificador = (c) => /[\w$\u00aa-\uffff]/.test(c);

/**
 * Recorre un fuente JavaScript con un analizador léxico mínimo que distingue
 * comentarios, cadenas, plantillas (con interpolaciones anidadas) y literales de regex.
 * @param {string} fuente
 * @returns {{ codigo: string, textos: Array<{ texto: string, inicio: number, posiciones: number[] }> }}
 *   `codigo`: el fuente con cada comentario sustituido por espacios (mismas posiciones y saltos de línea).
 *   `textos`: el contenido de cada cadena '…' / "…" y de cada plantilla `…`, con las interpolaciones
 *   sustituidas por MARCADOR_INTERPOLACION; `posiciones[k]` es el índice en el fuente del carácter k.
 */
export function analizarFuenteJS(fuente) {
  const src = String(fuente);
  const n = src.length;
  const codigo = src.split('');
  const textos = [];
  let i = 0;
  let previoCierraExpresion = false;
  let palabraPrevia = '';

  const marcarToken = (cierraExpresion, palabra = '') => {
    previoCierraExpresion = cierraExpresion;
    palabraPrevia = palabra;
  };
  const blanquear = (desde, hasta) => {
    for (let k = desde; k < hasta; k++) if (codigo[k] !== '\n' && codigo[k] !== '\r') codigo[k] = ' ';
  };

  function leerEscape(texto, posiciones) {
    const siguiente = src[i + 1];
    i += 2;
    if (siguiente === undefined || siguiente === '\n' || siguiente === '\r') return; // continuación de línea
    posiciones.push(i - 2);
    texto.push(siguiente === 'n' ? '\n' : siguiente === 't' ? '\t' : siguiente === 'r' ? '\r' : siguiente);
  }

  function leerCadena() {
    const comilla = src[i];
    const inicio = i;
    const texto = [];
    const posiciones = [];
    i++;
    while (i < n && src[i] !== comilla && src[i] !== '\n') {
      if (src[i] === '\\') { leerEscape(texto, posiciones); continue; }
      posiciones.push(i);
      texto.push(src[i]);
      i++;
    }
    if (src[i] === comilla) i++;
    textos.push({ texto: texto.join(''), inicio, posiciones });
  }

  function leerPlantilla() {
    const inicio = i;
    const texto = [];
    const posiciones = [];
    i++;
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') { leerEscape(texto, posiciones); continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        posiciones.push(i);
        texto.push(MARCADOR_INTERPOLACION);
        i += 2;
        marcarToken(false);
        escanearCodigo(true);
        i++; // '}' que cierra la interpolación
        continue;
      }
      posiciones.push(i);
      texto.push(src[i]);
      i++;
    }
    i++; // '`' de cierre
    textos.push({ texto: texto.join(''), inicio, posiciones });
  }

  function leerRegex() {
    i++;
    let enClase = false;
    while (i < n && src[i] !== '\n') {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      i++;
      if (enClase) {
        if (c === ']') enClase = false;
      } else if (c === '[') {
        enClase = true;
      } else if (c === '/') {
        break;
      }
    }
    while (i < n && esParteDeIdentificador(src[i])) i++; // banderas
  }

  function escanearCodigo(enInterpolacion) {
    let profundidad = 0;
    while (i < n) {
      const c = src[i];
      const siguiente = src[i + 1];
      if (c === '/' && siguiente === '/') {
        const desde = i;
        while (i < n && src[i] !== '\n') i++;
        blanquear(desde, i);
        continue;
      }
      if (c === '/' && siguiente === '*') {
        const desde = i;
        const fin = src.indexOf('*/', i + 2);
        i = fin === -1 ? n : fin + 2;
        blanquear(desde, i);
        continue;
      }
      if (c === '"' || c === "'") { leerCadena(); marcarToken(true); continue; }
      if (c === '`') { leerPlantilla(); marcarToken(true); continue; }
      if (c === '/') {
        if (!previoCierraExpresion || PALABRAS_PREVIAS_A_REGEX.has(palabraPrevia)) {
          leerRegex();
          marcarToken(true);
        } else {
          i++;
          marcarToken(false);
        }
        continue;
      }
      if (esInicioDeIdentificador(c)) {
        const desde = i;
        while (i < n && esParteDeIdentificador(src[i])) i++;
        marcarToken(true, src.slice(desde, i));
        continue;
      }
      if (c >= '0' && c <= '9') {
        while (i < n && /[\w.]/.test(src[i])) i++;
        marcarToken(true);
        continue;
      }
      if (c === '{') { profundidad++; i++; marcarToken(false); continue; }
      if (c === '}') {
        if (enInterpolacion && profundidad === 0) return;
        profundidad--;
        i++;
        marcarToken(true);
        continue;
      }
      if (c === ')' || c === ']') { i++; marcarToken(true); continue; }
      if ((c === '+' || c === '-') && siguiente === c) { i += 2; continue; } // ++ y -- conservan el estado previo
      if (/\s/.test(c)) { i++; continue; }
      i++;
      marcarToken(false);
    }
  }

  escanearCodigo(false);
  return { codigo: codigo.join(''), textos };
}

/**
 * Separa un documento HTML para el análisis estático. Todas las cadenas devueltas
 * conservan las posiciones y los saltos de línea del original.
 * @param {string} html
 * @returns {{
 *   marcado: string,
 *   completo: string,
 *   scripts: Array<{ atributos: string, esModulo: boolean, src: string | null, inicio: number, codigo: string,
 *                    textos: Array<{ texto: string, inicio: number, posiciones: number[] }> }>
 * }}
 *   `marcado`: sin comentarios HTML y con el contenido de <script> y <style> en blanco.
 *   `completo`: sin comentarios HTML; el contenido de cada <script> sin sus comentarios JS.
 *   `scripts`: cada <script> con el análisis léxico de su contenido; los índices de `codigo`
 *   y las `posiciones` de `textos` son relativos al contenido: súmales `inicio`.
 */
export function analizarHTML(html) {
  const src = String(html);
  const marcado = src.split('');
  const completo = src.split('');
  const scripts = [];
  const blanquear = (destino, desde, hasta) => {
    for (let k = desde; k < hasta; k++) if (destino[k] !== '\n' && destino[k] !== '\r') destino[k] = ' ';
  };
  for (const m of src.matchAll(/<!--[\s\S]*?-->|<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi)) {
    if (m[1] === undefined) {
      blanquear(marcado, m.index, m.index + m[0].length);
      blanquear(completo, m.index, m.index + m[0].length);
      continue;
    }
    const [, etiqueta, atributos, contenido] = m;
    const inicio = m.index + m[0].indexOf('>') + 1;
    blanquear(marcado, inicio, inicio + contenido.length);
    if (etiqueta.toLowerCase() !== 'script') continue;
    const { codigo, textos } = analizarFuenteJS(contenido);
    for (let k = 0; k < codigo.length; k++) completo[inicio + k] = codigo[k];
    const atributoSrc = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(atributos);
    scripts.push({
      atributos,
      esModulo: /\btype\s*=\s*["']?module\b/i.test(atributos),
      src: atributoSrc ? (atributoSrc[1] ?? atributoSrc[2] ?? atributoSrc[3]) : null,
      inicio,
      codigo,
      textos,
    });
  }
  return { marcado: marcado.join(''), completo: completo.join(''), scripts };
}

/**
 * Crea una función que convierte un índice del texto en su número de línea (desde 1).
 * @param {string} texto
 * @returns {(indice: number) => number}
 */
export function crearLocalizadorDeLineas(texto) {
  const iniciosDeLinea = [0];
  for (let k = 0; k < texto.length; k++) if (texto.charCodeAt(k) === 10) iniciosDeLinea.push(k + 1);
  return (indice) => {
    let bajo = 0;
    let alto = iniciosDeLinea.length - 1;
    while (bajo < alto) {
      const medio = (bajo + alto + 1) >> 1;
      if (iniciosDeLinea[medio] <= indice) bajo = medio;
      else alto = medio - 1;
    }
    return bajo + 1;
  };
}

/**
 * Escapa un texto para usarlo literalmente dentro de una RegExp.
 * @param {string} texto
 * @returns {string}
 */
export function escaparRegExp(texto) {
  return String(texto).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

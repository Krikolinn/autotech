import { EVENTOS_NOTIFICACION } from './notificaciones-core.js';
/* NOTIF-1: estados mínimos y política de avisos. Sin DOM, almacenamiento ni red. */
const FINALES_PEDIDO = new Set(['Rechazada', 'Expirada', 'Entregada', 'Cancelada']);
const FINALES_AUXILIO = new Set(['completada', 'cancelada_cliente', 'cancelada_proveedor', 'cancelada', 'sin_cobertura', 'vencida']);
const ESTADOS_AUXILIO = Object.freeze({ en_camino: 'En camino', en_servicio: 'En servicio', completada: 'Completada',
  cancelada_cliente: 'Cancelada por el cliente', cancelada_proveedor: 'Cancelada por el prestador', cancelada: 'Cancelada', vencida: 'Vencida' });
const numero = valor => /^\d+$/.test(String(valor)) ? String(valor) : '?';
const hora = valor => {
  const fecha = new Date(valor);
  return valor && Number.isFinite(fecha.getTime()) ? fecha.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false }) : null;
};

export function huella(fuente, filas) {
  const mapa = Object.create(null);
  if (fuente === 'notificaciones') {
    const estados = { pedido_confirmado: 'Confirmada', pedido_rechazado: 'Rechazada', pedido_listo: 'Lista para recoger', pedido_vencido: 'Expirada', pedido_entregado: 'Entregada', pedido_cancelado_cliente: 'Cancelada', servicio_en_camino: 'en_camino', servicio_iniciado: 'en_servicio', servicio_completado: 'completada', servicio_vencido: 'vencida' };
    for (const n of filas ?? []) {
      if (!Object.hasOwn(EVENTOS_NOTIFICACION, n.evento)) continue;
      const id = numero(n.id), entidad = numero(n.entidad_id);
      if (id === '?') continue;
      let compartida, alternativas;
      if (n.evento === 'pedido_nuevo') compartida = `negocio:${entidad}:Pendiente`;
      else if (n.evento === 'pedido_cancelado_cliente') compartida = `negocio:${entidad}:Cancelada`;
      else if (n.evento === 'pedido_listo') alternativas = [`pedido:${entidad}:Lista para recoger`, `pedido:${entidad}:En ruta`];
      else if (n.evento === 'servicio_cancelado') alternativas = n.tipo_negocio === 'establecimiento' ? [`prestador:${numero(n.negocio_id)}:${entidad}:cancelada_cliente`] : [`auxilio:${entidad}:cancelada_cliente`, `auxilio:${entidad}:cancelada_proveedor`];
      else if (n.evento.startsWith('pedido_')) compartida = `pedido:${entidad}:${estados[n.evento]}`;
      else if (n.evento === 'oferta_recibida') compartida = `auxilio:${numero(n.datos?.solicitud)}:oferta:${entidad}`;
      else if (n.evento === 'auxilio_solicitud_nueva') compartida = `prestador:${numero(n.negocio_id)}:${entidad}:nueva`;
      else if (n.evento.startsWith('oferta_') && n.tipo_negocio === 'establecimiento') compartida = `prestador:${numero(n.negocio_id)}:${numero(n.datos?.solicitud)}:oferta:${entidad}:${n.evento === 'oferta_aceptada' ? 'aceptada' : 'no_elegida'}`;
      else if (estados[n.evento] && !n.tipo_negocio) compartida = `auxilio:${entidad}:${estados[n.evento]}`;
      mapa[id] = { id, estado: n.leida_en ? 'leida' : 'entregada', texto: EVENTOS_NOTIFICACION[n.evento][0], compartidas: alternativas ?? (compartida ? [compartida] : []) };
    }
    return mapa;
  }
  const guardar = (fila, grupo = '') => {
    const id = numero(fila.sub_orden_id ?? fila.id);
    if (id === '?') return;
    const ambito = fuente === 'prestador' ? numero(fila.establecimiento_id) : '';
    const clave = ambito ? `${ambito}:${id}` : id;
    mapa[clave] = {
      id, pedido: numero(fila.pedido_id), ambito,
      estado: fila.estado_sub_orden ?? fila.estado ?? (grupo === 'abiertas' ? 'abierta' : ''),
      expira: fuente === 'negocio' ? hora(fila.expira_en) : null,
      oferta: fila.oferta ? { id: numero(fila.oferta.id), estado: fila.oferta.estado } : null,
      ofertas: fuente === 'auxilio' ? (fila.ofertas ?? []).map(o => numero(o.id)).sort() : [],
      grupo,
    };
  };
  if (fuente === 'prestador') {
    // Una bandeja por establecimiento; la misma solicitud puede ser elegible para varios.
    for (const bandeja of Array.isArray(filas) ? filas : [filas ?? {}]) {
      for (const grupo of ['abiertas', 'asignadas']) {
        for (const fila of bandeja[grupo] ?? []) guardar({ ...fila, establecimiento_id: bandeja.establecimiento_id }, grupo);
      }
    }
  } else for (const fila of (fuente === 'pedidos' && !Array.isArray(filas) ? filas?.subordenes : filas) ?? []) guardar(fila);
  return mapa;
}

export function detectarEventos(fuente, anterior, actual) {
  const eventos = [];
  const emitir = (clave, texto, cantidad = 1) => eventos.push({ clave, texto, fuente, cantidad });
  if (fuente === 'notificaciones') {
    if (anterior != null) for (const [id, fila] of Object.entries(actual)) {
      if (!anterior[id] && fila.estado !== 'leida') {
        emitir(`notificacion:${id}`, fila.texto);
        if (fila.compartidas.length) eventos.at(-1).claves = fila.compartidas;
      }
    }
    return eventos;
  }
  // null distingue la primera lectura de una bandeja previamente vacía.
  if (anterior == null) {
    if (fuente === 'negocio') {
      const pendientes = Object.values(actual).filter(f => f.estado === 'Pendiente');
      if (pendientes.length) emitir(`negocio:pendientes:${pendientes.map(f => f.id).sort().join(',')}`,
        pendientes.length === 1 ? 'Tienes 1 pedido pendiente de respuesta' : `Tienes ${pendientes.length} pedidos pendientes de respuesta`, pendientes.length);
      if (eventos.length) eventos[0].claves = pendientes.map(f => `negocio:${f.id}:Pendiente`);
    }
    return eventos;
  }
  for (const [id, fila] of Object.entries(actual)) {
    const antes = anterior[id];
    const cambio = !antes || antes.estado !== fila.estado;
    if (fuente === 'negocio') {
      if (cambio && fila.estado === 'Pendiente') emitir(`negocio:${id}:Pendiente`,
        `Nuevo pedido #${fila.pedido}${fila.expira ? ` · responde antes de ${fila.expira}` : ' · pendiente de respuesta'}`);
      if (antes && cambio && fila.estado === 'Cancelada') emitir(`negocio:${id}:Cancelada`, `Pedido #${fila.pedido}: Cancelado por el cliente`);
    } else if (fuente === 'pedidos') {
      if (cambio && ['Confirmada', 'Rechazada', 'Lista para recoger', 'En ruta', 'Expirada', 'Entregada', 'Cancelada'].includes(fila.estado)) {
        emitir(`pedido:${id}:${fila.estado}`, `Tu pedido #${fila.pedido}: ${fila.estado}`);
      }
    } else if (fuente === 'auxilio') {
      if (cambio && Object.hasOwn(ESTADOS_AUXILIO, fila.estado)) emitir(`auxilio:${id}:${fila.estado}`, `Tu solicitud #${fila.id}: ${ESTADOS_AUXILIO[fila.estado]}`);
      for (const oferta of fila.ofertas) if (!(antes?.ofertas ?? []).includes(oferta)) {
        emitir(`auxilio:${id}:oferta:${oferta}`, `Tu solicitud #${fila.id}: Nueva oferta`);
      }
    } else if (fuente === 'prestador') {
      if (!antes && fila.grupo === 'abiertas') emitir(`prestador:${id}:nueva`, `Nueva solicitud #${fila.id} elegible`);
      const oferta = fila.oferta;
      if (oferta && oferta.estado !== antes?.oferta?.estado && ['aceptada', 'no_elegida', 'retirada'].includes(oferta.estado)) {
        const estado = { aceptada: 'Oferta aceptada', no_elegida: 'Oferta no elegida', retirada: 'Oferta retirada' }[oferta.estado];
        emitir(`prestador:${id}:oferta:${oferta.id}:${oferta.estado}`, `Solicitud #${fila.id}: ${estado}`);
      }
      if (antes && cambio && fila.estado === 'cancelada_cliente') emitir(`prestador:${id}:cancelada_cliente`, `Solicitud #${fila.id}: Cancelada por el cliente`);
      // La RPC solo conserva la oferta enviada vigente. Su desaparición no prueba un retiro.
      if (antes?.oferta && !oferta && fila.grupo === 'abiertas') emitir(`prestador:${id}:oferta:${antes.oferta.id}:no_disponible`, `Solicitud #${fila.id}: La oferta ya no está vigente`);
    }
  }
  if (fuente === 'prestador') for (const [id, fila] of Object.entries(anterior)) {
    if (!actual[id] && fila.grupo === 'abiertas') emitir(`prestador:${id}:no_disponible`, `Solicitud #${fila.id}: Ya no está disponible en tu bandeja`);
  }
  return eventos;
}

export function sinDuplicados(eventos, avisadas) {
  const claves = new Set(avisadas);
  return eventos.flatMap(evento => {
    if (evento.fuente === 'notificaciones' && evento.claves?.some(clave => claves.has(clave))) return [];
    const nuevas = (evento.claves ?? [evento.clave]).filter(clave => !claves.has(clave));
    if (!nuevas.length || claves.has(evento.clave)) return [];
    nuevas.forEach(clave => claves.add(clave));
    claves.add(evento.clave);
    if (!evento.claves || evento.fuente === 'notificaciones') return [evento];
    return [{ ...evento, claves: nuevas, cantidad: nuevas.length, texto: nuevas.length === 1
      ? 'Tienes 1 pedido pendiente de respuesta' : `Tienes ${nuevas.length} pedidos pendientes de respuesta` }];
  });
}
export function tieneActivos(fuente, mapa) {
  return Object.values(mapa).some(f => fuente === 'pedidos' ? !FINALES_PEDIDO.has(f.estado) : !FINALES_AUXILIO.has(f.estado));
}
export function intervalo(fuente, errores = 0) {
  const base = ['negocio', 'prestador'].includes(fuente) ? 30000 : 45000;
  return Math.min(300000, base * 2 ** Math.min(10, Math.max(0, errores)));
}
export function puedeConsultar({ sesion, visibilidad, fuente, iniciado, activos }) {
  return Boolean(sesion) && visibilidad === 'visible' && (['negocio', 'prestador', 'notificaciones'].includes(fuente) || !iniciado || activos);
}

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
    const nuevas = (evento.claves ?? [evento.clave]).filter(clave => !claves.has(clave));
    if (!nuevas.length || claves.has(evento.clave)) return [];
    nuevas.forEach(clave => claves.add(clave));
    claves.add(evento.clave);
    if (!evento.claves) return [evento];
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
  return Boolean(sesion) && visibilidad === 'visible' && (['negocio', 'prestador'].includes(fuente) || !iniciado || activos);
}

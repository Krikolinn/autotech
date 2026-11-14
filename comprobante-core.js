/* ============================================
   AUTOTECH PRO — comprobante-core.js
   Comprobante de pedido (NO es factura ni CFDI): modelo y HTML puros.
   ============================================
   Entrada: filas de pedidos, sub_ordenes_envio y pedido_items tal como las
   guarda checkout_crear_pedido (importes netos; IVA en pedidos.impuestos).
   El nombre del vendedor y del proveedor sale de la foto que el servidor
   guardó en pedidos.items al confirmar, para que el comprobante no cambie si
   el negocio se renombra después.
   ============================================ */

import { escapeHTML, formatearMXN, precioConIva, argumentoInline, fechaLegible } from './logistics-core.js';

const MODALIDADES = Object.freeze({
  recoger_tienda: 'Recoger en mostrador',
  envio_directo: 'Envío a domicilio',
  auxilio_vial_express: 'Envío Express a tu ubicación',
  servicio_grua: 'Servicio de grúa',
  servicio_diagnostico_movil: 'Diagnóstico mecánico móvil',
  servicio_vulcanizadora_movil: 'Desponchado móvil',
});

const METODOS_ENTREGA = Object.freeze({
  tienda: 'Recoger en tienda',
  multi_destino: 'Entrega multidestino',
  solo_servicios: 'Solo servicios',
  domicilio: 'Envío a domicilio',
});

const numero = (valor) => {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Modelo del comprobante.
 * @param {{ pedido: object, subOrdenes?: Array<object>, items?: Array<object> }} datos
 * @returns {object}
 */
export function modeloComprobante({ pedido, subOrdenes = [], items = [] }) {
  if (!pedido || pedido.id === null || pedido.id === undefined) throw new RangeError('modeloComprobante: falta el pedido');
  const foto = pedido.items && typeof pedido.items === 'object' ? pedido.items : {};
  const vendedorPorRefaccionaria = new Map((foto.sub_ordenes ?? []).map((s) => [String(s.refaccionaria_id), s.sucursal_nombre]));
  const proveedorPorEstablecimiento = new Map((foto.servicios ?? []).map((s) => [String(s.establecimiento_id), s.nombre_proveedor]));

  const grupos = [...subOrdenes]
    .sort((a, b) => numero(a.id) - numero(b.id))
    .map((s) => {
      const esServicio = s.tipo_suborden === 'servicio';
      const titulo = esServicio
        ? (proveedorPorEstablecimiento.get(String(s.establecimiento_id)) ?? 'Proveedor del servicio')
        : (vendedorPorRefaccionaria.get(String(s.refaccionaria_id)) ?? `Refaccionaria #${s.refaccionaria_id ?? '—'}`);
      const lineas = items
        .filter((i) => String(i.sub_orden_id) === String(s.id))
        .sort((a, b) => numero(a.id) - numero(b.id))
        .map((i) => ({
          nombre: String(i.nombre_producto ?? ''),
          sku: i.sku ?? null,
          cantidad: numero(i.cantidad),
          unitarioConIva: precioConIva(i.precio_unitario),
          subtotalConIva: precioConIva(i.subtotal),
        }));
      return {
        tipo: esServicio ? 'servicio' : 'refacciones',
        ...(!esServicio ? {
          subOrdenId: s.id,
          estado: s.estado ?? 'Pendiente',
          expiraEn: s.expira_en ?? null,
          entregadaEn: s.entregada_en ?? null,
          // Las acciones existen solo con 20261106_reservas_y_estados.sql (fase B), que añade expira_en:
          // sin esa columna en la fila, las RPC de código y cancelación aún no existen en el servidor.
          acciones: {
            puedeVerCodigo: 'expira_en' in s && ['Confirmada', 'Lista para recoger', 'En ruta'].includes(s.estado),
            puedeCancelar: 'expira_en' in s && ['Pendiente', 'Confirmada'].includes(s.estado),
          },
        } : {}),
        rol: esServicio ? 'Proveedor' : 'Vendedor',
        titulo,
        modalidad: MODALIDADES[s.modalidad_entrega] ?? String(s.modalidad_entrega ?? ''),
        destino: String(s.destino_texto ?? '').replace(/^\[[a-z_]+\]\s*/, ''),
        distanciaKm: s.distancia_km === null || s.distancia_km === undefined ? null : numero(s.distancia_km),
        envioConIva: esServicio ? null : precioConIva(s.costo_envio),
        // Lo que el cliente paga directamente a este vendedor (líneas + envío, IVA incluido).
        totalConIva: esServicio ? null
          : Math.round((lineas.reduce((t, l) => t + l.subtotalConIva, 0) + precioConIva(s.costo_envio)) * 100) / 100,
        lineas,
      };
    });

  return {
    folio: pedido.id,
    fecha: pedido.created_at ? new Date(pedido.created_at) : null,
    estado: String(pedido.estado ?? 'Pendiente'),
    esDemo: pedido.es_demo === true,
    metodoEntrega: METODOS_ENTREGA[pedido.metodo_entrega] ?? String(pedido.metodo_entrega ?? '—'),
    metodoPago: pedido.metodo_pago ?? null,
    referencias: pedido.notas_cliente ?? null,
    grupos,
    resumen: {
      productosNeto: numero(pedido.subtotal_productos),
      enviosNeto: numero(pedido.subtotal_envios),
      serviciosNeto: numero(pedido.subtotal_servicios),
      iva: numero(pedido.impuestos),
      total: numero(pedido.total),
    },
  };
}

const fila = (etiqueta, valor, clase = '') => `<div class="comprobante__fila ${clase}"><span>${escapeHTML(etiqueta)}</span><span>${escapeHTML(valor)}</span></div>`;

/**
 * HTML del comprobante (todo escapado).
 * @param {ReturnType<typeof modeloComprobante>} m
 * @returns {string}
 */
export function htmlComprobante(m) {
  const fecha = m.fecha && !Number.isNaN(m.fecha.getTime())
    ? m.fecha.toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short' })
    : '—';
  const grupos = m.grupos.map((g) => `
    <section class="comprobante__grupo">
      <h4>${escapeHTML(g.rol)}: ${escapeHTML(g.titulo)}</h4>
      <p class="comprobante__meta">${escapeHTML(g.modalidad)}${g.destino ? ` · ${escapeHTML(g.destino)}` : ''}${g.distanciaKm !== null ? ` · ${escapeHTML(g.distanciaKm)} km` : ''}</p>
      ${g.tipo === 'refacciones' ? `
        ${fila('Estado', g.estado)}
        ${g.expiraEn && g.estado === 'Pendiente' ? `<p>La refaccionaria debe confirmar antes de ${escapeHTML(fechaLegible(g.expiraEn))}.</p>` : ''}
        ${g.expiraEn && ['Confirmada', 'Lista para recoger'].includes(g.estado) ? `<p>Recoge antes de ${escapeHTML(fechaLegible(g.expiraEn))}; después la reserva vence.</p>` : ''}
        ${g.acciones.puedeVerCodigo ? `<button type="button" class="btn-secondary px-3 py-2 rounded-xl" onclick="window.AuthModule?.verCodigoEntrega(${argumentoInline(g.subOrdenId)})">Ver código de entrega</button>
          <p>Muestra este código al recibir o recoger tu pedido. Pagas directamente al negocio.</p>` : ''}
        <div id="codigo-entrega-${escapeHTML(g.subOrdenId)}"></div>
        ${g.acciones.puedeCancelar ? `<button type="button" class="btn-secondary px-3 py-2 rounded-xl" onclick="window.AuthModule?.cancelarSubordenCliente(${argumentoInline(g.subOrdenId)})">Cancelar esta parte del pedido</button>` : ''}
      ` : ''}
      <table class="comprobante__tabla">
        <thead><tr><th scope="col">Concepto</th><th scope="col">Cant.</th><th scope="col">Precio unitario</th><th scope="col">Importe</th></tr></thead>
        <tbody>${g.lineas.map((l) => `<tr>
          <td>${escapeHTML(l.nombre)}${l.sku ? `<br><small>${escapeHTML(l.sku)}</small>` : ''}</td>
          <td>${escapeHTML(l.cantidad)}</td>
          <td>${escapeHTML(formatearMXN(l.unitarioConIva))}</td>
          <td>${escapeHTML(formatearMXN(l.subtotalConIva))}</td>
        </tr>`).join('')}</tbody>
      </table>
      ${g.envioConIva !== null ? fila('Envío', formatearMXN(g.envioConIva)) : ''}
      ${g.totalConIva !== null && g.totalConIva !== undefined ? fila('Total con este vendedor (IVA incluido)', formatearMXN(g.totalConIva), 'comprobante__fila--total') : ''}
    </section>`).join('');

  return `
    ${m.esDemo ? '<p class="comprobante__demo" role="note">Pedido de DEMOSTRACIÓN: datos ficticios; no se surte ni se cobra.</p>' : ''}
    <header class="comprobante__cabecera">
      <h3>Comprobante de pedido #${escapeHTML(m.folio)}</h3>
      <p>${escapeHTML(fecha)}</p>
    </header>
    <div class="comprobante__datos">
      ${fila('Estado', m.estado)}
      ${fila('Entrega', m.metodoEntrega)}
      ${fila('Pago', m.metodoPago ?? 'Pendiente · se paga directamente a cada vendedor; AutoTech no procesa pagos')}
      ${m.referencias ? fila('Referencias', m.referencias) : ''}
    </div>
    ${grupos}
    <section class="comprobante__resumen" aria-label="Desglose">
      <p class="comprobante__subtitulo">Importes con IVA incluido arriba. Desglose:</p>
      ${fila('Refacciones (sin IVA)', formatearMXN(m.resumen.productosNeto))}
      ${fila('Envíos (sin IVA)', formatearMXN(m.resumen.enviosNeto))}
      ${fila('Servicios (sin IVA)', formatearMXN(m.resumen.serviciosNeto))}
      ${fila('IVA (16%)', formatearMXN(m.resumen.iva))}
      ${fila('Total', formatearMXN(m.resumen.total), 'comprobante__fila--total')}
    </section>
    <p class="comprobante__aviso" role="note">Este documento es un comprobante de tu pedido en AutoTech. No es una factura ni un comprobante fiscal (CFDI).</p>`;
}

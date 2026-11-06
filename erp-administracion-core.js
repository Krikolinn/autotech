import { disenarHTML, fechaUI, badgeUI, auditoriaUI, etiquetasEstados } from './ui-sistema-diseno.js';
/* Administración ERP: presentación pura, sin DOM ni Supabase. */
import { precioConIva, formatearMXN, escapeHTML, argumentoInline, aNumeroFinito } from './logistics-core.js';
import { direccionPedidoVisible } from './auth-core.js';

export function totalesSubOrden(entrada) {
  const subtotalNeto = (entrada.items ?? []).reduce((suma, item) => suma + Number(item.subtotal ?? 0), 0);
  const envioNeto = Number(entrada.costo_envio ?? 0);
  return { subtotalNeto, envioNeto, totalConIva: precioConIva(subtotalNeto + envioNeto) };
}

export const fechaLegible = fechaUI;

const modalidades = {
  recoger_tienda: 'Recoger en tienda',
  envio_directo: 'Envío del negocio',
  auxilio_vial_express: 'Entrega urgente',
};

function renderhtmlBandejaPedidos(entradas, { mostrarNegocio = false } = {}) {
  if (!entradas?.length) return '<p>No hay pedidos para esta refaccionaria.</p>';
  return entradas.map(entrada => {
    const totales = totalesSubOrden(entrada);
    const permitidas = Array.isArray(entrada.transiciones_permitidas) ? entrada.transiciones_permitidas : [];
    const id = entrada.sub_orden_id;
    const botones = Object.entries({ Confirmada: 'Confirmar', Rechazada: 'Rechazar', 'Lista para recoger': 'Marcar lista para recoger', 'En ruta': 'Marcar en ruta' })
      .filter(([estado]) => permitidas.includes(estado))
      .map(([estado, texto]) => `<button type="button" class="btn-secondary px-3 py-2 rounded-xl" onclick="window.ERPModule?.cambiarEstadoSubordenERP(${argumentoInline(id)}, ${argumentoInline(estado)})">${texto}</button>`).join('');
    const entrega = permitidas.includes('Entregada') ? `<div class="erp-entrega mt-3">
      <div>
        <label class="block" for="erp-codigo-entrega-${escapeHTML(id)}">Código de entrega (6 dígitos)</label>
        <input id="erp-codigo-entrega-${escapeHTML(id)}" class="search-input px-3 py-2 rounded-xl w-full max-w-xs" type="text" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" autocomplete="off" aria-describedby="erp-codigo-ayuda-${escapeHTML(id)}">
        <p id="erp-codigo-ayuda-${escapeHTML(id)}" class="text-sm text-zinc-400">6 dígitos que muestra el cliente en su comprobante</p>
      </div>
      <div class="mt-3">
        <label for="erp-cobro-entrega-${escapeHTML(id)}"><input id="erp-cobro-entrega-${escapeHTML(id)}" type="checkbox"> El cliente pagó directamente al negocio</label>
      </div>
      <div class="mt-3">
        <button type="button" class="btn-primary px-3 py-2 rounded-xl" onclick="window.ERPModule?.confirmarEntregaERP(${argumentoInline(id)})">Confirmar entrega</button>
      </div>
    </div>` : '';
    const mapa = entrada.destino_lat != null && entrada.destino_lng != null
      ? `<a href="https://www.openstreetmap.org/?mlat=${escapeHTML(encodeURIComponent(entrada.destino_lat))}&amp;mlon=${escapeHTML(encodeURIComponent(entrada.destino_lng))}" rel="noopener noreferrer" target="_blank">Ver en mapa</a>` : '';
    return `<article class="at-card">
      <header class="at-card-header"><h3>Pedido #${escapeHTML(entrada.pedido_id)} · parte ${escapeHTML(entrada.sub_orden_id)} ${entrada.es_demo ? badgeUI('demo') : ''}</h3>${badgeUI(entrada.estado_sub_orden)}</header><div class="at-card-body at-form-grid">
      <p>Fecha: ${escapeHTML(fechaLegible(entrada.creado_en))}</p>
      ${mostrarNegocio ? `<p>Refaccionaria: ${escapeHTML(entrada.refaccionaria)}</p>` : ''}
      <p>Sub-orden: ${badgeUI(entrada.estado_sub_orden)} · Pedido: ${badgeUI(entrada.estado_pedido)}</p>
      ${entrada.estado_sub_orden === 'Pendiente' && entrada.expira_en ? `<p>Responder antes de ${escapeHTML(fechaLegible(entrada.expira_en))}</p>` : ''}
      ${['Confirmada', 'Lista para recoger'].includes(entrada.estado_sub_orden) && entrada.expira_en ? `<p>Recoger antes de ${escapeHTML(fechaLegible(entrada.expira_en))}</p>` : ''}
      ${entrada.entregada_en ? `<p>Entregada ${escapeHTML(fechaLegible(entrada.entregada_en))} · cobro reportado: ${entrada.cobro_reportado ? 'sí' : 'no'}</p>` : ''}
      ${entrada.sin_horario ? '<p class="text-amber-400">Sin horario configurado: los plazos corren en tiempo continuo.</p>' : ''}
      <p>Modalidad: ${escapeHTML(modalidades[entrada.modalidad_entrega] ?? 'Modalidad no disponible')}</p>
      <p>Destino: ${escapeHTML(direccionPedidoVisible(entrada.destino_texto))} ${mapa}</p>
      <p>Notas del cliente: ${escapeHTML(entrada.notas_cliente || '—')}</p>
      </div><div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr><th>Producto</th><th>SKU</th><th>Precio unitario (sin IVA)</th><th>Subtotal (sin IVA)</th></tr></thead>
      <tbody>${(entrada.items ?? []).map(item => `<tr><td>${escapeHTML(item.cantidad)} × ${escapeHTML(item.nombre_producto)}</td><td>${escapeHTML(item.sku)}</td><td>${formatearMXN(item.precio_unitario)}</td><td>${formatearMXN(item.subtotal)}</td></tr>`).join('')}</tbody></table></div>
      <p>Subtotal (sin IVA): ${formatearMXN(totales.subtotalNeto)}</p>
      <p>Envío (sin IVA): ${formatearMXN(totales.envioNeto)}</p>
      <p class="at-kpi font-bold">Total a cobrar (IVA incl.): ${formatearMXN(totales.totalConIva)}</p>
      <footer class="at-card-footer">${botones}${entrega}</footer>
      <p>El código confirma la entrega; no comprueba el pago.</p>
    </article>`;
  }).join('');
}

/** Presentación de importes del ledger; no calcula tarifas ni modifica operaciones. */
function renderhtmlVentasComisiones(ledger = [], bandeja = []) {
  const filas = ledger ?? [];
  const cobros = new Map((bandeja ?? []).map(fila => [String(fila.sub_orden_id), fila.cobro_reportado]));
  const numero = valor => aNumeroFinito(valor) ?? 0;
  const ventas = filas.reduce((suma, fila) => suma + numero(fila.total_operacion), 0);
  const recibido = filas.reduce((suma, fila) => suma + (cobros.get(String(fila.sub_orden_id)) === true ? numero(fila.total_operacion) : 0), 0);
  const comisiones = filas.reduce((suma, fila) => suma + (fila.estado !== 'anulada' && fila.importe != null ? numero(fila.importe) : 0), 0);
  const estados = { devengada: 'Devengada', anulada: 'Anulada', facturada: 'Facturada', liquidada: 'Liquidada' };
  const moneda = valor => escapeHTML(formatearMXN(valor));
  return `<div class="grid gap-3 sm:grid-cols-3 mb-4">
    <p class="at-kpi">Ventas entregadas (IVA incl.): <strong>${moneda(ventas)}</strong></p>
    <p class="at-kpi">Cobro reportado por el negocio: <strong>${moneda(recibido)}</strong></p>
    <p class="at-kpi">Comisión AutoTech devengada: <strong>${moneda(comisiones)}</strong></p>
  </div>
  <p class="text-sm text-zinc-400 mb-4">Resumen de hasta 100 operaciones recientes del negocio seleccionado. El cobro reportado se consulta en la bandeja reciente; — indica que no hay información de cobro y no se suma como cobro reportado.</p>
  ${filas.length ? `<div class="overflow-x-auto"><table class="erp-table w-full text-sm"><thead><tr>
    <th scope="col">Fecha</th><th scope="col">Pedido / parte</th><th scope="col">Total con IVA</th><th scope="col">Base sin IVA</th><th scope="col">Cobro reportado</th><th scope="col">Comisión AutoTech</th>
  </tr></thead><tbody>${filas.map(fila => {
    const cobro = cobros.get(String(fila.sub_orden_id));
    const comision = fila.estado === 'sin_tarifa' || fila.importe == null
      ? 'Sin tarifa vigente: no se cobra'
      : `${moneda(fila.importe)} · ${escapeHTML(estados[fila.estado] ?? String(fila.estado ?? '—').replaceAll('_', ' '))}`;
    return `<tr><td>${escapeHTML(fechaLegible(fila.fecha_operacion))}</td>
      <td>Pedido #${escapeHTML(fila.pedido_id)} · parte ${escapeHTML(fila.sub_orden_id)}</td>
      <td>${fila.total_operacion == null ? '—' : moneda(fila.total_operacion)}</td>
      <td>${fila.base_calculo == null ? '—' : moneda(fila.base_calculo)}</td>
      <td>${cobro === true ? 'Sí' : cobro === false ? 'No' : '—'}</td><td>${comision}</td></tr>`;
  }).join('')}</tbody></table></div>` : '<p>No hay ventas ni comisiones para esta refaccionaria.</p>'}
  <p class="mt-3">AutoTech no cobra en línea: el cliente paga directamente al negocio. La comisión solo se cobra si existe una tarifa vigente autorizada.</p>`;
}

function renderhtmlListaPersonal(filas) {
  return `<div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr><th>Correo</th><th>Nombre</th><th>Rol de plataforma</th><th>Refaccionaria</th><th>Rol de negocio</th><th>Activo</th><th>Acción</th></tr></thead><tbody>${(filas ?? []).map(fila => `<tr>
    <td>${escapeHTML(fila.email)}</td><td>${escapeHTML(fila.nombre)}</td><td>${escapeHTML(etiquetasEstados[fila.rol_plataforma] ?? '—')}</td><td>${escapeHTML(fila.refaccionaria)}</td><td>${escapeHTML(etiquetasEstados[fila.rol_negocio] ?? '—')}</td><td>${fila.activo ? 'Sí' : 'No'}</td>
    <td>${fila.activo ? `<button type="button" class="btn-secondary px-3 py-2 rounded-xl" onclick="window.ERPModule?.revocarPersonalERP(${argumentoInline(fila.usuario_id)}, ${argumentoInline(fila.refaccionaria_id)})">Revocar</button>` : ''}</td>
  </tr>`).join('')}</tbody></table></div>`;
}

export function htmlAuditoria(filas) { return auditoriaUI(filas ?? []); }

export function correoValido(texto) {
  return typeof texto === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(texto.trim());
}

export function htmlBandejaPedidos(...args) { return disenarHTML(renderhtmlBandejaPedidos(...args)); }

export function htmlVentasComisiones(...args) { return disenarHTML(renderhtmlVentasComisiones(...args)); }

export function htmlListaPersonal(...args) { return disenarHTML(renderhtmlListaPersonal(...args)); }

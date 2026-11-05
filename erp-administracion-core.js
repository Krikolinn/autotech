/* Administración ERP: presentación pura, sin DOM ni Supabase. */
import { precioConIva, formatearMXN, escapeHTML, argumentoInline } from './logistics-core.js';

export function totalesSubOrden(entrada) {
  const subtotalNeto = (entrada.items ?? []).reduce((suma, item) => suma + Number(item.subtotal ?? 0), 0);
  const envioNeto = Number(entrada.costo_envio ?? 0);
  return { subtotalNeto, envioNeto, totalConIva: precioConIva(subtotalNeto + envioNeto) };
}

export function fechaLegible(iso) {
  if (!iso) return '—';
  const fecha = new Date(iso);
  return Number.isNaN(fecha.getTime()) ? '—' : fecha.toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short' });
}

const modalidades = {
  recoger_tienda: 'Recoger en tienda',
  envio_directo: 'Envío del negocio',
  auxilio_vial_express: 'Entrega urgente',
};

export function htmlBandejaPedidos(entradas, { mostrarNegocio = false } = {}) {
  if (!entradas?.length) return '<p>No hay pedidos para esta refaccionaria.</p>';
  return entradas.map(entrada => {
    const totales = totalesSubOrden(entrada);
    const permitidas = Array.isArray(entrada.transiciones_permitidas) ? entrada.transiciones_permitidas : [];
    const id = entrada.sub_orden_id;
    const botones = Object.entries({ Confirmada: 'Confirmar', Rechazada: 'Rechazar', 'Lista para recoger': 'Marcar lista para recoger', 'En ruta': 'Marcar en ruta' })
      .filter(([estado]) => permitidas.includes(estado))
      .map(([estado, texto]) => `<button type="button" class="btn-secondary px-3 py-2 rounded-xl" onclick="window.ERPModule?.cambiarEstadoSubordenERP(${argumentoInline(id)}, ${argumentoInline(estado)})">${texto}</button>`).join('');
    const entrega = permitidas.includes('Entregada') ? `<div>
      <label for="erp-codigo-entrega-${escapeHTML(id)}">Código de entrega (6 dígitos)</label>
      <input id="erp-codigo-entrega-${escapeHTML(id)}" type="text" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" autocomplete="off">
      <label><input id="erp-cobro-entrega-${escapeHTML(id)}" type="checkbox"> El cliente pagó directamente al negocio</label>
      <button type="button" class="btn-secondary px-3 py-2 rounded-xl" onclick="window.ERPModule?.confirmarEntregaERP(${argumentoInline(id)})">Confirmar entrega</button>
    </div>` : '';
    const mapa = entrada.destino_lat != null && entrada.destino_lng != null
      ? `<a href="https://www.openstreetmap.org/?mlat=${escapeHTML(encodeURIComponent(entrada.destino_lat))}&amp;mlon=${escapeHTML(encodeURIComponent(entrada.destino_lng))}" rel="noopener noreferrer" target="_blank">Ver en mapa</a>` : '';
    return `<article class="rounded-xl border border-white/10 p-4 mb-4">
      <h3>Pedido #${escapeHTML(entrada.pedido_id)}-${escapeHTML(entrada.sub_orden_id)} ${entrada.es_demo ? '<span>DEMO</span>' : ''}</h3>
      <p>Fecha: ${escapeHTML(fechaLegible(entrada.creado_en))}</p>
      ${mostrarNegocio ? `<p>Refaccionaria: ${escapeHTML(entrada.refaccionaria)}</p>` : ''}
      <p>Sub-orden: ${escapeHTML(entrada.estado_sub_orden)} · Pedido: ${escapeHTML(entrada.estado_pedido)}</p>
      ${entrada.estado_sub_orden === 'Pendiente' && entrada.expira_en ? `<p>Responder antes de ${escapeHTML(fechaLegible(entrada.expira_en))}</p>` : ''}
      ${['Confirmada', 'Lista para recoger'].includes(entrada.estado_sub_orden) && entrada.expira_en ? `<p>Recoger antes de ${escapeHTML(fechaLegible(entrada.expira_en))}</p>` : ''}
      ${entrada.entregada_en ? `<p>Entregada ${escapeHTML(fechaLegible(entrada.entregada_en))} · cobro reportado: ${entrada.cobro_reportado ? 'sí' : 'no'}</p>` : ''}
      ${entrada.sin_horario ? '<p class="text-amber-400">Sin horario configurado: los plazos corren en tiempo continuo.</p>' : ''}
      <p>Modalidad: ${escapeHTML(modalidades[entrada.modalidad_entrega] ?? entrada.modalidad_entrega)}</p>
      <p>Destino: ${escapeHTML(entrada.destino_texto)} ${mapa}</p>
      <p>Notas del cliente: ${escapeHTML(entrada.notas_cliente)}</p>
      <div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr><th>Producto</th><th>SKU</th><th>Precio unitario (sin IVA)</th><th>Subtotal (sin IVA)</th></tr></thead>
      <tbody>${(entrada.items ?? []).map(item => `<tr><td>${escapeHTML(item.cantidad)} × ${escapeHTML(item.nombre_producto)}</td><td>${escapeHTML(item.sku)}</td><td>${formatearMXN(item.precio_unitario)}</td><td>${formatearMXN(item.subtotal)}</td></tr>`).join('')}</tbody></table></div>
      <p>Subtotal (sin IVA): ${formatearMXN(totales.subtotalNeto)}</p>
      <p>Envío (sin IVA): ${formatearMXN(totales.envioNeto)}</p>
      <p class="font-bold">Total a cobrar (IVA incl.): ${formatearMXN(totales.totalConIva)}</p>
      ${botones}${entrega}
      <p>El código confirma la entrega; no comprueba el pago.</p>
    </article>`;
  }).join('');
}

export function htmlListaPersonal(filas) {
  return `<div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr><th>Correo</th><th>Nombre</th><th>Rol de plataforma</th><th>Refaccionaria</th><th>Rol de negocio</th><th>Activo</th><th>Acción</th></tr></thead><tbody>${(filas ?? []).map(fila => `<tr>
    <td>${escapeHTML(fila.email)}</td><td>${escapeHTML(fila.nombre)}</td><td>${escapeHTML(fila.rol_plataforma)}</td><td>${escapeHTML(fila.refaccionaria)}</td><td>${escapeHTML(fila.rol_negocio)}</td><td>${fila.activo ? 'Sí' : 'No'}</td>
    <td>${fila.activo ? `<button type="button" class="btn-secondary px-3 py-2 rounded-xl" onclick="window.ERPModule?.revocarPersonalERP(${argumentoInline(fila.usuario_id)}, ${argumentoInline(fila.refaccionaria_id)})">Revocar</button>` : ''}</td>
  </tr>`).join('')}</tbody></table></div>`;
}

export function htmlAuditoria(filas) {
  return `<ul>${(filas ?? []).map(fila => `<li class="mb-3">${escapeHTML(fila.ocurrido_en)} · ${escapeHTML(fila.accion)} · Objetivo: ${escapeHTML(fila.email ?? fila.usuario_objetivo)} · Refaccionaria: ${escapeHTML(fila.refaccionaria ?? fila.refaccionaria_id)} · ${escapeHTML(JSON.stringify(fila.detalle ?? {}))}</li>`).join('')}</ul>`;
}

export function correoValido(texto) {
  return typeof texto === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(texto.trim());
}

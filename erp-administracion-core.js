/* Administración ERP: presentación pura, sin DOM ni Supabase. */
import { precioConIva, formatearMXN, escapeHTML, argumentoInline } from './logistics-core.js';

export function totalesSubOrden(entrada) {
  const subtotalNeto = (entrada.items ?? []).reduce((suma, item) => suma + Number(item.subtotal ?? 0), 0);
  const envioNeto = Number(entrada.costo_envio ?? 0);
  return { subtotalNeto, envioNeto, totalConIva: precioConIva(subtotalNeto + envioNeto) };
}

export function htmlBandejaPedidos(entradas, { mostrarNegocio = false } = {}) {
  if (!entradas?.length) return '<p>No hay pedidos para esta refaccionaria.</p>';
  return entradas.map(entrada => {
    const totales = totalesSubOrden(entrada);
    const mapa = entrada.destino_lat != null && entrada.destino_lng != null
      ? `<a href="https://www.openstreetmap.org/?mlat=${escapeHTML(encodeURIComponent(entrada.destino_lat))}&amp;mlon=${escapeHTML(encodeURIComponent(entrada.destino_lng))}" rel="noopener noreferrer" target="_blank">Ver en mapa</a>` : '';
    return `<article class="rounded-xl border border-white/10 p-4 mb-4">
      <h3>Pedido #${escapeHTML(entrada.pedido_id)}-${escapeHTML(entrada.sub_orden_id)} ${entrada.es_demo ? '<span>DEMO</span>' : ''}</h3>
      <p>Fecha: ${escapeHTML(entrada.creado_en)}</p>
      ${mostrarNegocio ? `<p>Refaccionaria: ${escapeHTML(entrada.refaccionaria)}</p>` : ''}
      <p>Sub-orden: ${escapeHTML(entrada.estado_sub_orden)} · Pedido: ${escapeHTML(entrada.estado_pedido)}</p>
      <p>Modalidad: ${escapeHTML(entrada.modalidad_entrega)}</p>
      <p>Destino: ${escapeHTML(entrada.destino_texto)} ${mapa}</p>
      <p>Notas del cliente: ${escapeHTML(entrada.notas_cliente)}</p>
      <div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr><th>Producto</th><th>SKU</th><th>Precio unitario (sin IVA)</th><th>Subtotal (sin IVA)</th></tr></thead>
      <tbody>${(entrada.items ?? []).map(item => `<tr><td>${escapeHTML(item.cantidad)} × ${escapeHTML(item.nombre_producto)}</td><td>${escapeHTML(item.sku)}</td><td>${formatearMXN(item.precio_unitario)}</td><td>${formatearMXN(item.subtotal)}</td></tr>`).join('')}</tbody></table></div>
      <p>Subtotal (sin IVA): ${formatearMXN(totales.subtotalNeto)}</p>
      <p>Envío (sin IVA): ${formatearMXN(totales.envioNeto)}</p>
      <p class="font-bold">Total a cobrar (IVA incl.): ${formatearMXN(totales.totalConIva)}</p>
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

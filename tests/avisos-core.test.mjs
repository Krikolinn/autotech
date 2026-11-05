import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { huella, detectarEventos, sinDuplicados, tieneActivos, intervalo, puedeConsultar } from '../avisos-core.js';
const negocio = (estado = 'Pendiente', id = 14) => ({ sub_orden_id: id, pedido_id: 10, estado_sub_orden: estado, expira_en: '2026-11-05T23:42:00Z', refaccionaria_id: 5 });
const cambio = (fuente, antes, despues) => detectarEventos(fuente, huella(fuente, antes), huella(fuente, despues));

test('NOTIF huella mínima por suborden, sin datos personales, determinista', () => {
  const filas = [{ ...negocio(), nombre: 'Secreto', notas_cliente: 'Privado', destino_texto: 'Casa', items: [{ precio: 20 }] }];
  const mapa = huella('negocio', filas);
  assert.equal(mapa['14'].estado, 'Pendiente');
  assert.equal(mapa['14'].pedido, '10');
  assert.match(mapa['14'].expira, /^\d\d:\d\d$/);
  assert.deepEqual(mapa, huella('negocio', [negocio()]));
  assert.doesNotMatch(JSON.stringify(mapa), /Secreto|Privado|Casa|precio/);
});
test('NOTIF línea base silenciosa salvo resumen de pendientes del negocio', () => {
  for (const fuente of ['pedidos', 'auxilio', 'prestador']) assert.deepEqual(detectarEventos(fuente, null, huella(fuente, [])), []);
  assert.deepEqual(detectarEventos('pedidos', null, huella('pedidos', [{ id: 1, pedido_id: 10, estado: 'Entregada' }])), []);
  assert.deepEqual(detectarEventos('auxilio', null, huella('auxilio', [{ id: 1, estado: 'en_camino', ofertas: [{ id: 2 }] }])), []);
  assert.deepEqual(detectarEventos('prestador', null, huella('prestador', { abiertas: [{ id: 1 }] })), []);
  const eventos = detectarEventos('negocio', null, huella('negocio', [negocio(), negocio('Pendiente', 15), negocio('Confirmada', 16)]));
  assert.equal(eventos.length, 1);
  assert.equal(eventos[0].texto, 'Tienes 2 pedidos pendientes de respuesta');
  assert.equal(eventos[0].cantidad, 2);
});
test('NOTIF negocio: nuevo pendiente, plazo, cancelación y sin cambios', () => {
  const eventos = cambio('negocio', [], [negocio()]);
  assert.match(eventos[0].texto, /^Nuevo pedido #10 · responde antes de \d\d:\d\d$/);
  assert.equal(eventos[0].clave, 'negocio:14:Pendiente');
  assert.match(cambio('negocio', [negocio()], [negocio('Cancelada')])[0].texto, /Cancelado por el cliente/);
  assert.deepEqual(cambio('negocio', [negocio()], [negocio()]), []);
  assert.doesNotMatch(cambio('negocio', [], [{ ...negocio(), expira_en: null }])[0].texto, /Invalid|00:00/);
});
test('NOTIF pedidos: todas las transiciones exigidas, también suborden recién visible', () => {
  for (const estado of ['Confirmada', 'Rechazada', 'Lista para recoger', 'En ruta', 'Expirada', 'Entregada', 'Cancelada']) {
    const fila = { id: 14, pedido_id: 10, estado };
    assert.equal(cambio('pedidos', [{ ...fila, estado: 'Pendiente' }], [fila])[0].texto, `Tu pedido #10: ${estado}`);
    assert.equal(cambio('pedidos', [], [fila]).length, 1);
    assert.deepEqual(cambio('pedidos', [fila], [fila]), []);
  }
});
test('NOTIF auxilio: ofertas por id y estados legibles sin duplicar orden de ofertas', () => {
  const antes = [{ id: 8, estado: 'con_ofertas', ofertas: [{ id: 2 }] }];
  const despues = [{ ...antes[0], ofertas: [{ id: 3 }, { id: 2 }] }];
  assert.equal(cambio('auxilio', antes, despues)[0].texto, 'Tu solicitud #8: Nueva oferta');
  assert.deepEqual(cambio('auxilio', despues, [{ ...despues[0], ofertas: [{ id: 2 }, { id: 3 }] }]), []);
  for (const estado of ['en_camino', 'en_servicio', 'completada', 'cancelada_cliente', 'cancelada_proveedor', 'cancelada', 'vencida']) {
    assert.equal(cambio('auxilio', antes, [{ id: 8, estado }]).length, 1);
  }
});
test('NOTIF prestador: forma RPC real, ámbito, aceptación, cancelación y estados explícitos de oferta', () => {
  const bandeja = (estado = 'enviada') => ({ establecimiento_id: 9, abiertas: [{ id: 8, oferta: { id: 2, estado } }], asignadas: [] });
  assert.match(cambio('prestador', [], [bandeja()])[0].texto, /Nueva solicitud #8 elegible/);
  const antes = [bandeja()];
  for (const estado of ['aceptada', 'no_elegida', 'retirada']) {
    const despues = [{ establecimiento_id: 9, abiertas: [], asignadas: [{ id: 8, estado: 'aceptada', oferta: { id: 2, estado } }] }];
    assert.equal(cambio('prestador', antes, despues).length, 1);
    assert.match(cambio('prestador', antes, despues)[0].clave, new RegExp(`prestador:9:8:oferta:2:${estado}`));
  }
  assert.match(cambio('prestador', [{ establecimiento_id: 9, asignadas: [{ id: 8, estado: 'aceptada' }] }],
    [{ establecimiento_id: 9, asignadas: [{ id: 8, estado: 'cancelada_cliente' }] }])[0].texto, /Cancelada por el cliente/);
  assert.deepEqual(cambio('prestador', antes, antes), []);
  // Una desaparición de la RPC no prueba cuál de estas causas ocurrió.
  assert.match(cambio('prestador', antes, [])[0].texto, /Ya no está disponible/);
  assert.doesNotMatch(cambio('prestador', antes, [])[0].texto, /cancelada|elegida|retirada/i);
});
test('NOTIF deduplicación dentro del ciclo, sesión y resumen inicial parcialmente conocido', () => {
  const evento = cambio('negocio', [], [negocio()])[0];
  assert.equal(sinDuplicados([evento, evento], []).length, 1);
  assert.deepEqual(sinDuplicados([evento], [evento.clave]), []);
  const resumen = detectarEventos('negocio', null, huella('negocio', [negocio(), negocio('Pendiente', 15)]));
  assert.equal(sinDuplicados(resumen, [evento.clave])[0].texto, 'Tienes 1 pedido pendiente de respuesta');
  assert.deepEqual(sinDuplicados(resumen, ['negocio:14:Pendiente', 'negocio:15:Pendiente']), []);
});
test('NOTIF intervalos, visibilidad, sesión, actividad y tope de retroceso', () => {
  for (const fuente of ['negocio', 'prestador', 'pedidos', 'auxilio']) {
    const base = ['negocio', 'prestador'].includes(fuente) ? 30000 : 45000;
    assert.equal(intervalo(fuente), base);
    assert.equal(intervalo(fuente, 1), base * 2);
    assert.equal(intervalo(fuente, 100), 300000);
    assert.equal(puedeConsultar({ sesion: 'u1', visibilidad: 'hidden', fuente, activos: true }), false);
    assert.equal(puedeConsultar({ sesion: null, visibilidad: 'visible', fuente, activos: true }), false);
    assert.equal(puedeConsultar({ sesion: 'u1', visibilidad: 'visible', fuente, iniciado: false, activos: false }), true);
  }
  assert.equal(puedeConsultar({ sesion: 'u1', visibilidad: 'visible', fuente: 'pedidos', iniciado: true, activos: false }), false);
  assert.equal(tieneActivos('pedidos', huella('pedidos', [{ id: 1, estado: 'Confirmada' }])), true);
  for (const estado of ['Rechazada', 'Expirada', 'Entregada', 'Cancelada']) assert.equal(tieneActivos('pedidos', huella('pedidos', [{ id: 1, estado }])), false);
  for (const estado of ['completada', 'cancelada_cliente', 'cancelada_proveedor', 'sin_cobertura', 'vencida']) assert.equal(tieneActivos('auxilio', huella('auxilio', [{ id: 1, estado }])), false);
});
test('NOTIF textos no incorporan nombres, direcciones ni campos libres; núcleo sin E/S', () => {
  const datos = { id: 1, pedido_id: '<script>Robo</script>', estado: 'Confirmada', nombre: 'Secreto', direccion: 'Casa', descripcion: 'Privado' };
  assert.equal(cambio('pedidos', [], [datos])[0].texto, 'Tu pedido #?: Confirmada');
  assert.doesNotMatch(JSON.stringify(cambio('pedidos', [], [datos])), /Secreto|Casa|Privado|Robo/);
  assert.doesNotMatch(readFileSync(new URL('../avisos-core.js', import.meta.url), 'utf8'), /\b(?:window|document|supabaseClient|fetch|sessionStorage|localStorage)\s*[.(]/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { disenarHTML, fechaUI, auditoriaUI, etiquetasPermisos, etiquetasReglas } from '../ui-sistema-diseno.js';
import { htmlBandejaPedidos, htmlVentasComisiones, htmlListaPersonal } from '../erp-administracion-core.js';
import { htmlOperadoresInternos } from '../alta-comercial-core.js';
import { htmlEquipo } from '../equipo-personal-core.js';
const leer = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const visible = html => html.replace(/<details\b[\s\S]*?<\/details>/g, '').replace(/<[^>]+>/g, ' ');

test('tokens, opciones oscuras, objetivos táctiles, foco y movimiento reducido', () => {
 const css = leer('styles.css');
 for (const token of ['bg','surface-1','surface-2','surface-3','border','text','text-secondary','text-muted','accent','accent-hover','ok','warn','danger','info','radius','space-1','space-8','shadow','touch','focus']) assert.match(css, new RegExp('--at-' + token + ':'));
 assert.match(css, /color-scheme:\s*dark/);
 assert.match(css, /option,optgroup\s*\{[^}]*background:var\(--at-surface-2\)[^}]*color:var\(--at-text\)/);
 assert.match(css, /--at-touch:44px/);
 assert.match(css, /:focus-visible/);
 assert.match(css, /prefers-reduced-motion:reduce/);
 // Verifica contraste de todos los textos sobre cada superficie, con la fórmula WCAG.
 const color = n => css.match(new RegExp('--at-' + n + ':(#[0-9a-f]{6})'))[1];
 const luminancia = hex => hex.slice(1).match(/../g).map(v => parseInt(v,16)/255).map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4).reduce((s,v,i) => s+v*[.2126,.7152,.0722][i],0);
 for (const texto of ['text','text-secondary','text-muted']) for (const superficie of ['bg','surface-1','surface-2','surface-3']) assert.ok((luminancia(color(texto))+.05)/(luminancia(color(superficie))+.05) >= 4.5, `${texto}/${superficie}`);
});

test('tablas etiquetan cada celda y conservan todas las columnas y controles', () => {
 const tabla = disenarHTML('<table><thead><tr><th>Nombre</th><th>SKU</th><th>Acciones</th></tr></thead><tbody><tr><td>Pieza</td><td>ABC-123</td><td><button data-id="a">Editar</button></td></tr></tbody></table>');
 assert.match(tabla, /class="at-table"/);
 for (const texto of ['Nombre','SKU','Acciones']) assert.ok(tabla.includes(`data-label="${texto}"`));
 assert.match(tabla, /<button data-id="a">Editar<\/button>/);
 for (const html of [tabla, htmlBandejaPedidos([{pedido_id:1,sub_orden_id:2,items:[{nombre_producto:'Pieza',sku:'ABC',cantidad:1}]}]), htmlVentasComisiones([{pedido_id:1,sub_orden_id:2}]), htmlListaPersonal([{nombre:'Ana'}])]) {
  const celdas = [...html.matchAll(/<td\b([^>]*)>/g)]; assert.ok(celdas.length);
  for (const [,atributos] of celdas) assert.match(atributos, /data-label="[^"]+"/);
 }
 const css = leer('styles.css');
 assert.match(css, /content:attr\(data-label\)/);
 assert.match(css, /position:sticky; top:0; background:var\(--at-surface-3\)/);
});

test('permisos, reglas y auditoría tienen etiquetas; claves, ids y JSON solo en detalles cerrados', () => {
 const html = htmlOperadoresInternos(Object.keys(etiquetasPermisos).map(permiso => ({correo:'ana@auto.test',permiso})), Object.keys(etiquetasReglas).map(clave => ({clave,resultado:'revisar',condicion:{interna:true}})));
 const audit = auditoriaUI([{accion:'importar_inventario',ocurrido_en:'2026-11-05T12:00:00Z',actor_nombre:'Ana',detalle:{secreto:1}},{accion:'accion_nueva_secreta',usuario_objetivo:'ID-INTERNO'}]);
 for (const clave of [...Object.keys(etiquetasPermisos).filter(k=>k.includes('_')),...Object.keys(etiquetasReglas).filter(k=>k.includes('_')),'accion_nueva_secreta','ID-INTERNO','secreto']) assert.ok(!visible(html+audit).includes(clave),clave);
 for (const etiqueta of Object.values(etiquetasPermisos)) assert.ok(visible(html).includes(etiqueta));
 assert.match(visible(audit), /Inventario importado/); assert.match(visible(audit), /Acción administrativa/); assert.match(visible(audit), /Actor: Ana/);
 assert.match(audit, /ID-INTERNO/);
 for (const bloque of (html+audit).matchAll(/<details\b([^>]*)>/g)) assert.doesNotMatch(bloque[1], /\bopen\b/);
 assert.doesNotMatch((html+audit).replace(/<details\b[\s\S]*?<\/details>/g,''), /<pre>|&quot;|\{\s*&quot;/);
 const equipo = htmlEquipo({},[{accion:'desconocida_clave',detalle:{interno:1}}]);
 assert.doesNotMatch(visible(equipo), /desconocida_clave|interno/);
});

test('fechas legibles en español, sin null, undefined o fecha inválida', () => {
 const iso='2026-11-05T12:00:00Z';
 assert.equal(fechaUI(iso),new Intl.DateTimeFormat('es-MX',{dateStyle:'medium',timeStyle:'short'}).format(new Date(iso)));
 for (const valor of [null,undefined,'invalida','']) assert.equal(fechaUI(valor),'—');
 assert.doesNotMatch(visible(htmlEquipo({miembros:[{nombre:'Ana',desde:'invalida'}]})), /null|undefined|Invalid Date/);
});

test('pendientes solo para personal del negocio seleccionado en Dashboard y Pedidos', () => {
 const fuente=leer('inventory-excel.js');
 const funcion=fuente.slice(fuente.indexOf('export function mostrarPendientesERP()')).replace('export ','');
 const ctx={currentRole:'empleado',currentUser:{id:'u'},usuarioNegocios:'u',negocioActivo:7,negociosDisponibles:[{refaccionariaId:7}],pestañaActivaERP:'dashboard'};
 runInNewContext(funcion,ctx);
 for (const tab of ['dashboard','pedidos','inventory','ventas','equipo','operadores','horario','import','altas','personal']) {
  ctx.pestañaActivaERP=tab;
  assert.equal(ctx.mostrarPendientesERP(),['dashboard','pedidos'].includes(tab));
 }
 ctx.pestañaActivaERP='dashboard'; ctx.currentRole='superadmin'; assert.equal(ctx.mostrarPendientesERP(),false);
 ctx.currentRole='empleado'; ctx.negocioActivo=9; assert.equal(ctx.mostrarPendientesERP(),false);
 ctx.negocioActivo=7; ctx.usuarioNegocios='otra'; assert.equal(ctx.mostrarPendientesERP(),false);
});

test('no-personal no consulta RPC ni muestra error o resumen de pendientes', async () => {
 const fuente=leer('notificaciones.js');
 const fn=fuente.slice(fuente.indexOf('export async function actualizarPendientes(id)')).replace('export ','');
 const nodo={textContent:'anterior'}, panel={hidden:false};
 const contexto={consultaPendientes:0,currentUser:{id:'u'},negocioPendientes:null,el:id=>id==='erp-pendientes'?panel:nodo,window:{ERPModule:{mostrarPendientesERP:()=>false}},supabaseClient:{rpc(){assert.fail('No debe consultar pendientes ajenos');}}};
 runInNewContext(fn,contexto); await contexto.actualizarPendientes(7);
 assert.equal(panel.hidden,true); assert.equal(nodo.textContent,'');
});

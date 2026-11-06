import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as core from '../contacto-servicio-core.js';
import { huella, detectarEventos } from '../avisos-core.js';
import { crearPlantilla, destinoNotificacion } from '../notificaciones-core.js';
import { htmlMisSolicitudes, htmlBandejaProveedor } from '../servicios-core.js';
const leer = f => readFileSync(new URL('../'+f,import.meta.url),'utf8');
function navegador(responder = async () => ({}), lado = 'cliente') {
  const llamadas=[], logs=[], eventos=new Map(), estado={textContent:''};
  const campos={ '[data-contacto-consentimiento]':{checked:false}, '[data-contacto-telefono]':{value:'8112345678'}, '[data-contacto-minutos]':{value:''}, '[data-contacto-resultado]':estado,
    ol:{children:[],prepend(li){this.children.unshift(li);},get lastElementChild(){return {remove:()=>this.children.pop()};}} };
  const tarjeta={dataset:{contactoId:'9',contactoLado:lado},isConnected:true,hidden:false,innerHTML:'',
    querySelector:s=>campos[s],replaceChildren(){this.innerHTML='';}};
  const document={addEventListener:(k,f)=>eventos.set(k,f),querySelectorAll:()=>lado==='cliente'?[tarjeta]:[],createElement:()=>({textContent:''})};
  let uid=0;
  const contexto={...core,document,window:{addEventListener(){}},console:{warn:(...a)=>logs.push(a),log:(...a)=>logs.push(a),error:(...a)=>logs.push(a)},crypto:{randomUUID:()=>`00000000-0000-4000-8000-${String(++uid).padStart(12,'0')}`},currentUser:{id:'cliente'},
    supabaseClient:{rpc:async(n,p)=>{llamadas.push({n,p:{...p}});return responder(n,p);}}};
  const fuente=leer('servicios-solicitud.js').replace(/^import[\s\S]*?from '[^']+';\n/gm,'').replace(/^export /gm,'');
  runInNewContext(fuente+"\nusuario=currentUser; globalThis.api={operarContacto,cargarContactosCliente,capturarBorradores,restaurarBorradores,cerrarSesion(){versionSesion++;usuario=null;}};",contexto);
  const boton=(accion,codigo='confirmar_punto')=>({dataset:{contactoAccion:accion,codigo},disabled:false,textContent:'Aviso',closest:()=>tarjeta});
  return {api:contexto.api,tarjeta,campos,boton,llamadas,logs,estado};
}
test('consentimiento explícito desmarcado, teléfono tel y advertencia de verificación exacta',()=>{
 const h=core.htmlContacto('cliente',{telefono:'8187654321',nombre_comercial:'Auxilio',telefono_verificado:false,compartido:true,ultimos_dos:'78'});
 assert.match(h,/type="checkbox" data-contacto-consentimiento/); assert.doesNotMatch(h,/\bchecked\b/);
 assert.ok(h.includes(core.CONSENTIMIENTO_CONTACTO)); assert.match(h,/href="tel:8187654321"/);
 assert.match(h,/Teléfono registrado por el negocio/); assert.match(h,/inputmode="tel" autocomplete="tel"/);
 assert.doesNotMatch(core.htmlContacto('cliente',{telefono:'<script>'}),/href="tel:/);
 assert.doesNotMatch(core.htmlContacto('cliente',{telefono_verificado:true}),/Teléfono registrado/);
 assert.match(core.htmlContacto('prestador',{}),/El cliente no compartió su teléfono/);
});
test('minutos solo por selección explícita; ninguna estimación inferida y lados cerrados',async()=>{
 const n=navegador(async()=>({data:{codigo:'llegada_estimada',minutos:15}}),'prestador');
 const b=n.boton('mensaje','llegada_estimada'); await n.api.operarContacto(b);
 assert.equal(n.llamadas.length,0); assert.match(n.estado.textContent,/Selecciona los minutos/);
 n.campos['[data-contacto-minutos]'].value='15'; await n.api.operarContacto(b);
 assert.equal(n.llamadas[0].p.p_minutos,15); assert.match(n.campos.ol.children[0].textContent,/~15 min/);
 assert.equal(core.minutosContacto('inconveniente','15'),null);
 assert.ok(!core.codigosContacto('cliente').includes('llegada_estimada'));
 assert.match(core.htmlContacto('prestador'),/<option value="">Selecciona minutos/);
 assert.doesNotMatch(core.htmlContacto('prestador'),/\bselected\b/);
});
test('ver contacto solo bajo demanda, retirado y compartir con booleano; sin teléfono en console',async()=>{
 const n=navegador(async()=>({data:{telefono:'8112345678',compartido:true}}),'prestador');
 await n.api.cargarContactosCliente(); assert.equal(n.llamadas.length,0);
 await n.api.operarContacto(n.boton('ver')); assert.equal(n.llamadas[0].n,'proveedor_contacto_servicio'); assert.match(n.tarjeta.innerHTML,/tel:8112345678/);
 const c=navegador(async()=>({data:{compartido:false}})); await c.api.operarContacto(c.boton('compartir'));
 assert.equal(c.llamadas[0].p.p_consentimiento,false);
 await c.api.operarContacto(c.boton('retirar')); assert.equal(c.llamadas[1].n,'cliente_retirar_telefono');
 assert.deepEqual(n.logs,[]); assert.deepEqual(c.logs,[]);
});
test('RPC ausente oculta tarjeta; rechazo elimina teléfono; fallo de red reintenta misma clave y payload',async()=>{
 for(const code of ['PGRST202','42883','42501']) {
  const n=navegador(async()=>({error:{code,message:'privado 8112345678'}}),'prestador'); n.tarjeta.innerHTML='tel:8112345678';
  await n.api.operarContacto(n.boton('ver')); assert.equal(n.tarjeta.hidden,true); assert.equal(n.tarjeta.innerHTML,''); assert.deepEqual(n.logs,[]);
 }
 let intentos=0;
 const n=navegador(async()=>++intentos===1?{error:{code:'RED',message:'8112345678'}}:{data:{codigo:'confirmar_punto'}});
 const b=n.boton('mensaje'); await n.api.operarContacto(b); await n.api.operarContacto(b);
 assert.deepEqual(n.llamadas[0].p,n.llamadas[1].p); assert.equal(b.contactoPendiente,null); assert.deepEqual(n.logs,[]);
 await n.api.operarContacto(b); assert.notEqual(n.llamadas[1].p.p_clave,n.llamadas[2].p.p_clave);
});
test('límites en español y respuesta de otra sesión no dibuja teléfono',async()=>{
 const n=navegador(async()=>({error:{code:'22023',message:'limite_mensajes'}})); await n.api.operarContacto(n.boton('mensaje'));
 assert.match(n.estado.textContent,/Espera/); assert.doesNotMatch(n.estado.textContent,/limite_mensajes/);
 let resolver;
 const c=navegador(()=>new Promise(r=>resolver=r),'prestador');
 const tarea=c.api.operarContacto(c.boton('ver')); c.api.cerrarSesion(); resolver({data:{telefono:'8112345678'}}); await tarea;
 assert.doesNotMatch(c.tarjeta.innerHTML,/8112345678/);
});
test('tarjetas solo activas y asignadas; controles de 44 px con ajuste móvil',()=>{
 for(const estado of ['abierta','cancelada_cliente','completada','vencida']) assert.doesNotMatch(htmlMisSolicitudes([{id:1,estado}]),/data-contacto-id/);
 assert.match(htmlMisSolicitudes([{id:1,estado:'aceptada'}]),/data-contacto-id/);
 assert.doesNotMatch(htmlBandejaProveedor({abiertas:[{id:1,estado:'abierta'}]}),/data-contacto-id/);
 const css=leer('styles.css'); assert.match(css,/\.contacto-servicio button[^}]*min-height:44px/); assert.match(css,/\.contacto-rapidos[^}]*flex-wrap:wrap/);
});

test('servicio_mensaje usa plantilla y etiqueta compartidas, sin teléfono ni dedupe por estado',()=>{
 const aviso={id:5,evento:'servicio_mensaje',entidad_id:'9',tipo_negocio:null,datos:{solicitud:9,codigo:'confirmar_punto',telefono:'8112345678'}};
 const plantilla=crearPlantilla('servicio_mensaje',aviso.datos,'https://local.invalid/');
 assert.match(plantilla.asunto,/Mensaje del servicio/); assert.doesNotMatch(JSON.stringify(plantilla),/8112345678/);
 const eventos=detectarEventos('notificaciones',{},huella('notificaciones',[aviso]));
 assert.equal(eventos.length,1); assert.match(eventos[0].texto,/Mensaje del servicio/);
 assert.equal(destinoNotificacion(aviso),'auxilio'); assert.equal(destinoNotificacion({...aviso,tipo_negocio:'establecimiento'}),'prestador');
});
test('el repintado del sondeo conserva en memoria lo que se está escribiendo',()=>{
 const n=navegador();
 const tarjetaCon=(id,campos)=>({dataset:{contactoId:id},querySelectorAll:()=>campos});
 const antes=[{type:'tel',value:'811 234'},{type:'checkbox',checked:true},{type:'select-one',value:''}];
 const borradores=n.api.capturarBorradores({querySelectorAll:()=>[tarjetaCon('9',antes),tarjetaCon('10',[{type:'tel',value:''},{type:'checkbox',checked:false}])]});
 assert.equal(borradores.size,1);
 const despues=[{type:'tel',value:''},{type:'checkbox',checked:false},{type:'select-one',value:''}];
 n.api.restaurarBorradores({querySelectorAll:()=>[tarjetaCon('9',despues)]},borradores);
 assert.equal(despues[0].value,'811 234'); assert.equal(despues[1].checked,true);
 assert.equal(n.api.capturarBorradores(null).size,0);
});
test('fuera de DEMO no se ofrece compartir el teléfono privado',()=>{
 const h=core.htmlContacto('cliente',{telefono:'8187654321',puede_compartir:false});
 assert.doesNotMatch(h,/data-contacto-consentimiento|data-contacto-telefono/); assert.match(h,/todavía no está disponible/); assert.match(h,/tel:8187654321/);
 assert.match(core.htmlContacto('cliente',{puede_compartir:true}),/data-contacto-consentimiento/);
 assert.match(core.errorContacto({message:'contacto_privado_no_disponible'}),/todavía no está disponible/);
});

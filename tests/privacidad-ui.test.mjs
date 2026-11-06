import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as core from '../privacidad-core.js';
const leer = f => readFileSync(new URL('../'+f,import.meta.url),'utf8');
class Elemento {
 constructor(tag='div'){this.tagName=tag;this.children=[];this.listeners={};this.hidden=false;this.value='';this.textContent='';this.disabled=false;this.attrs={};this.classList={add(){},remove(){}};}
 append(...n){this.children.push(...n);} prepend(n){this.children.unshift(n);} replaceChildren(...n){this.children=n;}
 addEventListener(k,f){this.listeners[k]=f;} setAttribute(k,v){this.attrs[k]=v;} getAttribute(k){return this.attrs[k]??null;} focus(){} reportValidity(){return true;}
 async click(){return this.listeners.click?.();} remove(){}
}
const todos=e=>[e,...e.children.filter(x=>typeof x==='object').flatMap(todos)];
function navegador(responder=()=>({})) {
 const elementos=Object.fromEntries(['privacidad-panel','privacidad-contenido','privacidad-estado','privacidad-titulo','privacidad-cerrar','privacidad-abrir','privacidad-operador','privacidad-operador-acceso','erp-modal'].map(id=>[id,new Elemento()]));
 const document={readyState:'complete',activeElement:new Elemento(),getElementById:id=>elementos[id],createElement:t=>new Elemento(t)};
 const llamadas=[],confirmaciones=[];
 const contexto={...core,document,window:{addEventListener(){}},console,Date,
 confirmar:async o=>(confirmaciones.push(o),false),solicitarTexto:async()=>null,conDisparador:async(k,t)=>t(),
 supabaseClient:{rpc:async(n,p)=>{llamadas.push([n,p]);return responder(n,p);},auth:{signOut:async()=>{}}}};
 const fuente=leer('privacidad.js').replace(/^import .*;\n/gm,'').replace(/^export /gm,'');
 runInNewContext(fuente+'\nglobalThis.api={abrirPrivacidad,abrirOperadorArco,actualizarAccesoArco};',contexto);
 return {api:contexto.api,elementos,llamadas,confirmaciones};
}
const respuestas=(n)=>({data:({documentos_legales_vigentes:[{clave:'consentimiento_promociones',version:'b1',tipo:'consentimiento',estado:'borrador'}],mis_aceptaciones:[],arco_mis_solicitudes:[],cuenta_estado:{estado:'activa'},mis_permisos_internos:{permisos:[]},cuenta_impedimentos_cancelacion:[]})[n]});
test('DOM: borrador visible y todas las casillas sin premarcar',async()=>{
 const n=navegador(respuestas);await n.api.abrirPrivacidad();const nodos=todos(n.elementos['privacidad-contenido']);
 assert.ok(nodos.some(x=>x.textContent===core.FRANJA_BORRADOR));const checks=nodos.filter(x=>x.type==='checkbox');assert.ok(checks.length>1);assert.ok(checks.every(c=>c.checked===false));
 await nodos.find(x=>x.textContent==='Registrar consentimiento').click();assert.ok(!n.llamadas.some(([nombre])=>nombre==='aceptar_documento'));
});
test('DOM: desactivar requiere confirmación peligro antes de llamar RPC',async()=>{
 const n=navegador(respuestas);await n.api.abrirPrivacidad();await todos(n.elementos['privacidad-contenido']).find(x=>x.textContent==='Desactivar mi cuenta').click();
 assert.equal(n.confirmaciones[0].peligro,true);assert.ok(!n.llamadas.some(([nombre])=>nombre==='cuenta_desactivar'));
});
test('DOM: operador oculto sin permiso; ausencia RPC degrada con explicación',async()=>{
 const n=navegador(respuestas);await n.api.actualizarAccesoArco();assert.equal(n.elementos['privacidad-operador'].hidden,true);
 const s=navegador(()=>({error:{code:'PGRST202'}}));await s.api.abrirPrivacidad();assert.match(s.elementos['privacidad-estado'].textContent,/todavía no están disponibles/);
 assert.equal(core.puedeAtenderArco({superadmin:true}),true);assert.equal(core.puedeAtenderArco({permisos:['atender_arco']}),true);
 for(const code of ['42883','PGRST202'])assert.equal(core.esRPCausente({code}),true);
 assert.match(core.mensajePrivacidad({message:'autenticacion_reciente_requerida'}),/vuelve a iniciar sesión/);
});
test('descarga JSON con Blob y URL revocada; sin almacenamiento persistente',()=>{
 let clicks=0,revocada=false,contenido;
 const e={Blob:class{constructor(v){contenido=v[0];}},URL:{createObjectURL:()=> 'blob:local',revokeObjectURL:()=>{revocada=true;}},setTimeout:f=>f(),document:{body:{append(){}},createElement:()=>({click(){clicks++;},remove(){}})}};
 core.descargarJSON({propio:true},undefined,e);assert.equal(JSON.parse(contenido).propio,true);assert.equal(clicks,1);assert.equal(revocada,true);
 assert.doesNotMatch(leer('privacidad.js')+leer('privacidad-core.js'),/localStorage|sessionStorage/);
});
test('impedimentos legibles y Markdown sin interpretar HTML',()=>{
 for(const codigo of ['pedidos_activos','servicios_activos','admin_unico_personal','admin_unico_operaciones','comisiones_pendientes'])assert.ok(core.describirImpedimento({codigo,conteo:2}).length>40);
 const destino=new Elemento();core.mostrarMarkdownSeguro('# Aviso\n<script>alert(1)</script>',destino,{createElement:t=>new Elemento(t)});assert.equal(destino.children[0].tagName,'h1');assert.equal(destino.children[1].textContent,'<script>alert(1)</script>');
});
test('chat heredado solo en memoria; avisos y ayuda de placas presentes',()=>{
 const app=leer('app.js');assert.doesNotMatch(app,/mensajes_chat/);assert.match(app,/historialChatRespaldo\.push/);
 const html=leer('index.html');assert.ok(html.includes('No es necesario para buscar piezas'));assert.ok(html.split(core.FRANJA_BORRADOR).length>=4);assert.ok(html.includes('privacidad.html?documento=privacidad_integral'));
});
test('chat heredado conserva mensajes en pestaña y descarta respuestas tras cambio de sesión',async()=>{
 const fuente=leer('app.js');
 const historial=fuente.slice(fuente.indexOf('let historialChatRespaldo'),fuente.indexOf('async function consultarIA'));
 const envio=fuente.slice(fuente.indexOf('window.enviarMensaje ='),fuente.indexOf('// ── EXPOSE cargarProductos'));
 const nodos={'chat-mensajes':{innerHTML:''},'chat-input':{value:'Mi pregunta'},'chat-send-btn':{disabled:false,innerHTML:''}};
 let evento,terminar;
 const window={AuthModule:{currentUser:{id:'propio'}},addEventListener:(n,f)=>{evento=f;}};
 const contexto={window,document:{getElementById:id=>nodos[id]},escapeHTML:x=>String(x),showToast(){},consultarIA:()=>new Promise(r=>{terminar=r;}),supabaseClient:{from(){throw new Error('El chat no debe consultar la base');}}};
 runInNewContext(historial+envio,contexto);
 const pendiente=window.enviarMensaje();await Promise.resolve();assert.match(nodos['chat-mensajes'].innerHTML,/Mi pregunta/);terminar('Respuesta propia');await pendiente;assert.match(nodos['chat-mensajes'].innerHTML,/Respuesta propia/);
 nodos['chat-input'].value='Pregunta pendiente';const segunda=window.enviarMensaje();await Promise.resolve();evento();window.AuthModule.currentUser={id:'otro'};terminar('Respuesta que no debe aparecer');await segunda;
 assert.doesNotMatch(nodos['chat-mensajes'].innerHTML,/Respuesta que no debe aparecer/);
});
test('DOM: operador con permiso accede a bandeja y cancelación exige peligro',async()=>{
 const n=navegador(nombre=>nombre==='mis_permisos_internos'?{data:{permisos:['atender_arco']}}:nombre==='arco_bandeja'?{data:[{id:1,folio:'ARCO-1',tipo:'cancelacion',estado:'procedente',correo:'titular@test.local',respuesta_limite:'2026-12-01',dias_restantes:20}]}:respuestas(nombre));
 await n.api.actualizarAccesoArco();assert.equal(n.elementos['privacidad-operador'].hidden,false);
 await n.api.abrirOperadorArco();await todos(n.elementos['privacidad-contenido']).find(x=>x.textContent==='Ejecutar cancelación').click();assert.equal(n.confirmaciones[0].peligro,true);assert.ok(!n.llamadas.some(([nombre])=>nombre==='arco_ejecutar_cancelacion'));
});

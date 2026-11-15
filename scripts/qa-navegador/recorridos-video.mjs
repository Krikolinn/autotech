// AT-QA-2 · Recorridos pausados para el video demostrativo (SOLO STAGING). Editables: aquí no hay credenciales.
// Un mismo pedido DEMO atraviesa los papeles: el cliente lo confirma (recoger en tienda), la refaccionaria lo confirma
// y lo marca listo, el cliente muestra su código de 6 dígitos y la refaccionaria registra la entrega con ese código.
// El cursor y los clics visibles son una capa local de la grabación; las acciones son clics reales en la app.
// Uso: QA_RECORRIDOS=video QA_GRABAR=<carpeta> staging-orquestador.sh qa-navegador ejecutar cliente tienda cliente tienda cliente prestador

const estado = { pedido: null, sub: null, codigo: null, turnoCliente: 0, turnoTienda: 0 };

const CURSOR = `if(!window.__cur){const c=document.createElement('div');c.style.cssText='position:fixed;z-index:2147483647;left:0;top:0;pointer-events:none;will-change:transform';
  c.innerHTML='<svg width="30" height="30" viewBox="0 0 24 24"><path d="M3 2l7 19 2.6-7.4L20 11z" fill="#fff" stroke="#0b1220" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  document.documentElement.appendChild(c);window.__cur={x:820,y:470,el:c};c.style.transform='translate(820px,470px)';
  window.__mover=(x,y,ms)=>new Promise(r=>{const a={x:window.__cur.x,y:window.__cur.y},t0=performance.now();
    const f=t=>{const k=Math.min(1,(t-t0)/ms),e=k<.5?2*k*k:1-Math.pow(-2*k+2,2)/2;window.__cur.x=a.x+(x-a.x)*e;window.__cur.y=a.y+(y-a.y)*e;
      c.style.transform='translate('+window.__cur.x+'px,'+window.__cur.y+'px)';k<1?requestAnimationFrame(f):r();};requestAnimationFrame(f);});
  window.__onda=(x,y)=>{const o=document.createElement('div');o.style.cssText='position:fixed;z-index:2147483646;pointer-events:none;left:'+(x-28)+'px;top:'+(y-28)+'px;width:56px;height:56px;border-radius:50%;border:4px solid #fb923c;background:rgba(251,146,60,.25);transition:transform .6s ease-out,opacity .6s ease-out';
    document.documentElement.appendChild(o);requestAnimationFrame(()=>{o.style.transform='scale(1.8)';o.style.opacity='0';});setTimeout(()=>o.remove(),700);};}`;

// Capa local de demostración (solo en la grabación): fotos ilustrativas con licencia libre (Wikimedia Commons) en las
// tarjetas que muestran «Sin foto»/«Sin imagen», rotuladas «Imagen ilustrativa». No modifica el inventario de staging.
const FOTOS = [
  { re: 'balata', url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/72/Disk_brake_dsc03682.jpg/960px-Disk_brake_dsc03682.jpg', pos: '35% 45%', esc: 1.35 },
  { re: 'disco', url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/72/Disk_brake_dsc03682.jpg/960px-Disk_brake_dsc03682.jpg', pos: '50% 50%', esc: 1 },
  { re: 'amortiguador', url: 'https://upload.wikimedia.org/wikipedia/commons/3/31/Shock_absorber.png', pos: '50% 50%', esc: 1 },
  { re: 'bater', url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/07/Starterbatterie_Blei-Calcium.jpg/960px-Starterbatterie_Blei-Calcium.jpg', pos: '50% 50%', esc: 1 },
  { re: 'afinaci', url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/1/16/Spark_plugs_old_and_replacement_7058.JPG/960px-Spark_plugs_old_and_replacement_7058.JPG', pos: '50% 50%', esc: 1 },
];
export const CAPA_FOTOS = `if(!window.__fotos){window.__fotos=1;const F=${JSON.stringify(FOTOS)};
  const pasar=()=>{for(const s of document.querySelectorAll('span,div,td')){const t=(s.innerText||'').trim();
    if((t!=='Sin foto'&&t!=='Sin imagen')||s.dataset.demo||s.childElementCount>2||!s.getClientRects().length)continue;
    let f=null;for(let a=s.parentElement,n=0;a&&n<7&&!f;a=a.parentElement,n++){const tx=a.innerText||'';f=F.find(x=>new RegExp(x.re,'i').test(tx));if(f&&!/DEMO/.test(tx))f=null;}if(!f)continue;
    const r=s.getBoundingClientRect(),chica=r.width<140;const b=document.createElement('div');b.dataset.demo=1;
    b.style.cssText='position:relative;overflow:hidden;background:#fff;border-radius:inherit;width:'+(chica?r.width+'px':'100%')+';height:'+(chica?r.height+'px':'100%')+';min-height:'+(chica?0:180)+'px';
    b.innerHTML='<img src="'+f.url+'" style="width:100%;height:100%;object-fit:cover;object-position:'+f.pos+';transform:scale('+f.esc+');transform-origin:'+(f.org||f.pos)+'"><span style="position:absolute;left:'+(chica?3:8)+'px;bottom:'+(chica?3:8)+'px;font:600 '+(chica?8:11)+'px Inter,sans-serif;color:#fff;background:rgba(0,0,0,.65);padding:1px 6px;border-radius:5px">'+(chica?'Ilustrativa':'Imagen ilustrativa')+'</span>';
    s.replaceWith(b);}};pasar();setInterval(pasar,120);}`;
// Mapa base real para la grabación: la configuración de staging no tiene clave de MapTiler y la app muestra su vista
// esquemática. Se toma la instancia de Leaflet de la app y se agregan teselas de OpenStreetMap (estilo oscuro por CSS) con atribución.
export const CAPA_MAPA = `if(!window.__mapaDemo&&window.L){window.__mapaDemo=1;const o=L.map;L.map=function(...a){const m=o.apply(this,a);window.__mapa=m;return m;};}`;
export const ACTIVAR_MAPA = `const m=window.__mapa;if(!m)return false;
  m.addLayer(L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,className:'teselas-demo',attribution:'&copy; colaboradores de OpenStreetMap · capa de demostración'}));
  const st=document.createElement('style');st.textContent='.teselas-demo{filter:invert(1) hue-rotate(180deg) brightness(.92) contrast(.95)}';document.head.appendChild(st);
  document.getElementById('ecosystem-map')?.classList.remove('ecosystem-map--sin-base');const e=document.getElementById('ecosystem-map-estado');if(e)e.classList.add('hidden');
  m.invalidateSize();const pts=[];m.eachLayer(l=>{if(l.getLatLng)pts.push(l.getLatLng());});if(pts.length)m.fitBounds(L.latLngBounds(pts).pad(0.35));return pts.length;`;

/** Lleva el cursor al elemento (expresión JS que lo devuelve), muestra la onda y hace clic real. */
async function clic(pag, buscar, { pausa = 900, sinClic = false } = {}) {
  await pag.evaluar(`${CURSOR}; ${CAPA_FOTOS}; ${CAPA_MAPA}; return true;`);
  const ok = await pag.evaluar(`const e=(${buscar}); if(!e) return false; e.scrollIntoView({block:'center',behavior:'smooth'}); return true;`);
  if (!ok) throw new Error(`no se encontró: ${buscar.slice(0, 80)}`);
  await pag.esperar(650);
  await pag.evaluar(`const e=(${buscar}); const r=e.getBoundingClientRect(); const x=r.left+Math.min(r.width/2,140), y=r.top+r.height/2;
    await window.__mover(x,y,700); window.__onda(x,y); ${sinClic ? '' : 'e.focus?.(); e.click();'} return true;`);
  await pag.esperar(pausa);
}
async function teclear(pag, texto, ms = 95) {
  for (const ch of texto) { await pag.escribir(ch); await pag.esperar(ms); }
}
const porTexto = (sel, patron) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find(x=>x.getClientRects().length && new RegExp(${JSON.stringify(patron)},'i').test(x.innerText))`;
const tarjetaPedido = () => `[...document.querySelectorAll('#erp-pedidos-lista article')].find(a=>a.innerText.includes('Pedido #${estado.pedido} '))`;
const aceptarDialogo = (pag) => clic(pag, `[...document.querySelectorAll('.dialogos-panel .dialogos-acciones button[type=submit]')].pop()`, { pausa: 2500 });
const desplazar = (pag, sel, y) => pag.evaluar(`const e=document.querySelector(${JSON.stringify(sel)}); (e||window).scrollBy({top:${y},behavior:'smooth'}); return true;`);

async function abrirComprobante(pag) {
  await clic(pag, `document.querySelector('#auth-controls button[aria-label="Mi cuenta"]')`, { pausa: 1500 });
  await clic(pag, `document.getElementById('tab-btn-pedidos')`, { pausa: 2000 });
  await clic(pag, `document.querySelector('#order-history-list [onclick*="abrirComprobante(${estado.pedido})"]')`, { pausa: 2500 });
}

async function cliente(pag) {
  const turno = ++estado.turnoCliente;
  if (turno === 1) {
    await pag.esperar(2500);
    await clic(pag, `document.getElementById('search-input')`, { pausa: 400 });
    await teclear(pag, 'balatas');
    await pag.evaluar(`document.getElementById('search-input').dispatchEvent(new Event('input',{bubbles:true})); return true;`);
    await pag.esperar(2500);
    await desplazar(pag, null, 380); await pag.esperar(2000);
    await clic(pag, `[...document.querySelectorAll('[onclick*="agregarAlCarritoPorId"]')].find(b=>b.getClientRects().length && /Balatas delanteras/i.test(b.closest('article,.at-card,div')?.innerText||''))
      || [...document.querySelectorAll('[onclick*="agregarAlCarritoPorId"]')].find(b=>b.getClientRects().length)`, { pausa: 2200 });
    await clic(pag, `document.querySelector('#auth-controls button[aria-label="Carrito"]')`, { pausa: 3000 });
    await clic(pag, porTexto('#cart-panel button', 'Revisar y confirmar pedido'), { pausa: 2500 });
    await clic(pag, `document.getElementById('opt-tienda')`, { pausa: 3000 });
    await desplazar(pag, '#checkout-modal', 500); await pag.esperar(2500);
    for (let i = 0; i < 3 && !estado.pedido; i++) {
      await clic(pag, `document.getElementById('btn-confirm-checkout')`, { pausa: 3500 });
      estado.pedido = await pag.evaluar(`return Number((document.body.innerText.match(/Pedido #(\\d+) registrado/)||[])[1])||null;`);
    }
    if (!estado.pedido) throw new Error('el pedido DEMO no se registró');
    pag.registrar('video · cliente confirma pedido', 'PASA', `pedido DEMO #${estado.pedido}`);
    await pag.esperar(1500);
    await abrirComprobante(pag);
    await desplazar(pag, '#comprobante-modal, [id*=comprobante]', 300); await pag.esperar(3000);
    return;
  }
  if (turno === 2) {
    await pag.esperar(1500);
    await abrirComprobante(pag);
    estado.sub = await pag.evaluar(`return document.querySelector('[onclick*="verCodigoEntrega"]')?.getAttribute('onclick').match(/\\((\\d+)/)?.[1] ?? null;`);
    if (!estado.sub) throw new Error('el comprobante no ofrece código de entrega');
    await clic(pag, `document.querySelector('[onclick*="verCodigoEntrega"]')`, { pausa: 2500 });
    estado.codigo = await pag.evaluar(`return (document.getElementById('codigo-entrega-${estado.sub}')?.innerText.match(/\\b\\d{6}\\b/)||[])[0]||null;`);
    if (!estado.codigo) throw new Error('no apareció el código de 6 dígitos');
    pag.registrar('video · cliente muestra código de entrega', 'PASA', 'código de 6 dígitos visible en el comprobante');
    await pag.esperar(3500);
    return;
  }
  // Turno 3: el pedido entregado y, después, los servicios automotrices y el mapa.
  await pag.esperar(1500);
  await abrirComprobante(pag);
  const entregado = await pag.evaluar(`return /Entregad/i.test(document.body.innerText);`);
  pag.registrar('video · cliente ve pedido entregado', entregado ? 'PASA' : 'FALLA');
  await pag.esperar(3500);
  await pag.evaluar(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); return true;`);
  await pag.evaluar(`for (const id of ['account-modal']) document.getElementById(id)?.classList.add('hidden'); document.querySelectorAll('[id*=comprobante]').forEach(e=>e.classList?.add('hidden')); return true;`);
  await pag.esperar(800);
  await clic(pag, `document.getElementById('nav-link-auxilio')`, { pausa: 3500 });
  await desplazar(pag, null, 350); await pag.esperar(3000);
  await clic(pag, `document.getElementById('btn-nav-mapa') || document.getElementById('hero-badge-red')`, { pausa: 1500 });
  const puntos = await pag.evaluar(ACTIVAR_MAPA);
  pag.registrar('video · mapa con calles (capa de demostración)', puntos ? 'PASA' : 'FALLA', `${puntos} marcadores`);
  await pag.esperar(3500);
  await clic(pag, `document.querySelector('.leaflet-control-zoom-in')`, { pausa: 2000 });
  await clic(pag, `[...document.querySelectorAll('.leaflet-marker-icon, path.leaflet-interactive')].find(m=>{const r=m.getBoundingClientRect(); return r.width&&r.top>150&&r.top<800;})`, { pausa: 3500 });
}

async function tienda(pag) {
  const turno = ++estado.turnoTienda;
  await pag.esperar(1500);
  await clic(pag, `document.querySelector('[onclick*="erp-modal"]')`, { pausa: 2500 });
  if (turno === 1) {
    await clic(pag, `document.getElementById('erp-tab-btn-inventory')`, { pausa: 3000 });
    await clic(pag, `document.getElementById('inventory-search')`, { pausa: 300 });
    await teclear(pag, 'Balatas');
    await pag.evaluar(`document.getElementById('inventory-search').dispatchEvent(new Event('input',{bubbles:true})); return true;`);
    await pag.esperar(2500);
  }
  await clic(pag, `document.getElementById('erp-tab-btn-pedidos')`, { pausa: 3000 });
  if (!(await pag.evaluar(`return !!(${tarjetaPedido()});`))) throw new Error(`el pedido #${estado.pedido} no aparece en la bandeja`);
  await pag.evaluar(`(${tarjetaPedido()}).scrollIntoView({block:'center',behavior:'smooth'}); return true;`); await pag.esperar(2500);
  if (turno === 1) {
    await clic(pag, `[...(${tarjetaPedido()}).querySelectorAll('button')].find(b=>/^Confirmar$/.test(b.innerText.trim()))`, { pausa: 1200 });
    await teclear(pag, '24', 200);
    await aceptarDialogo(pag);
    await pag.evaluar(`(${tarjetaPedido()})?.scrollIntoView({block:'center',behavior:'smooth'}); return true;`); await pag.esperar(2000);
    await clic(pag, `[...(${tarjetaPedido()}).querySelectorAll('button')].find(b=>/lista para recoger/i.test(b.innerText))`, { pausa: 1200 });
    await aceptarDialogo(pag);
    await pag.evaluar(`(${tarjetaPedido()})?.scrollIntoView({block:'center',behavior:'smooth'}); return true;`); await pag.esperar(3000);
    const listo = await pag.evaluar(`return /Lista para recoger/i.test((${tarjetaPedido()})?.innerText||'');`);
    pag.registrar('video · refaccionaria confirma y marca lista', listo ? 'PASA' : 'FALLA');
    return;
  }
  await clic(pag, `document.getElementById('erp-codigo-entrega-${estado.sub}')`, { pausa: 400 });
  await teclear(pag, estado.codigo, 220);
  await pag.esperar(800);
  await clic(pag, `[...(${tarjetaPedido()}).querySelectorAll('button')].find(b=>/Confirmar entrega/.test(b.innerText))`, { pausa: 1500 });
  if (await pag.evaluar(`return !!document.querySelector('.dialogos-panel');`)) await aceptarDialogo(pag);
  await pag.esperar(2500);
  await pag.evaluar(`(${tarjetaPedido()})?.scrollIntoView({block:'center',behavior:'smooth'}); return true;`); await pag.esperar(2500);
  const entregado = await pag.evaluar(`return /Entregad/i.test((${tarjetaPedido()})?.innerText||'');`);
  pag.registrar('video · refaccionaria registra entrega con código', entregado ? 'PASA' : 'FALLA');
  await clic(pag, `document.getElementById('erp-tab-btn-ventas')`, { pausa: 3500 });
}

async function prestador(pag) {
  await pag.esperar(1500);
  await clic(pag, `document.getElementById('servicios-panel')`, { pausa: 3000 });
  await clic(pag, `document.getElementById('servicios-disponible')`, { pausa: 1500, sinClic: true });
  await desplazar(pag, '#servicios-proveedor-modal > div, #servicios-proveedor-modal', 400); await pag.esperar(2000);
  await clic(pag, `document.getElementById('servicios-bandeja-actualizar')`, { pausa: 3500 });
  pag.registrar('video · panel del prestador', 'PASA');
}

export const RECORRIDOS_VIDEO = Object.freeze({ cliente, tienda, prestador });

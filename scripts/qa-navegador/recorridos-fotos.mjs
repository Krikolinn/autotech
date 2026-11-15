// AT-CAT-10 · Recorridos de navegador real para las fotos del vendedor (SOLO STAGING). Editables: sin credenciales.
// tienda: si su producto DEMO no tiene foto de prueba activa, rechaza un archivo inválido y sube una imagen de prueba
//         generada en el navegador (queda pendiente); si ya hay una aprobada, la retira desde el ERP.
// cliente: busca la pieza en el catálogo y registra si la tarjeta muestra la foto del vendedor o «Sin foto».
const PRODUCTO = 'DEMO · Balatas delanteras cerámicas';

const esperarQue = async (pag, cond, ms = 10000) => {
  for (let t = 0; t < ms; t += 400) { if (await pag.evaluar(`return !!(${cond});`)) return true; await pag.esperar(400); }
  return false;
};
const paso = async (pag, nombre, fn) => {
  try { const r = await fn(); if (r) pag.registrar(nombre, r[0], r[1]); } catch (e) { pag.registrar(nombre, 'FALLA', String(e.message).slice(0, 160)); }
};

// Archivo en el navegador (sin disco): imagen JPEG generada en un lienzo, o un GIF para probar el rechazo.
const PONER_ARCHIVO = (tipo) => `const input=document.getElementById('fotos-producto-archivo');
  let archivo;
  if ('${tipo}'==='gif') archivo=new File([new Uint8Array([71,73,70,56,57,97,1,0,1,0,0,0,0,44,0,0,0,0,1,0,1,0,0,2,2,68,1,0,59])],'prueba.gif',{type:'image/gif'});
  else { const c=document.createElement('canvas'); c.width=1200; c.height=900; const g=c.getContext('2d');
    const gr=g.createLinearGradient(0,0,1200,900); gr.addColorStop(0,'#1e293b'); gr.addColorStop(1,'#0f172a'); g.fillStyle=gr; g.fillRect(0,0,1200,900);
    g.fillStyle='#f97316'; g.font='bold 64px sans-serif'; g.fillText('PRUEBA E2E · AT-CAT-10',120,430); g.fillStyle='#22d3ee'; g.font='36px sans-serif'; g.fillText('Imagen de verificación de staging; se elimina al terminar',120,510);
    const blob=await new Promise(ok=>c.toBlob(ok,'image/jpeg',0.9)); archivo=new File([blob],'prueba-e2e.jpg',{type:'image/jpeg'}); }
  const dt=new DataTransfer(); dt.items.add(archivo); input.files=dt.files; input.dispatchEvent(new Event('change',{bubbles:true})); return archivo.size;`;

async function tienda(pag) {
  await paso(pag, 'abrir gestor de fotos del producto DEMO', async () => {
    await pag.evaluar(`document.querySelector('[onclick*="erp-modal"]').click(); return true;`);
    await esperarQue(pag, `document.getElementById('erp-tab-btn-inventory')?.offsetParent`);
    await pag.evaluar(`document.getElementById('erp-tab-btn-inventory').click(); return true;`);
    if (!await esperarQue(pag, `[...document.querySelectorAll('[onclick*="abrirFotosProductoERP"]')].some(b=>b.getAttribute('onclick').includes(${JSON.stringify(PRODUCTO)}))`)) return ['FALLA', 'sin botón de fotos para el producto'];
    await pag.evaluar(`[...document.querySelectorAll('[onclick*="abrirFotosProductoERP"]')].find(b=>b.getAttribute('onclick').includes(${JSON.stringify(PRODUCTO)})).click(); return true;`);
    if (!await esperarQue(pag, `document.querySelector('#fotos-producto-cuerpo .foto-gestor__ayuda, #fotos-producto-cuerpo .foto-gestor__vacio')`)) return ['FALLA', 'el gestor no cargó'];
    return ['PASA', await pag.foto('01_gestor')];
  });
  const aprobada = await pag.evaluar(`return [...document.querySelectorAll('#fotos-producto-cuerpo .foto-gestor__item')].some(i=>/Aprobada/.test(i.innerText));`).catch(() => false);
  if (aprobada) {
    await paso(pag, 'retirar la foto aprobada desde el ERP', async () => {
      await pag.evaluar(`[...document.querySelectorAll('#fotos-producto-cuerpo .foto-gestor__item')].find(i=>/Aprobada/.test(i.innerText)).querySelector('[data-accion="retirar"]').click(); return true;`);
      await pag.esperar(600);
      await pag.evaluar(`[...document.querySelectorAll('.dialogos-panel .dialogos-acciones button[type=submit]')].pop()?.click(); return true;`);
      const ok = await esperarQue(pag, `![...document.querySelectorAll('#fotos-producto-cuerpo .foto-gestor__item')].some(i=>/Aprobada/.test(i.innerText))`);
      return [ok ? 'PASA' : 'FALLA', await pag.foto('04_retirada')];
    });
    return;
  }
  await paso(pag, 'rechazo de formato no permitido con mensaje claro', async () => {
    await pag.evaluar(PONER_ARCHIVO('gif'));
    await pag.evaluar(`document.getElementById('fotos-producto-declaracion').checked=true; document.getElementById('fotos-producto-enviar').click(); return true;`);
    await pag.esperar(800);
    const msg = await pag.evaluar(`return document.getElementById('fotos-producto-error').innerText;`);
    return [/JPEG, PNG o WebP/.test(msg) ? 'PASA' : 'FALLA', msg];
  });
  await paso(pag, 'sin declaración de pieza exacta no se envía', async () => {
    await pag.evaluar(PONER_ARCHIVO('jpeg'));
    await pag.evaluar(`document.getElementById('fotos-producto-declaracion').checked=false; document.getElementById('fotos-producto-enviar').click(); return true;`);
    await pag.esperar(800);
    const msg = await pag.evaluar(`return document.getElementById('fotos-producto-error').innerText;`);
    return [/ilustrativas/.test(msg) ? 'PASA' : 'FALLA', msg];
  });
  await paso(pag, 'subida con vista previa queda pendiente de revisión', async () => {
    await pag.evaluar(`document.getElementById('fotos-producto-declaracion').checked=true; return true;`);
    await pag.esperar(400);
    const previa = await pag.evaluar(`return !document.getElementById('fotos-producto-previa').hidden;`);
    const f1 = await pag.foto('02_vista_previa');
    await pag.evaluar(`document.getElementById('fotos-producto-enviar').click(); return true;`);
    const ok = await esperarQue(pag, `[...document.querySelectorAll('#fotos-producto-cuerpo .foto-gestor__item')].some(i=>/Pendiente de revisión/.test(i.innerText) && i.querySelector('img')?.complete)`, 20000);
    return [ok && previa ? 'PASA' : 'FALLA', `${previa ? 'vista previa visible' : 'sin vista previa'} · ${f1} · ${await pag.foto('03_pendiente')}`];
  });
}

async function cliente(pag) {
  await paso(pag, 'catálogo: tarjeta de la pieza', async () => {
    await pag.evaluar(`const e=document.getElementById('search-input'); e.scrollIntoView({block:'center'}); e.value='balatas delanteras'; e.dispatchEvent(new Event('input',{bubbles:true})); return true;`);
    await pag.esperar(2500);
    const estado = await pag.evaluar(`const t=[...document.querySelectorAll('article.product-card')].find(a=>a.innerText.includes(${JSON.stringify(PRODUCTO)}));
      if(!t) return 'sin tarjeta'; t.scrollIntoView({block:'center'});
      return t.querySelector('.foto-vendedor-sello') && t.querySelector('img')?.naturalWidth ? 'con foto del vendedor aprobada' : (/Sin foto/.test(t.innerText) ? 'Sin foto' : 'otro');`);
    await pag.esperar(800);
    return [estado === 'sin tarjeta' || estado === 'otro' ? 'FALLA' : 'PASA', `${estado} · ${await pag.foto('catalogo')}`];
  });
}

export const RECORRIDOS_FOTOS = Object.freeze({ tienda, cliente });

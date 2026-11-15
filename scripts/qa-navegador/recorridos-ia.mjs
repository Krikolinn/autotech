// Validación EN VIVO del asesor IA (SOLO STAGING, autorizada): exactamente dos mensajes reales al modelo.
// Prueba 1: texto. Prueba 2: foto con licencia libre (Wikimedia Commons, «Disk brake dsc03682», David Monniaux,
// CC BY-SA 3.0; freno de disco con caliper, sin personas, placas ni documentos).
// Registra el texto de la respuesta, tarjetas/botones visibles y el carrito; no pulsa «Autorizar» ni agrega nada.
// Editables: sin credenciales. Uso: QA_RECORRIDOS=ia QA_PUERTO=5501 QA_ASESOR_IA=activo … qa-navegador ejecutar cliente
const FOTO = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/72/Disk_brake_dsc03682.jpg/960px-Disk_brake_dsc03682.jpg';

// Espera la respuesta FINAL: el último mensaje es del asistente, el botón está habilitado y el texto no cambia en 4.5 s
// (la burbuja de «pensando» y los pasos intermedios de herramientas no cuentan como respuesta).
const esperarRespuesta = async (pag, previos, ms = 150000) => {
  let anterior = null, estables = 0;
  for (let t = 0; t < ms; t += 1500) {
    await pag.esperar(1500);
    const actual = await pag.evaluar(`const m=document.getElementById('chat-mensajes'); const b=document.getElementById('chat-send-btn');
      const u=m?.lastElementChild; if (!m || m.children.length <= ${previos} + 1 || b.disabled || !/AUTOTECH AI/i.test(u?.innerText||'')) return null;
      return u.innerText;`);
    estables = actual && actual === anterior ? estables + 1 : 0;
    anterior = actual;
    if (estables >= 3) return true;
  }
  return false;
};
const estado = (pag, previos) => pag.evaluar(`const m=document.getElementById('chat-mensajes');
  const nuevos=[...m.children].slice(${previos});
  return JSON.stringify({ texto: nuevos.map(n=>n.innerText.trim()).filter(Boolean).join('\\n---\\n').slice(0,3000),
    autorizar: [...m.querySelectorAll('button')].filter(b=>/Autorizar/i.test(b.innerText)).length,
    carrito: Number(document.getElementById('cart-badge')?.textContent||0),
    fichas: nuevos.flatMap(n=>[...n.querySelectorAll('.ficha-producto')]).map(f=>f.innerText.replace(/\\s+/g,' ').trim()) });`);

async function enviar(pag, texto) {
  await pag.evaluar(`const i=document.getElementById('chat-input'); i.focus(); i.value=''; return true;`);
  await pag.escribir(texto);
  await pag.evaluar(`document.getElementById('chat-input').dispatchEvent(new Event('input',{bubbles:true})); document.getElementById('chat-send-btn').click(); return true;`);
}

// Abre el asistente; false si no está disponible.
async function abrir(pag) {
  await pag.evaluar(`window.toggleChat(); return true;`);
  await pag.esperar(1500);
  if (!await pag.evaluar(`return !document.getElementById('chat-modal').classList.contains('hidden') && !document.getElementById('chat-input').disabled;`)) {
    pag.registrar('asistente abierto y habilitado', 'FALLA', await pag.evaluar(`return document.getElementById('chat-disabled-msg')?.innerText||'chat no disponible';`)); return false;
  }
  pag.registrar('asistente abierto y habilitado', 'PASA', await pag.foto('ia_01_abierto'));
  return true;
}

// Prueba 1 — texto
async function pruebaTexto(pag) {
  const previos = await pag.evaluar(`return document.getElementById('chat-mensajes').children.length;`);
  await enviar(pag, 'Busco balatas para un Nissan Versa 2019');
  const ok1 = await esperarRespuesta(pag, previos);
  const r1 = JSON.parse(await estado(pag, previos));
  pag.registrar('prueba 1 · balatas Versa 2019', ok1 ? 'PASA' : 'FALLA', `${await pag.foto('ia_02_prueba1')} · carrito=${r1.carrito} · botones Autorizar=${r1.autorizar}`);
  pag.registrar('prueba 1 · respuesta', 'INFO', r1.texto.replace(/\n+/g, ' ⏎ '));
  pag.registrar('prueba 1 · fichas del catálogo', r1.fichas.length ? 'PASA' : 'FALLA', r1.fichas.join(' ‖ ') || 'sin fichas');
}

// Prueba 2 — foto (archivo real descargado en el navegador; pasa por la validación y reducción de la app)
// Traza saneada del ciclo del agente: por cada llamada a asesor-ia, lo enviado en el último turno (resultados de
// herramientas, texto; la imagen solo como tipo) y lo recibido (llamadas a herramientas con argumentos, texto).
// Sin encabezados, tokens de sesión ni la imagen. Solo envuelve fetch de esta página de prueba.
const INSTALAR_TRAZA = `if (!window.__trazaIA) {
  window.__trazaIA = []; const original = window.fetch;
  const corto = (v, n) => { const t = JSON.stringify(v ?? null); return t.length > n ? t.slice(0, n) + '…' : JSON.parse(t); };
  window.fetch = async (url, init) => {
    const r = await original(url, init);
    if (!String(url).includes('/functions/v1/asesor-ia')) return r;
    try {
      const ultimo = (JSON.parse(init?.body || '{}').contents || []).at(-1);
      const enviado = (ultimo?.parts || []).map((p) => p.functionResponse ? { resultado_de: p.functionResponse.name, resultado: corto(p.functionResponse.response, 1500) }
        : p.inlineData ? { imagen: p.inlineData.mimeType + ' (omitida)' } : p.text ? { texto: p.text.slice(0, 200) } : null).filter(Boolean);
      const recibido = await r.clone().json();
      const partes = (recibido.content?.parts || []).map((p) => p.functionCall ? { llamada: p.functionCall.name, args: corto(p.functionCall.args, 800) }
        : p.text ? { texto: p.text.slice(0, 600) } : null).filter(Boolean);
      window.__trazaIA.push({ http: r.status, enviado, recibido: partes, codigo: recibido.codigo ?? null });
    } catch (e) { window.__trazaIA.push({ http: r.status, error_traza: String(e.message).slice(0, 80) }); }
    return r;
  };
} return true;`;

async function pruebaFoto(pag) {
  await pag.evaluar(INSTALAR_TRAZA);
  const preparada = await pag.evaluar(`const r=await fetch(${JSON.stringify(FOTO)}); const b=await r.blob();
    const f=new File([b],'freno-disco.jpg',{type:'image/jpeg'}); const dt=new DataTransfer(); dt.items.add(f);
    const i=document.getElementById('chat-foto-input'); i.files=dt.files; i.dispatchEvent(new Event('change',{bubbles:true}));
    await new Promise(ok=>setTimeout(ok,1500)); return (document.getElementById('chat-foto-btn')?.getAttribute('aria-label')||'') + ' · ' + b.size + ' bytes';`);
  pag.registrar('prueba 2 · foto adjunta', /Foto lista/.test(preparada) ? 'PASA' : 'FALLA', preparada);
  const previos = await pag.evaluar(`return document.getElementById('chat-mensajes').children.length;`);
  await enviar(pag, '¿Qué pieza es esta? Necesito saber si la venden en AutoTech.');
  const ok2 = await esperarRespuesta(pag, previos);
  const r2 = JSON.parse(await estado(pag, previos));
  pag.registrar('prueba 2 · foto de refacción', ok2 ? 'PASA' : 'FALLA', `${await pag.foto('ia_03_prueba2')} · carrito=${r2.carrito} · botones Autorizar=${r2.autorizar}`);
  pag.registrar('prueba 2 · respuesta', 'INFO', r2.texto.replace(/\n+/g, ' ⏎ '));
  pag.registrar('prueba 2 · fichas del catálogo', 'INFO', r2.fichas.join(' ‖ ') || 'sin fichas');
  const traza = JSON.parse(await pag.evaluar(`return JSON.stringify(window.__trazaIA || []);`));
  traza.forEach((paso, n) => pag.registrar(`prueba 2 · traza llamada ${n + 1}`, 'INFO', JSON.stringify(paso)));
}

const recorrido = (...pruebas) => async (pag) => {
  try {
    if (!await abrir(pag)) return;
    for (const prueba of pruebas) await prueba(pag);
  } catch (e) { pag.registrar('asesor IA', 'FALLA', String(e.message).slice(0, 200)); }
};

export const RECORRIDOS_IA = Object.freeze({ cliente: recorrido(pruebaTexto, pruebaFoto) });
// Solo la prueba de texto (una consulta, sin foto): QA_RECORRIDOS=ia-texto
export const RECORRIDOS_IA_TEXTO = Object.freeze({ cliente: recorrido(pruebaTexto) });
// Solo la prueba con foto (una consulta): QA_RECORRIDOS=ia-foto
export const RECORRIDOS_IA_FOTO = Object.freeze({ cliente: recorrido(pruebaFoto) });

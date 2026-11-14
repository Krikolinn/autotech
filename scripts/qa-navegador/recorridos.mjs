// AT-QA-2 · Recorridos por papel en navegador real (SOLO STAGING). Editables: aquí no hay credenciales.
// Cada recorrido recibe una página ya autenticada por el ejecutor (pag.evaluar, pag.clicTexto, pag.escribir,
// pag.foto, pag.esperar, pag.registrar) y registra PASA / FALLA / NO VERIFICABLE con evidencia real.
// Escrituras permitidas en staging: solo fixtures de la propia cuenta temporal (un pedido DEMO que el cliente
// cancela en su mismo recorrido). Nunca se confirma una importación de inventario ni se cambia otra cuenta.

// Visible = ocupa espacio y ningún ancestro está oculto (offsetParent no sirve para modales position:fixed).
const visible = (sel) => `(()=>{const e=document.querySelector(${JSON.stringify(sel)}); return !!e && e.getClientRects().length>0 && !e.closest('.hidden,[hidden]');})()`;
const texto = (sel) => `(document.querySelector(${JSON.stringify(sel)})?.innerText||'').trim()`;

async function esperarQue(pag, condicion, ms = 8000) {
  for (let t = 0; t < ms; t += 400) { if (await pag.evaluar(`return !!(${condicion});`)) return true; await pag.esperar(400); }
  return false;
}

/** Ejecuta un paso; un error lo deja como FALLA con su mensaje y el recorrido continúa. */
async function paso(pag, nombre, fn) {
  try {
    const r = await fn();
    if (r) pag.registrar(nombre, r.estado, r.detalle);
  } catch (e) { pag.registrar(nombre, 'FALLA', String(e.message).slice(0, 160)); }
}
const pasa = (detalle) => ({ estado: 'PASA', detalle });
const falla = (detalle) => ({ estado: 'FALLA', detalle });
const noVerificable = (detalle) => ({ estado: 'NO VERIFICABLE', detalle });

async function cerrarModales(pag) {
  await pag.evaluar(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    for (const id of ['account-modal','checkout-modal','erp-modal','servicios-proveedor-modal']) document.getElementById(id)?.classList.add('hidden');
    document.getElementById('cart-overlay')?.classList.add('hidden'); return true;`);
  await pag.esperar(400);
}

/** Acepta el diálogo de confirmación propio de la app (dialogos.js: botón submit del panel). */
async function aceptarDialogo(pag) {
  await pag.esperar(500);
  return pag.evaluar(`const b=[...document.querySelectorAll('.dialogos-panel .dialogos-acciones button[type=submit]')].pop();
    if(!b) return false; b.click(); return true;`);
}

async function cliente(pag) {
  await paso(pag, 'Mi cuenta: perfil, garaje y direcciones', async () => {
    await pag.evaluar(`window.AuthModule.toggleAccountModal(); return true;`);
    if (!(await esperarQue(pag, visible('#account-modal .at-card, #account-modal > div')))) return falla('no abrió Mi cuenta');
    const vistas = [];
    for (const t of ['garage', 'ubicaciones', 'pedidos']) {
      await pag.evaluar(`window.ProfileModule?.switchProfileTab('${t}'); return true;`); await pag.esperar(1200);
      if (await pag.evaluar(`return ${visible(`#tab-content-${t}`)};`)) vistas.push(t);
    }
    const f = await pag.foto('01_mi_cuenta');
    await cerrarModales(pag);
    return vistas.length === 3 ? pasa(`pestañas garaje, ubicaciones y pedidos visibles · ${f}`) : falla(`solo visibles: ${vistas.join(', ') || 'ninguna'}`);
  });

  let productoId = null;
  await paso(pag, 'búsqueda en el catálogo', async () => {
    await pag.evaluar(`const e=document.getElementById('search-input'); e.scrollIntoView({block:'center'}); e.value=''; e.focus(); return true;`);
    await pag.escribir('DEMO');
    await pag.evaluar(`const e=document.getElementById('search-input'); e.dispatchEvent(new Event('input',{bubbles:true})); return true;`);
    await pag.esperar(2500);
    productoId = await pag.evaluar(`const b=[...document.querySelectorAll('[onclick*="agregarAlCarritoPorId"]')].find(x=>x.getClientRects().length && !x.disabled);
      return b ? Number(b.getAttribute('onclick').match(/\\((\\d+)\\)/)?.[1]) : null;`);
    const n = await pag.evaluar(`return document.querySelectorAll('[onclick*="agregarAlCarritoPorId"]').length;`);
    const f = await pag.foto('02_busqueda');
    return productoId ? pasa(`${n} resultados con «Agregar» · ${f}`) : noVerificable(`sin productos DEMO disponibles para agregar · ${f}`);
  });

  let pedidoId = null;
  if (productoId) {
    await paso(pag, 'agregar al carrito', async () => {
      await pag.evaluar(`window.agregarAlCarritoPorId(${productoId}); return true;`); await pag.esperar(1500);
      const n = await pag.evaluar(`return Number(document.getElementById('cart-badge')?.textContent||0);`);
      await pag.evaluar(`window.CartModule.toggleCart(); return true;`); await pag.esperar(1200);
      const f = await pag.foto('03_carrito');
      return n > 0 ? pasa(`insignia del carrito: ${n} · ${f}`) : falla(`el carrito sigue vacío · ${f}`);
    });

    await paso(pag, 'checkout de prueba (pedido DEMO, recoger en tienda, sin pago)', async () => {
      await pag.evaluar(`await window.CartModule.openCheckout(); return true;`); await pag.esperar(2000);
      if (!(await pag.evaluar(`return ${visible('#checkout-modal')};`))) return falla('no abrió el checkout');
      // Recoger en tienda evita pedir una dirección real.
      await pag.evaluar(`const r=[...document.querySelectorAll('#checkout-modal [onclick*="selectDeliveryMethod"]')].find(x=>/recog|tienda|pickup/i.test(x.getAttribute('onclick')+x.innerText));
        r?.click(); return !!r;`);
      await pag.esperar(2500);
      const f1 = await pag.foto('04_checkout');
      const pago = await pag.evaluar(`return ${texto('#checkout-modal')};`);
      if (!/directamente a cada refaccionaria/i.test(pago)) return falla(`no explica el pago directo · ${f1}`);
      for (let i = 0; i < 2 && !pedidoId; i++) {
        await pag.evaluar(`document.getElementById('btn-confirm-checkout')?.click(); return true;`);
        await pag.esperar(3500);
        pedidoId = await pag.evaluar(`return Number((document.body.innerText.match(/Pedido #(\\d+) registrado/)||[])[1])||null;`);
      }
      const f2 = await pag.foto('05_checkout_resultado');
      if (!pedidoId) {
        const aviso = await pag.evaluar(`return ${texto('#checkout-aviso-pendiente')} || ${texto('#checkout-aviso-demo')};`);
        return noVerificable(`el pedido no se registró${aviso ? ': ' + aviso.slice(0, 120) : ''} · ${f1}, ${f2}`);
      }
      return pasa(`pedido DEMO #${pedidoId} registrado como Pendiente (sin cobro) · ${f2}`);
    });
  }

  await paso(pag, 'historial y comprobante', async () => {
    await cerrarModales(pag);
    await pag.evaluar(`window.AuthModule.toggleAccountModal(); window.ProfileModule?.switchProfileTab('pedidos'); return true;`);
    await pag.esperar(2500);
    const hay = await pag.evaluar(`return document.querySelectorAll('#order-history-list [onclick*="abrirComprobante"]').length;`);
    if (!hay) { const f = await pag.foto('06_historial'); return pedidoId ? falla(`el pedido #${pedidoId} no aparece en el historial · ${f}`) : noVerificable(`historial vacío (sin pedido de prueba) · ${f}`); }
    await pag.evaluar(`await window.AuthModule.abrirComprobante(${pedidoId ?? 'null'} ?? Number(document.querySelector('#order-history-list [onclick*="abrirComprobante"]').getAttribute('onclick').match(/\\((\\d+)\\)/)[1])); return true;`);
    await pag.esperar(2000);
    const c = await pag.evaluar(`return document.body.innerText;`);
    const f = await pag.foto('06_comprobante');
    const ok = /Total con este vendedor \(IVA incluido\)/.test(c) && /AutoTech no procesa pagos/.test(c);
    return ok ? pasa(`comprobante con total por vendedor y pago directo · ${f}`) : falla(`el comprobante no muestra total por vendedor o el aviso de pago · ${f}`);
  });

  // Limpieza del fixture: cancela toda parte aún cancelable de los pedidos de ESTA cuenta temporal
  // (incluye los de ejecuciones interrumpidas). Nunca borra pedidos: quedan auditables y cancelados.
  await paso(pag, 'cancelar pedidos de prueba propios (limpieza del fixture)', async () => {
    await cerrarModales(pag);
    await pag.evaluar(`window.AuthModule.toggleAccountModal(); window.ProfileModule?.switchProfileTab('pedidos'); return true;`); await pag.esperar(2500);
    const ids = await pag.evaluar(`return [...document.querySelectorAll('#order-history-list [onclick*="abrirComprobante"]')].map(b=>Number(b.getAttribute('onclick').match(/\\((\\d+)\\)/)?.[1])).filter(Boolean);`);
    const cancelados = [], pendientes = [];
    for (const id of [...new Set(ids)]) {
      for (let intento = 0; intento < 3; intento++) {
        await pag.evaluar(`await window.AuthModule.abrirComprobante(${id}); return true;`); await pag.esperar(1500);
        const hay = await pag.evaluar(`const b=[...document.querySelectorAll('[onclick*="cancelarSubordenCliente"]')].find(x=>x.getClientRects().length); if(!b) return false; b.click(); return true;`);
        if (!hay) break;
        if (!(await aceptarDialogo(pag))) { pendientes.push(id); break; }
        await pag.esperar(2500);
        if (!cancelados.includes(id)) cancelados.push(id);
      }
    }
    for (const id of cancelados) {
      await pag.evaluar(`await window.AuthModule.abrirComprobante(${id}); return true;`); await pag.esperar(1500);
      if (await pag.evaluar(`return [...document.querySelectorAll('[onclick*="cancelarSubordenCliente"]')].some(x=>x.getClientRects().length);`)) pendientes.push(id);
    }
    const f = await pag.foto('07_cancelado');
    if (pendientes.length) return falla(`siguen cancelables: #${pendientes.join(', #')} · ${f}`);
    if (pedidoId && !cancelados.includes(pedidoId)) return falla(`el pedido #${pedidoId} no ofreció cancelación · ${f}`);
    return pasa(`${cancelados.length ? 'cancelados: #' + cancelados.join(', #') : 'sin partes cancelables'}; ${ids.length} pedidos en el historial · ${f}`);
  });

  await paso(pag, 'restricción: sin acceso al ERP ni al panel del prestador', async () => {
    await cerrarModales(pag);
    const erp = await pag.evaluar(`return ${visible('#admin-panel')};`);
    const prest = await pag.evaluar(`return ${visible('#servicios-panel')};`);
    return !erp && !prest ? pasa('controles de negocio ocultos para el cliente') : falla(`visibles: ${[erp && 'ERP', prest && 'panel del prestador'].filter(Boolean).join(', ')}`);
  });
}

async function tienda(pag) {
  await paso(pag, 'abrir ERP de la refaccionaria', async () => {
    if (!(await esperarQue(pag, visible('#admin-panel'), 10000))) return falla('el acceso al ERP no aparece para el admin del negocio');
    await pag.evaluar(`document.querySelector('[onclick*="erp-modal"]').click(); return true;`);
    if (!(await esperarQue(pag, visible('#erp-modal')))) return falla('no abrió el ERP');
    await pag.esperar(2500);
    const negocio = await pag.evaluar(`return ${texto('#erp-negocio-nombre')} || (document.getElementById('erp-negocio-select')?.selectedOptions[0]?.text||'');`);
    const f = await pag.foto('01_erp');
    return /DEMO/.test(negocio) ? pasa(`negocio activo: ${negocio.slice(0, 60)} · ${f}`) : falla(`negocio no reconocido: «${negocio.slice(0, 60)}» · ${f}`);
  });

  const pestanas = await pag.evaluar(`return [...document.querySelectorAll('[id^="erp-tab-btn-"]')].map(b=>({id:b.id.replace('erp-tab-btn-',''), v: !!b.offsetParent && !b.hidden}));`).catch(() => []);
  const visibles = pestanas.filter((p) => p.v).map((p) => p.id);
  for (const [clave, nombre, contenedor] of [['inventory', 'inventario', '#erp-tab-inventory'], ['pedidos', 'bandeja de pedidos', '#erp-pedidos-lista'],
    ['ventas', 'ventas', '#erp-ventas-lista'], ['horario', 'horario', '#erp-horario-editor'], ['equipo', 'equipo', '#erp-equipo'], ['import', 'importación Excel (solo vista)', '#erp-tab-import']]) {
    await paso(pag, `ERP · ${nombre}`, async () => {
      if (!visibles.includes(clave)) return noVerificable('pestaña no visible para este papel');
      await pag.evaluar(`document.getElementById('erp-tab-btn-${clave}').click(); return true;`); await pag.esperar(2200);
      const f = await pag.foto(`02_erp_${clave}`);
      const ok = await pag.evaluar(`const e=document.querySelector(${JSON.stringify(contenedor)}); return !!e && (!!e.offsetParent || !!e.closest('[id^="erp-tab-"]:not(.hidden)'));`);
      const resumen = await pag.evaluar(`return (document.querySelector(${JSON.stringify(contenedor)})?.innerText||'').replace(/\\s+/g,' ').trim().slice(0,90);`);
      return ok ? pasa(`${resumen ? resumen + ' · ' : ''}${f}`) : falla(`contenido de la pestaña no visible · ${f}`);
    });
  }

  await paso(pag, 'restricción: sin permisos internos (operadores, altas comerciales)', async () => {
    const internos = ['operadores', 'altas'].filter((p) => visibles.includes(p));
    const ops = await pag.evaluar(`return ${visible('#operaciones-acceso')} || ${visible('#privacidad-operador-acceso')};`);
    return !internos.length && !ops ? pasa(`pestañas visibles: ${visibles.join(', ')}`) : falla(`expuestos al negocio: ${[...internos, ops && 'acceso de operaciones'].filter(Boolean).join(', ')}`);
  });
  await cerrarModales(pag);
}

async function prestador(pag) {
  await paso(pag, 'abrir panel del prestador', async () => {
    if (!(await esperarQue(pag, visible('#servicios-panel'), 10000))) return falla('el botón «Panel del prestador» no aparece');
    await pag.evaluar(`document.getElementById('servicios-panel').click(); return true;`);
    if (!(await esperarQue(pag, visible('#servicios-proveedor-modal')))) return falla('no abrió el panel');
    await pag.esperar(2500);
    const est = await pag.evaluar(`return document.getElementById('servicios-establecimiento')?.selectedOptions[0]?.text || '';`);
    const f = await pag.foto('01_panel');
    return est ? pasa(`establecimiento: ${est.slice(0, 60)} · ${f}`) : falla(`sin establecimiento seleccionado · ${f}`);
  });

  await paso(pag, 'servicios y solicitudes (bandeja)', async () => {
    await pag.evaluar(`document.getElementById('servicios-bandeja-actualizar')?.click(); return true;`); await pag.esperar(2500);
    const bandeja = await pag.evaluar(`return (document.getElementById('servicios-bandeja')?.innerText||'').replace(/\\s+/g,' ').trim();`);
    const resultado = await pag.evaluar(`return ${texto('#servicios-proveedor-resultado')};`);
    const f = await pag.foto('02_bandeja');
    if (/error|no se pudo/i.test(resultado)) return falla(`${resultado.slice(0, 120)} · ${f}`);
    return pasa(`${bandeja ? bandeja.slice(0, 90) : 'bandeja cargada sin solicitudes'} · ${f}`);
  });

  await paso(pag, 'cotizaciones y chat', async () => {
    const hay = await pag.evaluar(`return document.querySelectorAll('#servicios-bandeja button, #servicios-bandeja form').length;`);
    return hay ? pasa(`${hay} controles de cotización/chat en la bandeja`) : noVerificable('sin solicitudes de auxilio en la bandeja: cotizar y chatear exige una solicitud de un cliente y declarar disponible el establecimiento DEMO; ese fixture cruzado aún no está automatizado');
  });

  await paso(pag, 'restricción: sin ERP de refaccionaria ni permisos internos', async () => {
    await cerrarModales(pag);
    const erp = await pag.evaluar(`return ${visible('#admin-panel')} && ${visible('[onclick*="erp-modal"]')};`);
    const ops = await pag.evaluar(`return ${visible('#operaciones-acceso')} || ${visible('#privacidad-operador-acceso')};`);
    if (ops) return falla('acceso de operaciones visible para un prestador');
    if (!erp) return pasa('sin acceso al ERP ni a operaciones');
    // Si el ERP es visible, no debe listar negocios: el prestador no pertenece a ninguna refaccionaria.
    await pag.evaluar(`document.querySelector('[onclick*="erp-modal"]').click(); return true;`); await pag.esperar(2500);
    const negocio = await pag.evaluar(`return ${texto('#erp-negocio-nombre')} || (document.getElementById('erp-negocio-select')?.selectedOptions[0]?.text||'');`);
    const f = await pag.foto('03_restriccion_erp');
    await cerrarModales(pag);
    return /DEMO/.test(negocio) ? falla(`el ERP muestra un negocio ajeno: ${negocio.slice(0, 60)} · ${f}`) : pasa(`el ERP abre sin negocio asignado · ${f}`);
  });
}

export const RECORRIDOS = Object.freeze({ cliente, tienda, prestador });

# AutoTech — progreso (continuidad para Claude y Codex)

Objetivo: auditar, endurecer y terminar AutoTech (ver AUDITORIA_AUTOTECH.md, ARQUITECTURA_AUTOTECH.md).

## Protocolo de equipo (desde 2026-11-04)
- Roles: Claude coordina (análisis, tareas y criterios, revisión, seguridad, Supabase, verificación final). Codex implementa
  tareas acotadas vía `codex exec` (ruta absoluta `~/.local/bin/codex`, autenticación ChatGPT, sin API key de pago).
- Flujo: git status → tarea concreta (archivos, criterios, pruebas) → Codex → git status/diff → Claude corre las pruebas →
  acepta o pide correcciones. Un solo agente escribe a la vez en el workspace. Sin commits automáticos.
- Sandbox: `read-only` para inspección, `workspace-write` solo para tareas autorizadas. Nunca `danger-full-access` ni
  `--dangerously-bypass-*`. Codex no toca Supabase de producción ni precios/tarifas/RLS/checkout sin tarea autorizada.
- Cada ejecución: `--json` (eventos) y `-o` (último mensaje) a archivos del scratchpad; revisar código de salida y eventos
  de error. Clasificar: cuota/uso agotado · red/5xx temporal · autenticación · sandbox/permisos · fallo del código.
  Un fallo de red se reintenta una vez; una cuota agotada no se reintenta.
- Codex sin cuota: no delegar más, revisar git status/diff, ver qué alcanzó a cambiar y probar, y Claude continúa la
  tarea directamente con las mismas reglas. Una sola comprobación posterior si se conoce la hora de restablecimiento.
- Sin compras de créditos, suscripciones, API keys de pago, canje de restablecimientos ni cambio a modelos con cobro extra.
- Tras cada bloque importante, registrar abajo: tarea, responsable, estado, archivos, pruebas, pendiente, bloqueos.
  Sin credenciales ni datos privados en este archivo.

## Bloque actual
- PRODUCCIÓN: Fase A (2026-11-05) y Fase B (2026-11-05 05:08–05:45 UTC) aplicadas y verificadas con pedidos reales DEMO
  (pruebas A–L, pg_cron real). Resultado: `.claude/tareas/ACTIVACION_NEG_PRODUCCION.md`. Regla de comisión DEMO id 1 desactivada.
- Commits recientes: HOR-1 341cede; SRV-1a (ver git log). Suite 490/490.
- Respaldo de producción: `respaldos/` (700/600, fuera de Git). Leaked password protection requiere plan Pro.
- SRV EN PRODUCCIÓN (2026-11-05 07:35 UTC): 20261110/11/12 aplicadas y verificadas. Prueba E2E DEMO APROBADA 13:30–14:41 UTC
  con 3 cuentas reales separadas (batería completa con código, 1 comisión sin_tarifa, cancelación, rechazo, retiro,
  disponibilidad vencida, vencimientos por pg_cron real, sin cobertura). Solo DEMO: sin proveedores reales ni regla de
  comisión de servicios. Detalle y observaciones abiertas en `.claude/tareas/ACTIVACION_SRV_PRODUCCION.md`. Suite 567/567.
- UX-1/2/3 (2026-11-05, revisión real en navegador móvil): 20261113_srv_privacidad_columnas (SOLO LOCAL; pendiente de
  autorización para producción) oculta cliente_id/actor_id/creada_por en lectura directa; comprobante sobre «Mi cuenta»
  (P0), banner bajo los modales, Escape/foco del comprobante, nombres accesibles, casillas táctiles, textos sin promesas
  («tiempo real», «24/7», «Te avisaremos»…), claves internas ocultas, «Más barato» elige la pieza más barata sin
  ubicación y avisa de otras refaccionarias. Suite 588/588. Pendientes: recorrido de refaccionaria (requiere asignar
  personal DEMO; el permiso fue denegado al agente), diálogos nativos solo verificables en un navegador normal,
  contacto cliente↔prestador, vista de cobertura/especialidades/comisiones para el prestador.
- UX-4 + ALTA-1/2 (2026-11-05, refaccionaria DEMO con cuarta cuenta 395f37b0 asignada admin de refaccionaria 1, auditoría 17):
  recorrido real: horario guardado, pedido #11 confirmado → lista → entregado con código (ledger 4 sin_tarifa, base 890;
  cobro_reportado=false por toque accidental, motivó UX-4), #12 rechazado con motivo, #10 expiró sin respuesta.
  Commits bef6c19 (UX-4: banner no sticky, formulario de entrega, plazo en comprobante, pestaña Ventas y comisiones),
  2473524 (ALTA-1: 20261114 protección establecimientos + historial sin actor_id; 20261115 alta comercial; SOLO LOCAL,
  pendientes de autorización) y el commit ALTA-2 (formulario de solicitud + panel superadmin; degradan sin la migración).
  Pruebas: `node --test tests/*.test.mjs` 642/642. `node --test tests/` (un solo proceso) agota RAM con ~20 clústeres
  simultáneos y falla en solicitudes-servicio: usar la forma por archivo. Diálogos nativos de la tienda sin verificar
  (el panel integrado los descarta). Pendiente P1: importación Excel no atómica, avisos de pedidos nuevos, contacto
  cliente-prestador, motivo de rechazo visible al cliente.
- ACTIVACIÓN ALTA + NOTIF-1 (2026-11-05): 20261113/14/15 aplicadas en producción con respaldo
  respaldos/produccion_pre_alta_20261105T1952Z.json, ensayo con excepción, huella md5 igual a local (674edd0; detalle en
  .claude/tareas/ACTIVACION_ALTA_PRODUCCION.md). Solicitud DEMO id 1 rechazada (no se aprueba en producción: crearía un
  negocio no DEMO público; falta bandera es_demo en solicitudes). Avisos en pantalla por sondeo (eb9d1ca): pedido DEMO
  #13 avisado a la tienda sin intervención y su confirmación al cliente; #13 queda Confirmado y vencerá solo.
  Siguiente: importación Excel atómica (RPC + migración, requiere autorización), canal externo (docs/AVISOS.md),
  contacto cliente-prestador, gestión de especialidades/cobertura del prestador, diálogos nativos en navegador real,
  motivo de rechazo al cliente, versionado de CSS/JS.
- SRV-1b COMPLETO en local (2026-11-05): 20261111_solicitudes_servicio + servicios-core.js/servicios-solicitud.js. Suite 548/548.
  NO aplicado en producción. SRV-1c listo; plan en `.claude/tareas/ACTIVACION_SRV_PRODUCCION.md` (pendiente de autorización).

## SRV-1c (2026-11-05) — preparación de activación (Codex implementó, Claude revisó/corrigió y probó)
- a736697: IVA declarado por oferta (total congelado, neto/IVA sin sumar encima, comisión sobre neto), términos y asignación
  inmutables, ubicación del prestador solo en estados activos, minimización a ~1 km a 30 días (provisional), barrido con SKIP
  LOCKED y job `autotech_mantenimiento_servicios` (20261112) sin tocar reservas. 50 pruebas SRV.
- UI: total destacado y desglose declarado; enlace `geo:` y copiar coordenadas (sin OpenStreetMap); un solo sondeo en
  producción mientras SRV no exista. Reversión `supabase/operaciones/reversion_srv_20261110.sql` + 4 pruebas; 20261110 ahora
  reaplicable (ADD COLUMN IF NOT EXISTS). Suite 567/567.
- Plan: `.claude/tareas/ACTIVACION_SRV_PRODUCCION.md`; privacidad: `.claude/tareas/SRV_AVISO_PRIVACIDAD_REQUISITOS.md`.
- Bloqueos: autorización de activación; 3 cuentas de prueba creadas por el usuario; aviso de privacidad redactado por profesional.

## SRV-1b (2026-11-05) — Codex implementó, Claude revisó/corrigió y probó
- Bloque 1+2 (247b790): solicitudes, ofertas declaradas, transiciones con historial, elegibilidad (capacidad, cobertura,
  disponibilidad vigente, DEMO solo con solicitud DEMO), ubicación precisa solo para el asignado. Claude: candado advisory en
  lugar de FOR UPDATE sobre auth.users; vía rápida solo categorías con remolque.
- Bloque 4 (97ff342): código de cierre 6 dígitos/5 intentos, completar solo asignado en_servicio, ledger con
  solicitud_servicio_id UNIQUE, lectura para admin del establecimiento, recálculo auditado. Claude: prueba RLS del ledger.
- Bloque 3: interfaz cliente (seguridad 911, consentimiento de ubicación, ofertas, código) y panel del prestador. Claude:
  falla cerrado también con tabla inexistente (PGRST205/42P01) y sin toast mientras no esté activado (verificado en navegador).
- Bloque 5: escenario DEMO de batería, casos alternos y concurrencia real (doble aceptación, doble finalización). 40 pruebas SRV-1b.
- Pendiente: activación en producción (autorización), vencimiento por pg_cron, desglose fiscal del precio del prestador.

## HOR-1 + SRV-1a (2026-11-05)
- HOR-1 (20261109): zona por negocio, nocturnos, especiales, 24 h, sin horario = corrido con aviso; recogida por defecto movida
  al fin del siguiente tramo (acotada al máximo); pestaña ERP «Horario» (falla cerrado sin Fase B); `.input-field` no tenía
  estilos → campos del ERP con `search-input`.
- SRV-1a (20261110): categorías, personal por establecimiento, capacidades verificables, cobertura, disponibilidad declarada
  con vencimiento, piloto apagado, `proveedores_en_cobertura` sin ETA; DEMO nunca verificado.
- Codex: HOR-1 1.27M entrada (1.21M caché) / 36.9k salida; SRV-1a 772k (709k) / 23.4k.

## RES-5 + COM-2 (2026-11-05) — vencimientos, límites, datos fiscales y conciliación — commits 9c22f5c, cb34ba0
- `20261107_vencimientos_y_limites.sql`: plazos provisionales configurables (respuesta 30 min hábiles según
  `horarios_refaccionaria` y zona horaria; recogida 24 h, máx. 72 h; En ruta sin plazo); Confirmada/Lista → Expirada por no
  recoger; `liberar_reservas_vencidas` idempotente; job pg_cron `autotech_liberar_reservas` */5 si existe el esquema cron;
  límites (3 pedidos abiertos, 5 por hora, 10 unidades por producto) con advisory lock por usuario; checkout = 20261106 + lock +
  límites − UPDATE de plazo (diff verificado). `negocio_guardar_horario` (admin, auditado). Bandeja: plazo y `vence_por`.
  ERP: «Responder/Recoger antes de…» y horas de recogida al confirmar.
- `20261108_datos_fiscales_y_conciliacion.sql`: datos fiscales por negocio (RFC, CURP, régimen, CP, domicilio, CLABE con
  dígito verificador) con SELECT por columnas sin CURP/CLABE, vista enmascarada y reporte mensual auditado; ledger con
  fecha/neto/IVA/total de la operación; pagos de comisión reportados y conciliación; sin retenciones.
- Claude: ajustó cadenas de pruebas (checkout y demo con 20261107; RES/COM/bandeja en 20261106), dos expectativas por los
  límites nuevos, gating de acciones del comprobante por fase, respaldo de definiciones de producción, prueba de acceso de la
  segunda cuenta y reversión RES extendida a 20261107.
- Pruebas: 454/454. Codex: RES-5 1.22M entrada (1.15M caché) / 25.8k salida; COM-2 374k (313k) / 23k.

## RES-1/2/3 + COM-1 + RES-4 (2026-11-05) — ciclo reserva → confirmación → entrega → comisión — commit 7a509d7
- `20261106_comisiones.sql`: reglas (global/categoría/negocio/convenio, vigencia) SIN filas; ledger (sin_tarifa, devengada,
  anulada, facturada, liquidada) devengado solo al entregar; base = subtotal sin IVA ni envío (📋); ajustes; RPC superadmin
  auditadas; el admin del negocio lee sus filas.
- `20261106_reservas_y_estados.sql`: `productos.stock` = disponible, `stock_reservado`; checkout idéntico salvo el bloque de
  stock (aparta, no vende, crea `reservas_stock` e historial); máquina de estados por sub-orden con historial y estado del
  pedido derivado; liberación transaccional en rechazo/cancelación/expiración; código de entrega de 6 dígitos
  (gen_random_uuid, 5 intentos, regenerable por el cliente); venta `salida_venta` al entregar; RPC del negocio, del cliente y
  de expiración; la bandeja añade transiciones permitidas (nunca el código).
- RES-4 frontend: botones de la bandeja según transiciones, formulario de entrega con código y «cobro reportado» (aviso: el
  código no prueba el pago); en el comprobante, estado por sub-orden, «Ver código de entrega», «Generar otro» y cancelar.
- Revisión Claude: diff del checkout = solo el bloque de stock; contrato cerrado de la bandeja actualizado; reversión RES
  escrita y probada. Pendiente menor: migraciones 20261106 no idempotentes (son atómicas).
- Pruebas: 419 + 3 reversión RES = 422/422. Codex: SQL 766k entrada (711k caché) / 26k salida (effort high); frontend
  297k (265k caché) / 6k.

## NEG-5 + NEG-4 (2026-11-05) — administración de personal y bandeja de pedidos — commit a80e359, SIN APLICAR
- `20261105_administracion_personal.sql`: `auditoria_administrativa` (lectura solo superadmin, sin escritura desde el
  navegador); trigger de rol: con sesión directa nunca cambia; dentro de RPC SECURITY DEFINER solo entre cliente/empleado/
  admin_refaccionaria, nunca superadmin ni sobre uno mismo; superadmin solo por consola. RPC solo superadmin:
  `admin_buscar_usuario`, `admin_listar_personal`, `admin_asignar_personal` (cliente→empleado, varias sucursales, reactiva),
  `admin_revocar_personal` (activo=false). Cada cambio queda auditado.
- `20261105_bandeja_pedidos_negocio.sql`: RPC `negocio_bandeja_pedidos` (negocio con membresía activa, o superadmin para toda
  la plataforma): sub-órdenes de refacciones con sus propios items, destino y notas; sin user_id, dirección guardada, pago ni
  costos; lat/lng solo si hay entrega. Las tablas de pedidos siguen visibles solo para el comprador. Solo lectura.
- Frontend: pestañas ERP «Pedidos» (todo el personal; «Toda la plataforma» para superadmin) y «Personal» (solo superadmin:
  buscar por correo, asignar, revocar, auditoría); `auth.js` muestra el panel y la etiqueta «Superadmin».
  Total a cobrar con IVA vía `precioConIva`; importes de líneas marcados «sin IVA».
- Revisión Claude: semilla de prueba con secuencia; verificado en vivo que ninguna otra función SECURITY DEFINER escribe
  `profiles` (regla: cualquier futura que lo haga debe exigir superadmin); checkout sí llena sub_orden_id. Reversión escrita y
  probada por Claude.
- Pruebas: 61/61 PostgreSQL (NEG + checkout + demo) + 3 de reversión; suite completa 397/397. Navegador sin migrar: pestañas
  ocultas para empleado y fallan cerrado.
- Pendiente menor: fecha ISO y modalidad técnica en la bandeja (presentación); datos de contacto del cliente para el negocio
  = decisión 📋 (PR-1).
- Codex: SQL 227k entrada (208k caché) / 10.9k salida; frontend 308k (286k caché) / 8.2k.

## NEG-1/NEG-2 (2026-11-04) — personal por refaccionaria y aislamiento — commit 0df4462, SIN APLICAR
- Migración `supabase/migrations/20261104_personal_por_refaccionaria.sql`: tabla `personal_refaccionaria` (sin escritura
  desde el navegador), helpers `privado.es_superadmin / gestiona_refaccionaria / administra_refaccionaria`, políticas por
  negocio en productos, costos, movimientos y lotes; alta de negocios solo superadmin; edición por admin del negocio con
  trigger que protege propietario, es_demo y calificaciones; `refaccionaria_id` NOT NULL sin default (y se quitó el respaldo
  a la refaccionaria 1 del trigger `sync_productos_columns`); `vista_dashboard_refaccionaria` con security_invoker y sin
  SELECT para authenticated (no la usa la app).
- Revisión Claude: Codex señaló 3 riesgos (trigger con respaldo a 1, vista, orden de migraciones); Claude confirmó en vivo,
  añadió la protección de columnas de refaccionarias y pidió las correcciones (resume). Orden de migraciones en pruebas =
  orden real en vivo (rendimiento antes de modo demo).
- Pruebas: `tests/rls-negocio.test.mjs` (13 casos) + rls-erp + checkout + modo demo = 48/48 en PostgreSQL local (fuera del
  sandbox de Codex, que no puede escuchar en 127.0.0.1).
- Codex: 557k tokens de entrada acumulados (502k en caché), 12.8k de salida.

## NEG-3 + AC-7 (2026-11-04) — ERP por negocio — commit 0df4462
- `erp-negocio-core.js` (puro): membresías, negocio activo, ajuste de stock → movimiento.
- `inventory-excel.js`: selector de negocio (`#erp-negocio-select`), aviso si no hay negocio, lecturas y escrituras filtradas
  por `refaccionaria_id` (el personal sigue viendo por la política pública los productos activos de otros negocios),
  `refaccionaria_id` en altas y lotes, ajustes de stock en `movimientos_inventario`.
- Revisión Claude: corregido `.eq('activo')` → `.eq('activa')` en la consulta de refaccionarias del superadmin.
- Pruebas: 21/21 relacionadas; suite completa 373/373. Navegador (base sin migrar): aviso visible, sin métricas ni escrituras.
- Pendiente fuera de alcance: el botón del ERP solo se muestra a empleado/admin_refaccionaria (auth.js:339), no a superadmin.
- Codex: 435k de entrada (393k en caché), 8.2k de salida.

## T3 (2026-11-04) — pre-orden sin HTML al modelo + IVA en precios por línea y topes — commit
- Codex implementó (2 rondas: T3 y corrección T3-b vía `codex exec resume <id> -c sandbox_mode="workspace-write"`;
  tokens acumulados de la sesión: 512k de entrada / 476k en caché, 7.6k de salida). Claude definió el contrato,
  encontró en revisión el defecto de topes y verificó.
- Contrato `resumenPreOrdenParaModelo`: lineas (precioUnitarioConIva, importeConIva), envios (costoEnvioConIva), servicios
  (totalConIva), ivaIncluido, granTotal, listoParaPagar, motivos; sin importes netos ni HTML. Todo con `precioConIva`.
- La tarjeta HTML vive en `tarjetaDelCiclo` (navegador) y ya no entra al historial; `extraerResultadoHerramienta` eliminada.
- Tarjeta: líneas, envíos, servicios y alternativa con IVA y «c/u · IVA incl.», como el carrito; el desglose fiscal
  (bases + IVA = GRAN TOTAL) no cambió.
- Defecto adicional corregido: `evaluarCondicionesPrecio` y `filtrarFilasAgente` comparaban el tope del cliente con importes
  netos (720 neto = 835.20 pasaba un tope de 800). Ahora con IVA, igual que el catálogo (app.js:717).
- Pruebas: 342/342 (8 nuevas; 4 existentes ajustadas a importes con IVA, más estrictas). Parte fija 14,296/14,300 bytes:
  sin margen; cualquier texto nuevo en herramientas/instrucciones exige recortar otro.
- Medición: resultados de armar+calcular 1,950 → 1,003 bytes (−947, ~−240 tokens por llamada siguiente y en el historial).
  En vivo no se pudo cerrar un pedido de 3 piezas: 2 intentos cortados por 429 de 31 s (> 30 s) en la 4.ª llamada (NV-5);
  además el modelo varió `limite` y añadió `evaluar_condiciones_precio`, así que la comparación en vivo no es controlada.
  Tarjeta verificada en el chat con datos reales (11×2, 12, 4): 1,577.60 + 475.60 + 2,842.00 = 4,895.20 = granTotal.
- Carrito intacto, servidor detenido, Supabase sin cambios.

## T2 (2026-11-04) — búsqueda agrupada de refacciones — commit
- Codex (workspace-write, effort medium, salida 0; 433k tokens de entrada / 408k en caché, 6.3k de salida):
  `buscarVariasPiezas` + `MAX_PIEZAS_BUSQUEDA` en ai-agent-core.js, parámetro `piezas` (máx. 5) en
  `buscar_refacciones_multirefaccionaria`, regla 2 de instrucciones, caso 1 de ai-agent.js, 12 pruebas nuevas.
- Claude corrigió: (1) regresión causada por el brief — sin `piezas` ni `query` devolvía error; se restauró la búsqueda
  individual sin query (vehículo/categoría); (2) el aviso usa la constante en vez de «5».
- Pruebas: 334/334 (322 + 12). Parte fija 14,135 bytes (+207).
- Groq en vivo (logs de la Edge Function, mismo prompt antes/después):
  | Prompt | Antes | Después |
  |---|---|---|
  | balatas+aceite+filtro Versa 2019 | 4 llamadas, 15,277 entrada / 354 salida, 24.3 s, 429 + Qwen, respuesta FALSA («no hay balatas») | 2 llamadas, 6,686 / 317, 2.8 s, correcta (788.80 y 1,102 con IVA; aceite y filtro «sin resultados») |
  | pedido 3 piezas (balatas, bujías, radiador) | NO terminó: 4 llamadas, 16,287 / 372, 429 de 31 s > 30 s | terminó: 4 llamadas, 17,511 / 555, 34.6 s (28 s de espera), total $4,106.40 correcto |
- Objetivo ≤16k no alcanzado en el pedido (17.5k): la 3.ª llamada cayó a Qwen por TPM (5,590 tokens, ~+1.2k frente a
  gpt-oss) y la llamada final arrastra `htmlTarjeta` (~350-400 tokens, lo que ataca T3). Con 8k TPM, un pedido de 3 piezas
  sigue necesitando una espera; T2 no resuelve la cuota (NV-5).
- Limitación previa observada: en el pedido el agente dijo los precios por línea sin IVA (el total con IVA es correcto).
- Estado del navegador restaurado: carrito vacío, clave de medición borrada, servidor detenido. Supabase sin cambios.

## T1 (2026-11-04) — primera delegación a Codex — commit e4f99dd
- Problema: la herramienta `entrada_por_voz_manos_sucias` decía «El botón de micrófono está activo», pero index.html no
  tiene `.chat-voice-btn` (`activarMicrofono()` existe y nadie la llama).
- Responsable: Codex implementó (workspace-write, salida 0, 146k tokens de entrada / 135k en caché, 1.9k de salida);
  Claude revisó el diff, reacomodó un comentario y verificó.
- Archivos: ai-agent-core.js (nueva `disponibilidadVoz`, descripción y comentario de la herramienta 13), ai-agent.js
  (caso 13 usa `disponibilidadVoz` y exige el botón), tests/agente-ia.test.mjs (prueba de los 4 casos).
- Pruebas: suite 322/322 fuera del sandbox. Navegador: sin botón → `disponible: false` con el motivo; sin errores de consola.
- Limitación conocida: dentro del sandbox de Codex `tests/sintaxis-modulos.test.mjs` falla (escribe en os.tmpdir() y lanza
  `node --check`); fuera pasa. Claude debe correr esa prueba, no fiarse del informe de Codex.
- Pendiente (decisión): agregar o no un botón de micrófono real que llame a `activarMicrofono()`.

## Hecho (2026-11-02) — commit 2e91b48 en rama auditoria-endurecimiento
- Baseline 241/241 → 248/248.
- Gemini fuera del navegador; ai-agent.js → Edge Function asesor-ia (fetch + JWT + AbortSignal).
- Rol desde profiles.rol; quitados selector de rol en registro y botón "Cambiar Rol".
- CONFIG_NEGOCIO vuelto a null (sin datos inventados); MOCK_PRODUCTS eliminado.
- Fix Number(null)→(0,0) en ai-agent-core.listarCandidatosPorPieza (+test).
- supabase-js fijado 2.45.4. Hero sin promesa "25 min".
- Migración 20261102_endurecimiento_rls.sql APLICADA 2026-11-03.

## Hecho (2026-11-03) — checkout en servidor (commit de checkpoint tras E2E)
- Checkout en servidor: supabase/migrations/20261103_checkout_servidor.sql APLICADA y verificada en vivo
  (transacción revertida como el usuario: cotizar = crear, stock descontado, rollback limpio).
  RPC public.checkout_cotizar / public.checkout_crear_pedido; helpers en esquema privado.
  pedidos/sub_ordenes_envio/pedido_items: solo SELECT propio; sin INSERT/UPDATE/DELETE para anon/authenticated.
  Columna pedidos.clave_idempotencia (uuid, única por usuario). metodo_pago sin default (pedido 'Pendiente').
- cart.js: renderCheckoutSummary usa checkout_cotizar; confirmCheckout usa checkout_crear_pedido con
  total_esperado + clave_idempotencia; corrige carrito ante stock_insuficiente/producto_no_disponible.
- logistics-core.js: + construirSolicitudCheckout, interpretarErrorCheckout, CANTIDAD_MAXIMA_CHECKOUT;
  − construirPayloadPedido, aPayloadBase, aPayloadConservador, recalcularPreciosDesdeBD, COLUMNAS_MIGRACION.
- tests/checkout-servidor.test.mjs (17) sobre Postgres efímero: tests/helpers/postgres-local.mjs,
  tests/sql/{supabase-shim,esquema-base,datos-checkout}.sql.
- tests/index.js: un archivo que no importa ahora es prueba fallida "[carga]" (antes se ocultaba).
- Resultado: node --test tests/ → 267 passed / 0 failed / 0 skipped.
- Bug encontrado y corregido: checkout de servicios siempre fallaba (tipo_item 'servicio' vs CHECK).

- E2E real con sesión del propietario: OK (ver AUDITORIA_AUTOTECH.md «Prueba E2E con sesión real»).
  Bug encontrado: doble clic enviaba 2 solicitudes (idempotencia del servidor lo absorbía) → cerrojo
  síncrono en confirmCheckout + prueba. Datos de prueba (#2, #3) limpiados; base = línea base.
- El usuario inicia sesión en el panel del navegador de la app (no en su Chrome) para pruebas con sesión.

## Hecho (2026-11-03, bloque 2) — SIN COMMIT
- ERP real verificado (alta/edición/desactivación); campo Modelo opcional en edición; fallback duplicado de alta eliminado.
- Escaparate: .eq('activo', true) (regresión por RLS de personal).
- auth.js: cerrarSesionLocal (oculta ERP, recarga), onAuthStateChange SIGNED_OUT, getUser() al iniciar descarta sesión inválida.
- asesor-ia desplegada v2 (orígenes permitidos, auth antes de config, maxOutputTokens). Falta secret GEMINI_API_KEY.
- Migraciones aplicadas: 20261103_pg_trgm_fuera_de_public.sql, 20261103_rls_rendimiento.sql.
- tests/rls-erp.test.mjs + guardas en seguridad-regresion. node --test tests/ → 274/0/0.
- La sesión del usuario en el panel terminó (prueba de logout): pedirle que vuelva a entrar si se necesita.

## Hecho (2026-11-03, bloque 3: preparación para lanzamiento) — SIN COMMIT (el usuario revisa antes)
- CHECKLIST_LANZAMIENTO_AUTOTECH.md: hallazgos clasificados (🔴/🟠/🟡/⚪), inventario de datos y terceros,
  lista de decisiones del negocio. docs/legal/*.ESTRUCTURA.md: esqueletos sin datos (no publicar).
- Bloqueantes principales: identidad legal y papel de AutoTech; aviso de privacidad y términos; datos semilla
  presentados como reales (10 negocios, RFC/teléfonos inventados, calificaciones y 3 reseñas fabricadas,
  fotos de stock); precio sin IVA en catálogo; tarifas/ETA sin validar; sin recuperación de contraseña,
  comprobante, cancelación, devolución ni garantía.
- Arreglos técnicos hechos: 43 etiquetas, 6 diálogos, contraste AA (zinc-500/600 en styles.css), botones de
  cierre con nombre, enlace saltar, opciones de entrega como botones con aria-pressed; checkout sin "24h", sin
  ícono de tarjeta, sin campos Ciudad/CP muertos y con nota "no se cobra en línea"; etiqueta "Precio MXN + IVA";
  aviso de privacidad en registro desde CONFIG_NEGOCIO; respaldo de imagen local en ERP.
- Tests: 274/0/0. NO borrar datos semilla sin visto bueno del usuario.

## Bloque 4 (2026-11-03) — COMPLETO, SIN COMMIT (el usuario revisa antes)
- Modo DEMO aplicado: migración 20261103_modo_demo.sql + supabase/datos/20261103_marcar_datos_demo.sql (modo_demo=true aquí).
- Precio final con IVA (precioConIva), sin ETA, «Sin foto» (IMAGEN_SIN_FOTO), aviso IA en chat.
- Recuperación de contraseña: auth-core.js (leerRetornoAuth, validaciones, mensajeErrorAuth); app.js lee
  RETORNO_AUTH antes de createClient; auth.js mostrarRecuperacion/solicitarRecuperacion/guardarNuevaContrasena;
  PASSWORD_RECOVERY abre diálogo. Live: correo de recuperación enviado 2026-11-03 15:29 UTC (pendiente que el
  usuario abra el enlace; Redirect URLs deben incluir http://127.0.0.1:5501/**).
- Comprobante: comprobante-core.js + auth.js abrirComprobante + modal con impresión. Verificado visualmente.
- Cartografía verificada y documentada en CHECKLIST §3.1.
- Tests: 296/0/0 (nuevos: modo-demo, presentacion-honesta, recuperacion-contrasena, comprobante).

## Bloque 5 (2026-11-03) — agente IA multiproveedor — probado en vivo y commiteado
- Commit previo de checkpoint: fbe9ceb.
- supabase/functions/asesor-ia/proveedores.js (adaptadores groq/gemini, construirCadena, ejecutarConRespaldo)
  + index.ts reescrito. Desplegada v3 (verify_jwt). Sin GROQ_API_KEY: responde 500 «no configurado» tras validar sesión.
- Defaults: AI_PROVIDER=groq, AI_PRIMARY_MODEL=openai/gpt-oss-120b, AI_FALLBACK_MODEL=qwen/qwen3.8-27b, Gemini si hay GEMINI_API_KEY.
- Frontend: mensajes 422/429/504 en ai-agent.js; aviso del chat ya no nombra a Google.
- tests/asesor-ia-proveedores.test.mjs (16). Suite 312/0/0.
- Prueba en vivo con GROQ_API_KEY: texto OK (gpt-oss), herramientas OK, foto → Qwen OK, logs sin contenido, 401/403 OK.
  Fixes: instrucción DEMO (se negaba a mostrarlos) y respuestas en texto plano (no Markdown).
- Pendiente: medir MAX_PASOS_CICLO=6 con pedidos de varias piezas; respaldo real/Gemini solo con pruebas unitarias.

## Bloque 6 (2026-11-03) — evaluación funcional del agente (commit tras revisión del usuario, 2026-11-04)
- Pruebas en el chat real con Groq (ver AUDITORIA «Evaluación funcional del agente IA»). Edge Function v6 desplegada.
- Bugs corregidos: el agente no veía la ubicación (obtenerOrigenActual/solicitarUbicacionGps no existían), la grúa usaba
  otra fórmula que la app, envío Express con origen manual, Autorizar perdía cantidad/destino, la foto no se enviaba ni había
  botón, Versa↔Sentra, Markdown, «no arranca» genérico, decía que cobraba con tarjeta.
- Servidor: rate limit con cuota/espera en métricas, reintento con espera ≤15 s, Retry-After/reintentar_s, tokens_cache y
  tpm_restantes. Navegador: reintento ≤30 s con aviso.
- Medido: N piezas = N+3 llamadas → 6 pasos = 3 piezas. No se subió. Cuota de Groq 8k TPM = cuello de botella (NV-5).
- Suite 321/0/0. Estado del navegador restaurado (carrito vacío, origen pendiente).

## Pendiente (orden)
1. Decisiones del §5 de CHECKLIST_LANZAMIENTO_AUTOTECH.md (identidad, papel, datos semilla, IVA, tarifas).
2. Técnico sin decisión: CK-3 (autoalojar CDN/Tailwind), AC-7 (ajustes ERP en movimientos), PR-10, A11Y-7, SMTP propio (NV-1).
3. Usuario: secret GEMINI_API_KEY (clave nueva) + activar leaked password protection; luego probar el agente con sesión.
4. Cobro: hoy el pedido nace 'Pendiente' sin método de pago (no hay pasarela).
5. ERP: ligar personal a refaccionaria; registrar ajustes de stock en movimientos_inventario.
6. Partir logistics-ecosystem.js; delegación de eventos; Tailwind build; E2E Playwright.

## Datos útiles
- Live Server del usuario ocupa 127.0.0.1:5501 (sirve el árbol de trabajo).
- Postgres 18 local: binarios en /usr/lib/postgresql/18/bin (cluster del sistema apagado; las pruebas usan uno propio en /tmp).
- Socket Unix del scratchpad excede 107 bytes: usar TCP 127.0.0.1.
- Base en vivo: 2 perfiles (ambos empleado, legítimos), 13 productos, 3 refaccionarias, 7 establecimientos verificados, 0 pedidos.
- Tarifas duplicadas JS/SQL a propósito; checkout-servidor.test.mjs las compara.
- AUTOSERVICIO (2026-11-05, todo LOCAL, 755/755): 8f07261 Excel atómico (20261116), 22f0799 DEMO + publicación
  diferida (20261117: publicado_en, negocio_publico en políticas/checkout/SRV), bcdd153 invitaciones de personal
  (20261118, token SHA-256, sin envío de correo), efb1661 motor de reglas/operadores internos/doble aprobación
  (20261119, autoaprobación apagada). Pendiente: autorización para aplicar 20261116–20261119 en orden, con el mismo
  procedimiento de ACTIVACION_ALTA_PRODUCCION.md (respaldo, ensayo, huella md5). Diseño: docs/AUTOSERVICIO_COMERCIAL.md.
- ACTIVACIÓN AUTOSERVICIO (2026-11-05): 20261116–20261119 aplicadas en producción (detalle en
  .claude/tareas/ACTIVACION_AUTOSERVICIO_PRODUCCION.md). Datos de prueba creados: solicitudes #2 (aprobada, DEMO →
  refaccionaria DEMO #4 privada, admin proveedor A) y #3 (aprobada con doble aprobación, DEMO → establecimiento DEMO #8
  privado, admin proveedor B); lotes Excel 1 y 2 (neto cero). Siguiente: avisos externos, contacto cliente-prestador,
  panel de especialidades/cobertura, P0/P1 móvil, preparación del piloto real.
- PENDIENTE DE SEGURIDAD (registrado 2026-11-05 a pedido del dueño): revisar una por una las funciones SECURITY DEFINER
  expuestas a authenticated (Security Advisors las lista como WARN) y las tablas con RLS sin políticas directas,
  comprobando el control de acceso EFECTIVO (permiso interno, pertenencia al negocio, search_path vacío, sin SQL
  dinámico con texto del usuario). No asumir que la advertencia es inofensiva.
- ACTIVACIÓN NOTIFICACIONES (2026-11-05): 20261120 aplicada en producción (detalle en
  .claude/tareas/ACTIVACION_NOTIFICACIONES_PRODUCCION.md). Bandeja en la app activa; correo y push apagados (filas de
  correo nacen descartadas). Sin Edge Functions desplegadas ni tercer cron. Datos de prueba: pedido DEMO #14
  (Confirmado), SRV #6 y #7. Siguiente: contacto cliente-prestador (docs/CONTACTO_SERVICIO.md, solo diseño).
- SRV-20261121 CONTACTO (2026-11-05, LOCAL, no aplicada): Codex implementó migración, reversión, UI y pruebas; Claude
  revisó, corrigió (repintado del sondeo borraba borradores; campo de teléfono ilegible; consulta de prueba) y validó
  826/826 y vista móvil a 360 px. Pendiente: autorización para aplicar en producción, `tel:` en dispositivo, revisión
  legal de docs/PRIVACIDAD_CONTACTO_SERVICIO.md. Pendientes del piloto: docs/PILOTO_PENDIENTES.md.
- ACTIVACIÓN CONTACTO (2026-11-05): 20261121 aplicada en producción con control DEMO (teléfono privado solo si
  solicitud y establecimiento son DEMO). Detalle: .claude/tareas/ACTIVACION_CONTACTO_PRODUCCION.md. Datos de prueba:
  SRV #8 cancelada. Siguiente bloqueo recomendado: aviso de privacidad/términos (revisión legal externa).
- PAQUETE LEGAL Y MÓVIL (2026-11-05): docs/legal/00–11 (borradores para abogado y contador; nada publicado).
  MOV-1: Codex agotó su cuota a mitad; Claude completó (arneses de prueba, FAB solo en móvil, aria-busy) y validó
  836/836 y 360–414 px en el navegador. Pendiente: prueba física de tel: (docs/PRUEBA_MOVIL_DISPOSITIVO.md).
- PRIV-20261122 (2026-11-05, LOCAL, no aplicada): ARCO con permiso `atender_arco`, ciclo de vida (desactivar,
  impedimentos, anonimización sin borrar auth.users), versiones legales (borradores solo en demo), minimización
  apagada por defecto, chat heredado sin persistencia. Codex implementó; Claude corrigió pruebas, renderizado y textos.
  Pendiente: autorización para aplicar 20261122; plazos jurídicos; calendario de días inhábiles.
- ACTIVACIÓN PRIVACIDAD (2026-11-05): 20261122 en producción con verificación previa de JWT (db_pre_request) y
  anonimización apagada. Detalle: .claude/tareas/ACTIVACION_PRIVACIDAD_PRODUCCION.md.
- DEP-1 (2026-11-05, local): `scripts/empaquetar.mjs` → `dist/` (41 archivos, `?v=` en JS/CSS, sin borradores
  legales), `wrangler.jsonc` solo assets, `despliegue/_headers`. Docs: DESPLIEGUE, FINANZAS_Y_PAGOS, PRESUPUESTO.
  Nada desplegado; sin recursos externos creados.
- UI-1 (2026-11-05, local): sistema de diseño (`styles.css` tokens + componentes `at-*`, `ui-sistema-diseno.js`),
  ERP/personal/operadores/historial/prestador rediseñados; sin JSON ni claves técnicas visibles; tablas → tarjetas en
  móvil; selects oscuros; sin desborde horizontal (corregido nombre largo en cabecera). Codex implementó; Claude
  revisó en navegador y corrigió estados ocultos («Estado no disponible»), cabecera y falso positivo del escaneo.
- STAGING (2026-11-05, preparado, sin ejecutar): `scripts/preparar-staging.sh` (pg_dump solo estructura + semillas
  ficticias `supabase/staging/`), puerta `despliegue/acceso-staging.js` (Worker con clave en secreto y cookie HMAC)
  porque Access pide tarjeta. Nada desplegado.
- UI-2 (2026-11-05, local): portada «Todo para tu vehículo, en un solo lugar» (marca AUTOTECH), navegación de
  tareas + menú móvil, categorías, catálogo con filtros plegables, orden por precio/nombre, comparación entre
  tiendas («Precio más bajo», añadir esa oferta), detalle, pie con enlaces legales. Claude corrigió: caché del
  ecosistema sin modo demo (tarjetas mostraban «Refaccionaria #N»), cifras tipo tablero en portada, duplicados de
  vehículo y existencias, botón de quitar del carrito sin nombre accesible. Staging: copia auditada (sin URL, claves,
  correos ni ids en funciones/políticas) y candado extra en el script. 888/888.
- IDENTIDAD ANIMADA (2026-11-05, local): UI-2 había quitado el marcado del fondo y aplanado la portada con reglas
  CSS. Restaurados cuadrícula 3D, ruido y orbes, más líneas que se encienden, horizonte y haces de luz; entrada
  escalonada, destello del titular, luz en categorías y botones, despliegue de comparación/filtros, revelado de
  secciones. Solo transform/opacity, pausa con pestaña oculta, versión estática con movimiento reducido; las
  tarjetas con botones no se mueven en hover. Verificado en navegador (10 animaciones en marcha). 889/889.
- STAGING ABIERTO (2026-11-08/10): Supabase staging `xoucakowjzuqaybawgoy` preparado por el dueño (3er intento; fixes
  9c61289/bfb179a: supabase_admin, privilegios por defecto, huella con search_path fijo). Roles de prueba con
  03_roles_prueba.sql (27b27ab) + tienda2 = cuenta existente edu…, admin solo de refaccionaria DEMO 2. Paquete staging
  exclusivo (744219d), asesor IA apagado en staging. Worker privado `autotech-staging.irving-ramirezgmz.workers.dev`
  con puerta de acceso. Móvil y mapa (a5a29a7, 4d5ba98), MapTiler real con dataviz-dark (clave pública, origen
  workers.dev autorizado). GPS aproximado > 1 km no despacha (ef342c6). Probado por el dueño en Android.
- E2E STAGING 5/5 (2026-11-10, ec45732): pedido DEMO #2 solo en refaccionaria 1; tienda2 no lo lee ni modifica;
  prestador acotado; comprobante y total del cliente ($1,265.56); reservas = stock_reservado. Testing de staging
  CERRADO. Siguiente: preparativos del piloto comercial (dominio, legal, notificaciones, infraestructura, cobros).

## 2026-11-13 · Programa de preparación comercial (Fases 1–2)
- Fase 1 (Claude): `ed16ff4`, `6a16753`. Causas del paso 6 y de la limpieza confirmadas con datos de staging (solo lectura).
  Runbook `scripts/staging-delivery-20261125.sh` ensayado en local. Pendiente 🔐: runbook + E2E 10/10 en staging.
- Documentos de cierre: `c2a515b` (PLAN_CIERRE, ADR, MATRIZ, RIESGOS).
- Fase 2: `92e52c7` — Codex implementó 20261126 (motor económico); Claude corrigió RLS (helper público), guardas de
  dependencia y reversión; 14/14 pruebas Postgres locales. Sin tasas cargadas (ADR-N01/N02 pendientes del dueño).
- Siguiente: Fase 3 (Storage con estado de cuenta, bitácora de documentos, política JWT), Fase 4 (investigación legal).
- Fase 3 (Claude, sin Codex por ser código de seguridad interdependiente): `d73e41e` — 20261127 sesión vigente en
  pre-request y Storage, documentos vía Edge Function `documento-repartidor` (sin desplegar), bitácora y suspensión.
- Fase 4: `da0cd3d` — borradores legales 12–18 con fuentes oficiales (LFT DOF 24-12-2024 en vigor 22-06-2025; Reglas
  IMSS DOF 24-06-2025 vigentes); 20261128 claves legales de repartidores y ARCO con Delivery. Suite 985/985 + 3/3.
- Pendiente 🔐: runbook staging (20261125→20261128) + despliegue de la función + E2E 10/10. ⚖️: dictamen laboral/fiscal.
- Fase 5 (Codex implementa, Claude revisa y prueba): `4138341`+`8b0b029` (20261129 actividad/ingresos/cierres/
  impugnaciones), `238f431` (20261130 incidentes/conducta), `7f09d62` (20261201 reembolsos/ledger/privacidad).
- Fase 6 (Claude): 20261202 salud/límites; compuertas de reversión exacta y restauración real local; CI. 1024/1024.
- Fase 7: READINESS_AUTOTECH.md — no listo para producción (7 bloqueos críticos externos).
- Lección: commit solo en un paso separado tras ver la suite en verde (4138341 entró con una prueba roja).

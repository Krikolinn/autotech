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
- Tarea: ninguna en curso. Esperando revisión/commit del usuario de T1.
- Codex: conexión verificada 2026-11-04 (v0.166.0, modelo gpt-6.1-sol, sandbox read-only, salida 0, ~15k tokens por
  una pregunta corta que leyó un archivo completo → dar a Codex archivos y líneas concretos).

## T1 (2026-11-04) — primera delegación a Codex — LISTA, SIN COMMIT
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

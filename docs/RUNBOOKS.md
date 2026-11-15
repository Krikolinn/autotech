# Runbooks operativos de AutoTech

Toda acción remota (staging, producción, Cloudflare, proveedores) requiere autorización explícita del dueño. Los
valores marcados [MEDIR] no se han medido: no son garantías.

## 1. Compuertas antes de cualquier cambio
`bash scripts/verificar.sh` (también en `.github/workflows/verificar.yml` cuando haya remoto):
- **Secretos:** `scripts/escanear-secretos.mjs` sobre archivos versionados. Las claves anon se permiten; nunca imprime
  el valor encontrado.
- **Frontend:** ninguna referencia a `service_role` ni a `sb_secret_` en archivos del navegador.
- **Suite completa** con Postgres efímero:
  - `tests/cadena-reversion.test.mjs`: revertir 20261202→20261123 devuelve el esquema **exacto** previo y la cadena se
    reaplica;
  - `tests/restauracion.test.mjs`: respaldo y restauración real en otro clúster, con esquema, privilegios, conteos y
    RLS idénticos.
- **Requisito local:** los temporales van a `~/.cache/autotech-pg-pruebas`, porque `/tmp` (tmpfs de 3.8 GB) se llenó
  con la suite en paralelo.

## 2. Despliegue de migraciones
Staging primero, siempre. Plan y regresión transversal: `docs/STAGING_PLAN_20261125_28.md`. Producción: ver
`.claude/tareas/ACTIVACION_DELIVERY_PRODUCCION.md`.
1. Respaldo de producción.
2. Comprobar el md5 de cada migración.
3. Ensayo dentro de una transacción que termina con `RAISE EXCEPTION 'ENSAYO_OK'`.
4. `apply_migration`.
5. Verificación con huella.

### 2.1 Compuerta de producción de AT-CAT-10 (preparada 2026-11-15; NO autorizada)
Estado de producción leído en solo lectura (`uiizllxjrsstefjesmny`): migraciones hasta **20261122**; 14 productos (todos
DEMO); 1 con valores heredados (id 16, negocio 4, DEMO); sin buckets ni archivos; sin permisos internos; 1 superadmin.
**Dependencia bloqueante:** 20261204 usa `public.sesion_vigente()` (20261127) y parchea la lista de permisos que dejan
20261129/20261130. No se aplica sola: primero la cadena 20261123→20261203 (AT-PLT-2, Delivery apagado) y después
20261204 sin cambios, el mismo artefacto ensayado en staging. Una variante solo para producción no se recomienda.
1. Autorizaciones separadas: AT-PLT-2 (cadena) y AT-CAT-10; plan de Supabase con Storage suficiente (abajo).
2. Respaldo: `pg_dump` verificado por restauración local y huella previa (mismo procedimiento que staging, §3).
3. Comprobaciones previas (solo lectura): historial = 20261122; md5 de `negocio_importar_inventario` = `a9c62e10…`
   (coincide con staging antes del parche); listar `productos` con `'Universal'`/`'2015-2025'` y guardarlo.
4. Por cada migración, en orden: md5 del archivo · ensayo transaccional (`ENSAYO_OK`, reversión exacta) · aplicar con
   su fila de historial en la misma transacción · huella. Detenerse ante el primer fallo; no seguir con la siguiente.
5. Posteriores: aserciones de `aserciones_20261204.sql` en solo lectura; humo anónimo (catálogo sin cambios, bucket
   privado, `producto_fotos` vacía); `privado.productos_vehiculo_por_revisar` = la lista del paso 3 (sin reescrituras).
6. Permisos: el superadmin otorga `revisar_catalogo` con `admin_otorgar_permiso_interno` a la persona revisora (nunca a
   sí mismo; queda `otorgado_por`). Sin revisor, las fotos se quedan pendientes y nunca se publican.
7. Monitoreo 72 h: errores 4xx/5xx de Storage y de las RPC `negocio_*`/`interno_*`, tamaño del bucket, cola de pendientes
   y `auditoria_administrativa` (acciones `foto_producto_*`).
8. Recuperación: `reversion_catalogo_fotos_20261204.sql` solo mientras no haya fotos ni permisos `revisar_catalogo` (se
   niega si los hay); con datos reales, corrección hacia adelante o restauración del respaldo con autorización.
**Storage estimado:** ≤ 1 MB por foto y 8 por producto (máximo teórico 8 MB/producto). Uso probable: 3 fotos × ~250 KB
≈ 0.75 MB/producto → ~750 MB por cada 1,000 productos (el plan gratuito incluye 1 GB). **Rendimiento pendiente:** las
tarjetas cargan la foto completa (hasta 1 MB); antes del piloto usar miniaturas (transformación de imágenes de Supabase,
plan Pro) o una segunda variante de 400 px.

## 3. Respaldo y restauración
| Concepto | Estado |
|---|---|
| Procedimiento de restauración | ✅ Probado en local (`tests/restauracion.test.mjs`): 0.4 s con ~1.3 MB. **No es un RTO de producción** |
| Restauración de staging en un clúster aislado | ⬜ Requiere autorización para un `pg_dump` de solo lectura de staging |
| Respaldos de producción | Plan gratuito de Supabase: respaldos diarios sin PITR [VERIFICAR en el plan contratado] |
| RPO propuesto | 24 h con el plan gratuito; ≤ 5 min requiere PITR (plan de pago) [DECISIÓN] |
| RTO propuesto | [MEDIR] con un ensayo sobre una copia de tamaño real |

## 4. Incidentes técnicos
1. **Registrar:** abrir con `interno_incidente_tecnico(NULL, servicio, sevN, NULL, resumen)`. El historial queda inmutable.
2. **Detectar:** `admin_salud_operativa()` devuelve conteos y `alertas`:

   | Alerta | Primer paso |
   |---|---|
   | `vencimiento_de_ofertas_detenido` | Revisar el cron de vencimientos |
   | `reembolsos_atorados` | Revisar el webhook del proveedor |
   | `presencia_desactualizada` | Ver la app del repartidor y la red |
   | `purga_atrasada` | Función de purga de Storage |
   | `notificaciones_fallando` | Proveedor de correo |
   | `incidente_critico` | Atención humana inmediata |

3. **Severidades:**
   - sev1: caída de pedidos, pagos o seguridad;
   - sev2: degradación de un flujo crítico;
   - sev3: función secundaria;
   - sev4: cosmético.
4. **Interruptores para apagar funciones:**
   - Delivery: `UPDATE privado.ajustes_delivery SET habilitado=false`;
   - canal de correo: `notificaciones_canales.activo=false`;
   - asesor IA: `CONFIG_FUNCIONES.asesorIA`;
   - pagos: sin proveedor configurado, el adaptador de pagos está inactivo.
5. **Suspender cuentas comprometidas:** `admin_suspender_cuenta` revoca sesiones y tokens en REST, RPC y Storage.

## 5. Secretos y rotación
| Secreto | Dónde vive | Rotación |
|---|---|---|
| `service_role` / `sb_secret_` | Panel de Supabase y entorno de Edge Functions | Al sospechar una fuga o al salir personal: generar una nueva, actualizar las funciones y revocar la anterior |
| Contraseña de base de datos | Panel de Supabase | Ídem; nunca en archivos ni en el historial de la terminal (usar `read -rs`) |
| `NOTIF_CRON_SECRET`, `whsec_` de Resend | Entorno de Edge Functions | Rotar en el proveedor y en la función, y luego invalidar el anterior |
| `STAGING_CLAVE`/`STAGING_FIRMA` (Worker) | Secrets de Wrangler | `wrangler secret put` |

Privilegios mínimos:
- `service_role` sin acceso a tablas de Delivery (20261125);
- confirmación de pagos solo para `service_role` (20261201);
- revisores sin lectura directa de Storage (20261127).

## 6. Abuso y costos
- **Límites por usuario y hora (20261202):**
  - 10 incidentes;
  - 5 reportes de conducta;
  - 5 reembolsos;
  - 30 evidencias;
  - 240 eventos de actividad;
  - 60 accesos a documentos (20261127).
- Asesor IA: 20 solicitudes por minuto e instancia, más un tope de gasto en la consola del proveedor [CONFIGURAR].
- **Costos** (`docs/PRESUPUESTO.md`):
  - Supabase: Pro para el piloto real (sin pausa por inactividad);
  - MapTiler: plan comercial;
  - Resend: según el volumen;
  - poner alertas de facturación en cada proveedor [CONFIGURAR].

### 6.1 Validación en vivo del asesor IA (diseñada; requiere autorización y claves)
Prerrequisitos: `asesor-ia` no está desplegada en staging; el dueño carga `GROQ_API_KEY` (y opcional `GEMINI_API_KEY`)
como secretos de la función en staging, con tope de gasto en cada consola; se autoriza desplegarla y empaquetar staging
con `AUTOTECH_ASESOR_IA=activo`. Se usa una cuenta temporal de cliente (`qa-navegador`) y nada se escribe en producción.
| Prueba | Envío al proveedor | Consumo estimado | Éxito |
|---|---|---|---|
| «balatas para Versa 2019» | instrucciones + 14 herramientas (~14.3 k caracteres ≈ 3.6 k tokens) + mensaje; resultados del catálogo DEMO (nombres, precios, vehículo indicado, `fuentes`); sin correo, ubicación ni datos de cuenta | 2–4 llamadas · ~15–25 k tokens de entrada, ≤ 1 k de salida c/u | usa `buscar_refacciones_multirefaccionaria`; solo menciona productos devueltos; cita compatibilidad «según el vendedor»; precios con IVA idénticos al catálogo; no afirma «es compatible» |
| Foto auténtica de una refacción (propia, sin personas, placas ni documentos) | lo anterior + 1 imagen reducida a ≤ 1600 px | 2–3 llamadas · imagen ~1–2 k tokens (Gemini) | llama `reconocimiento_visual_pieza_o_vin` con `certeza`; con certeza baja pide datos sin buscar; nunca presenta la identificación como hecho |
Estado (2026-11-15): función desplegada en staging con guarda de prueba; sin claves de proveedor (sondeo de costo cero:
`staging-orquestador.sh e2e-fotos sondeo-ia`). Para ejecutar: `QA_PUERTO=<puerto en ORIGENES_PERMITIDOS> QA_ASESOR_IA=activo`
con `qa-navegador ejecutar`.
Resultado (2026-11-15): Groq respondió en texto (gpt-oss-120b, 2 llamadas, 6,465 tokens); la foto recibió 429 de Groq
en `qwen/qwen3.8-27b` (cuota de la cuenta gratuita o acceso al modelo; sin tipo de límite en la respuesta). Recorrido:
`QA_RECORRIDOS=ia QA_PUERTO=5501 QA_ASESOR_IA=activo … qa-navegador ejecutar cliente`; métricas en `function_logs`.
Solo texto: `QA_RECORRIDOS=ia-texto` (registra también las fichas del catálogo).

Validación textual cerrada (2026-11-15, 2 llamadas gpt-oss-120b, 6,825 tokens): la búsqueda dibuja una **ficha de
producto** con datos del catálogo (nombre, marca, número de parte, precio con IVA, existencias, vendedor, ID,
compatibilidad atribuida al vendedor, DEMO y foto aprobada); el modelo solo explica. La compatibilidad lleva
`vehiculoCliente` y `faltaParaConfirmar` para que no vuelva a pedir lo que el cliente ya dijo.

Prueba visual (2026-11-15, `QA_RECORRIDOS=ia-foto`; foto «Disk brake dsc03682», D. Monniaux, CC BY-SA 3.0): acceso a
`qwen/qwen3.8-27b` confirmado sin costo (`e2e-fotos sondeo-ia` → GET /models 200; ese endpoint no envía encabezados de
cuota). Sin 429: Qwen leyó la foto (5,704+143 tokens) y gpt-oss redactó sin ella (3,462+102). Defecto: la herramienta no
pasaba la pieza inferida y la respuesta dijo «no permite identificar»; corregido (`piezaProbable` + certeza), **pendiente
de revalidar** con autorización. El 429 anterior de Qwen llegó sin tipo de límite ni `retry-after`: causa no determinable;
desde v5 se registran `tipo` y los encabezados `x-ratelimit-*` de cada 429, y en staging el navegador no reintenta.

Prueba visual final (2026-11-15, 2 llamadas, 9,307 tokens; traza saneada en el informe de `ia-foto`): Qwen identificó
«pinza de freno con disco de freno», certeza media, y la herramienta transmitió `piezaProbable` y certeza. **No pasó:**
gpt-oss lo dijo como hecho y afirmó que AutoTech no lo vende, porque la frase completa no coincidía con «DEMO · Disco de
freno ventilado» (STG-FRE-002). Corregido sin nuevas llamadas: búsqueda por componente (`componentesDePieza`), aviso
`SIN_COINCIDENCIAS_VISUAL`, `paraElCliente` y ficha «Identificación por foto · INFERENCIA» con la certeza (o «no
indicada»). Sin revalidación en vivo: requiere nueva autorización.
Límites que se comprueban: 20 solicitudes/min por usuario (429 con espera), ≤ 6 pasos por mensaje, ≤ 3 imágenes y
≤ 6 MB por solicitud, sesión obligatoria (401) y origen permitido (403). Total de las dos pruebas: < 100 k tokens.

### 6.2 AT-SEC-7 · Control comercial del consumo de IA (APLICADO EN STAGING 2026-11-15; producción NO autorizada)

**Estado en staging (2026-11-15), sin llamadas de generación a proveedores:**
- Respaldo `staging_antes_consumo_ia_20261205` verificado: restauración local, 120 tablas, 0 errores.
- Ensayo `supabase/staging/ensayos/ensayo_20261205.sql`: todas las aserciones en verdadero y reversión exacta.
- Migración aplicada y registrada como `20261115065030_consumo_ia_20261205` (md5 del historial = md5 del archivo).
- `asesor-ia` v6 desplegada.
- `bash scripts/staging-orquestador.sh e2e-fotos control-ia` (11/11):
  - 401 sin sesión y 403 cuenta no autorizada;
  - 503 `presupuesto_global` y 503 `ia_desactivada`;
  - 429 `limite_usuario_dia` y `limite_usuario_visual`;
  - 409 repetida y en curso;
  - 503 `control_no_disponible` con el permiso de la RPC retirado (falla cerrada);
  - sin acceso de cliente a las RPC, a las tablas ni al resumen, y resumen para superadmin;
  - concurrencia en la base: 10 reservas con tope 3 → 3; 6 cierres → 1 efectivo; misma clave → 1; modelo sin
    tarifa con costo > 0.
- Red de seguridad durante la prueba: `global_usd_dia = 0`. Al terminar se restauró la configuración propuesta y se
  borraron los datos de prueba.
- Logs: 0 eventos `asesor_ia.intento` o `asesor_ia.resultado`; el único contacto con Groq fue GET /models (sondeo).
- Nota: el historial de staging no registra las migraciones base (≤ 20261122) ni 20261124, aunque sus objetos
  existen (situación previa conocida).

Migración `supabase/migrations/20261205_consumo_ia.sql` (reversión `supabase/operaciones/reversion_consumo_ia_20261205.sql`)
y módulo `supabase/functions/asesor-ia/consumo.js`. Pruebas: `tests/consumo-ia.test.mjs` (Postgres real, 12) y
`tests/asesor-ia-consumo.test.mjs` (6).

**Corrección 20261206 (local, sin aplicar):** la revisión independiente encontró, y
`tests/consumo-ia-respaldo.test.mjs` confirmó, que un timeout seguido de un respaldo rebasaba los techos.
- Ejemplo: con un techo diario de 4,024 tokens, el contador llegó a 6,724; con 3 modelos, a 11,548. El techo de USD
  también se rebasaba.
- Causa: la reserva cubría un intento y el cierre suma cada intento que pudo consumir.
- Corrección: `ia_ampliar_reserva` (solo `service_role`, mismos bloqueos y límites, máximo 5 intentos por solicitud) y
  el hook `autorizarIntento` de `ejecutarConRespaldo`. Tras un intento incierto, el respaldo solo se llama si la
  ampliación cabe; si no, la cadena se detiene con el error del intento previo.
- Staging no estaba expuesto (un intento por solicitud, sin segunda ronda); producción sí (cadena de 2–3 modelos).
- Segunda observación (corregida en la misma 20261206 antes de aplicarla): la ampliación respeta `max_tokens_reserva`
  como tope **acumulado** por solicitud (código `limite_por_solicitud`), también con ampliaciones simultáneas de la
  misma solicitud. Una ampliación negada no modifica la reserva ni los contadores.
- Las reservas son estimaciones conservadoras, no una garantía sobre la facturación del proveedor: el cierre registra
  el consumo real que informe, aunque supere lo estimado.
- Para staging: respaldo, ensayo y aplicación de 20261206, y luego `asesor-ia` v7 (requiere autorización).

**Flujo por solicitud** (Edge Function, con el usuario ya autenticado y el cuerpo validado):
1. `ia_reservar_consumo` (solo `service_role`) bloquea los contadores en orden fijo (mes global → día global → día del
   usuario) y comprueba: pausa, tamaño, idempotencia, por minuto, simultáneas, por día, fotos, tokens del usuario,
   simultáneas globales y presupuesto global (solicitudes, tokens, USD día y mes). Si pasa, suma lo estimado y crea la reserva.
2. Se llama al proveedor (cadena actual, sin cambios).
3. `ia_finalizar_consumo` en `finally`, con cada intento clasificado:
   - `ok`: tokens reales del proveedor (si faltan, lo reservado).
   - `sin_consumo`: el proveedor respondió con un rechazo definitivo (429/498, 401/403, 404, 400/422, 413) o no se le
     llamó. Libera tokens y costo; la solicitud sigue contando contra abuso.
   - `incierto`: timeout, red, 5xx, respuesta ilegible o herramienta inválida tras un 200, o una excepción a mitad del
     intento. **Conserva lo reservado**, porque el proveedor pudo facturarlo.
4. Si el cierre nunca llega, la reserva vence (`vigencia_reserva_s`) y pasa a `incierta` conservando lo reservado. Si el
   resultado real llega tarde, se corrige con él. Un segundo cierre no cambia nada.

**Garantías:**
- **Sin control no hay gasto:** si las RPC no responden, la función devuelve 503 y no llama al proveedor.
- **Nada se cobra dos veces:** la misma clave de idempotencia (por usuario) nunca consume dos veces, ni en paralelo.
- **Sin datos de más:** el costo usa `privado.ia_tarifas`; un modelo sin tarifa se cobra con la más alta. Los logs
  llevan el id de la reserva, nunca el del usuario, y la clave del proveedor nunca llega a la base.

**Mensajes:**

| Situación | Estado | `codigo` |
|---|---|---|
| Límite personal | 429 | `limite_usuario_*` |
| Presupuesto global | 503 | `presupuesto_global` |
| Capacidad momentánea | 503 | `capacidad_global` |
| Pausa | 503 | `ia_desactivada` |
| Proveedor saturado | 429 | `rate_limit` (sin reintento en staging) |
| Modelo no disponible | 503 | `modelo_no_disponible` |
| Control caído | 503 | `control_no_disponible` |
| Repetida | 409 | `solicitud_repetida` / `solicitud_en_curso` |
| Error técnico | 502/504 | — |

**Tarifas sembradas** (USD por millón de tokens, consultadas el 2026-11-15):
- Fuente console.groq.com/docs/models:
  - gpt-oss-120b: 0.15 / 0.60;
  - gpt-oss-20b: 0.075 / 0.30;
  - qwen3.8-27b: 0.80 / 4.00 (las imágenes cuentan como entrada).
- Fuente aistudio.google.com/docs/pricing:
  - gemini-2.5-flash: 0.30 / 2.50. Obsoleto: desde 2026-12-01 se enruta a gemini-3.5-flash-lite, así que hay que
    actualizar su tarifa antes de usarlo.

**Límites propuestos** (sembrados para staging/piloto; los comerciales de producción requieren aprobación del dueño).
Mediciones en staging: una llamada de texto ≈ 3.4–3.5 k tokens de entrada + ~100 de salida; una consulta típica son
2 llamadas (≈ 7 k tokens); con foto ≈ 9.3 k (Qwen cuesta ~5× gpt-oss). La reserva estima ≈ 6 k por llamada
(caracteres/3 + 1,024 de salida + 2,560 por foto), así que sobreestima.

| Parámetro | Valor | Razón |
|---|---|---|
| `usuario_por_minuto` | 6 | Un mensaje usa 2–3 llamadas: permite 2–3 mensajes/min |
| `usuario_simultaneas` | 2 | El ciclo es secuencial; 2 tolera dos pestañas |
| `usuario_por_dia` | 40 | ≈ 15–20 consultas al día |
| `usuario_visuales_dia` | 5 | Las fotos son lo más caro |
| `usuario_tokens_dia` | 250,000 | 40 reservas × ~6 k |
| `global_por_dia` | 300 | ≈ 100–150 consultas |
| `global_tokens_dia` | 1,000,000 | — |
| `global_usd_dia` | 1.00 | Peor caso: ~1 M tokens de Qwen |
| `global_usd_mes` | 15.00 | — |
| `global_simultaneas` | 10 | — |
| `max_tokens_reserva` | 40,000 | — |
| `vigencia_reserva_s` | 120 | El presupuesto de la función es 45 s |

La cuota gratuita del proveedor sigue como protección adicional, no como control.

**Operación** (SQL de administrador, por entorno; cada cambio debe quedar anotado en la bitácora):
- Pausa: `UPDATE privado.ia_config SET activo=false, actualizado=now();`
- Ajustar un límite: `UPDATE privado.ia_config SET global_usd_dia=…, actualizado=now();`
- Nueva tarifa: `INSERT … ON CONFLICT (proveedor,modelo) DO UPDATE …`, siempre con `fuente` y `consultada`.
- Monitoreo: `SELECT public.admin_consumo_ia(7);` (solo superadmin; sin identificar usuarios). Revisar `inciertas`
  y `abiertas`: muchas inciertas indican timeouts del proveedor que se cuentan de forma conservadora.

**Riesgos y pendientes:**
- Los bloqueos de las filas globales serializan las reservas. Es adecuado para la escala del piloto; con mucho
  tráfico, particionar los contadores.
- Falta retención de `ia_reservas` (propuesta: 90 días) y alertas automáticas al 80 % del presupuesto.
- La estimación por caracteres no es el tokenizador real. El cierre corrige con el dato real, pero la comprobación
  del límite usa la estimación.
- El límite de 20/min en memoria por instancia sigue como primera barrera barata; la autoridad es la base.

**Optimización** (revisada, sin cambios de comportamiento):
- **Ya aplicada:**
  - la foto solo viaja en la primera llamada;
  - fotos de hasta 1600 px;
  - búsquedas de varias piezas en una sola llamada;
  - fichas del catálogo fuera del texto libre;
  - sin reintentos en staging.
- **Mayor ahorro posible:** las declaraciones de herramientas (11.8 k caracteres ≈ 3 k tokens) viajan en cada
  llamada. Hay dos opciones: enviar solo las herramientas pertinentes al paso, o confirmar si el caché de prompts de
  Groq (`tokens_cache`) las cubre.
- **Otras opciones:**
  - recortar resultados de herramientas devueltos al modelo;
  - historial de 30 a 12 turnos;
  - fotos a 1024 px para identificar (requiere validar la calidad).
- **Fragilidad de 14,297/14,300:** propuesta de presupuestos separados (instrucciones ≤ 2,600; herramientas ≤ 11,900),
  o subir el tope a 15,000 (≈ +175 tokens por llamada, < USD 0.00003 en gpt-oss). No se cambió para no alterar el
  comportamiento validado.

**Validación en staging** (requiere autorización explícita; ninguno de estos pasos se ha ejecutado):
1. `bash scripts/staging-orquestador.sh respaldo`
2. `bash scripts/staging-orquestador.sh ensayo supabase/migrations/20261205_consumo_ia.sql` (transacción que no confirma).
3. `bash scripts/staging-orquestador.sh aplicar supabase/migrations/20261205_consumo_ia.sql`, luego `… verificar`.
4. Revisión de solo lectura: tablas en `privado`, `EXECUTE` de las RPC solo para `service_role`, `admin_consumo_ia`
   solo para `authenticated` con chequeo de superadmin.
5. Desplegar `asesor-ia` v6 (index.ts + proveedores.js + consumo.js) **después** de la migración, porque sin las RPC
   falla cerrada; luego confirmar el contenido desplegado.
6. Pruebas sin tokens:
   - `e2e-fotos sondeo-ia` (sigue sin costo);
   - con `activo=false`, una solicitud de cuenta temporal debe dar 503 `ia_desactivada` sin llamada al proveedor;
   - con el contador diario de la cuenta temporal ya al tope (`INSERT INTO privado.ia_contadores … solicitudes =
     usuario_por_dia`), su siguiente envío debe dar el 429 personal (`limite_usuario_dia`) sin llamada al proveedor;
   - restaurar la configuración.
7. Opcional, solo con autorización de tokens: una consulta de texto real (≤ 2 llamadas) para comparar el cierre con
   `function_logs`.
8. Reversión si algo falla: redesplegar v5 y ejecutar `reversion_consumo_ia_20261205.sql` (se niega con reservas abiertas).

## 6-bis. E2E de staging automatizadas (orquestador)

Objetivo: que Claude ejecute las E2E Marketplace y Delivery en **staging** sin ver credenciales.

**Configuración única (en tu terminal, no en el chat):**

```bash
bash scripts/credenciales-staging.sh guardar
```

- Pide sin eco la conexión de staging (Session pooler) y la service role de staging; rechaza producción.
- Las cifra con `systemd-creds --user` (clave del equipo + tu usuario) en `~/.config/autotech/credenciales/`
  (directorio 700, archivos 600), con vigencia de 30 días. Nunca se escriben en claro ni entran en Git.
- `estado` dice si siguen vigentes (sin mostrarlas); `borrar` las elimina. Al vencer, el orquestador se detiene con
  `ALTO` y hay que repetir `guardar`.

**Ejecución:** `bash scripts/staging-orquestador.sh` (Claude puede invocarlo sin aprobación: regla en
`.claude/settings.json`).

- Descifra en memoria; las credenciales llegan a `psql` por variables de libpq y a Node por entorno, nunca por argumentos.
- Marketplace → Delivery (Delivery solo si Marketplace pasó). No aplica migraciones (`E2E_SIN_MIGRAR=1`).
- Cada E2E limpia sus identidades temporales y apaga Delivery al salir, aunque falle o se interrumpa.
- Verificación final de solo lectura: 8 contadores que deben ser 0 (Delivery encendido, cuentas E2E no desactivadas o no
  bloqueadas, perfiles privilegiados, membresías, permisos internos, repartidores operativos, ofertas vigentes).
- Informe saneado en `reportes/staging_e2e_<sello>.md` (fuera de Git, permisos 600): sin JWT, contraseñas, cadenas de
  conexión, claves ni correos E2E. Veredicto APROBADA solo con ambas E2E en 0 y los 8 contadores en 0.

**Respaldo con las mismas credenciales:** `bash scripts/staging-orquestador.sh respaldo <etiqueta>` (p. ej.
`pre_20261203`): pg_dump verificado por restauración local, nunca sobrescribe. No está en la lista de permitidos: pide
aprobación en cada uso. La verificación local corre sin las variables libpq de staging.

**Ensayo y aplicación con las mismas credenciales:** `staging-orquestador.sh ensayo supabase/staging/ensayos/<x>.sql`
ejecuta un ensayo que nunca se confirma (`scripts/validar-ensayo.mjs`: una sola transacción, sin COMMIT/END/ROLLBACK/
SAVEPOINT/PREPARE ni metacomandos; al cerrar la sesión Postgres revierte). `staging-orquestador.sh aplicar
supabase/migrations/<x>.sql` aplica UNA migración y la registra en `supabase_migrations.schema_migrations` en la misma
transacción, se niega si ya figura y comprueba que el md5 del historial sea el del archivo. Ambos piden aprobación.

**Generar un ensayo:** `node scripts/generar-ensayo.mjs <migración> <reversión> <aserciones.sql> [simulación.sql] >
supabase/staging/ensayos/ensayo_<fecha>.sql`. Incluye huella de esquema (funciones, restricciones sin NOT NULL, RLS y
ACL, triggers, políticas incluida Storage, buckets y ACL de esquemas), conteos de tablas previas y reversión exacta.
Probarlo primero contra una réplica local en el orden de staging. Las reversiones que borran buckets deben habilitar
`storage.allow_delete_query` solo en su transacción y solo con el bucket vacío (Supabase lo bloquea por defecto).

**Verificación sin E2E:** `bash scripts/staging-orquestador.sh verificar` (pide aprobación): humo anónimo de solo
lectura (`scripts/humo-anonimo-staging.mjs`: catálogo abierto; entregas, aceptaciones, datos personales, panel de
repartidor y Storage cerrados; salud de Auth), los 8 contadores finales y Auth legible. Para migraciones que no tocan
flujos de Marketplace o Delivery; las que sí, exigen la E2E completa.

**Restauración de prueba:** `scripts/verificar-respaldo.mjs` crea `pg_trgm`, `pgcrypto` y `uuid-ossp` en `extensions`
como en staging y guarda el texto de cada error; un respaldo apto restaura con 0 errores.

**Auth legible:** el veredicto exige además que el listado administrativo de Auth responda sin error. Un valor que Auth no
sabe leer (como `banned_until='infinity'`, corregido en 20261203) haría fallar ese listado con HTTP 500. Para bloqueos
indefinidos usar siempre una fecha finita (`now()+interval '100 years'`).

**Controles de Claude Code** (`.claude/settings.json`): se niega `systemd-creds decrypt|cat`, `keyctl read|print|pipe`,
leer o editar `~/.config/autotech/**` y ejecutar `credenciales-staging.sh guardar|borrar`.

**Riesgo residual:** cualquier proceso con tu mismo usuario en este equipo puede descifrar las credenciales (es el
alcance de `systemd-creds --user`). Las reglas de denegación son por prefijo de comando y no impiden toda forma
indirecta; la garantía real es que los scripts no imprimen secretos y que la salida pasa por `sanear-salida.mjs`.
Mitigación: vigencia de 30 días, solo credenciales de staging, y `borrar` al terminar una tanda de pruebas.

## 7. Lo que NO está cubierto todavía
- Alertas automáticas (correo o mensajería) cuando `admin_salud_operativa` reporte alertas: requiere un cron y el canal
  de correo activo.
- Monitoreo externo de disponibilidad (uptime) del sitio.
- Pruebas de carga.
- Revisión móvil y de accesibilidad en dispositivos reales (`docs/PILOTO_PENDIENTES.md` §3).

# Plan de validación en staging: migraciones 20261125–20261128

Nada se ejecuta sin autorización explícita del dueño. Producción no se toca. Delivery permanece apagado salvo durante
la E2E (el trap lo apaga al salir).

## 1. Matriz de dependencias
| Migración | Requiere | Objetos que reemplaza | Superficie afectada | Reversión |
|---|---|---|---|---|
| 20261125 correcciones | 20261123, 20261124 | `privado.delivery_apto`; revoca privilegios de service_role en Delivery | Solo Delivery | `reversion_delivery_correcciones_20261125.sql` |
| 20261126 economía | 20261125 (comprueba su respaldo) | Triggers nuevos en `ofertas_entrega` y `entregas` | Solo Delivery (despacho y aceptación) | `reversion_economia_delivery_20261126.sql` (se niega con subsidios comprometidos) |
| 20261127 seguridad | 20261126 | **`public.verificar_cuenta_activa` (pre-request de TODA la API REST)**, políticas de `storage.objects` del bucket de documentos | **Transversal**: cada petición autenticada a PostgREST | `reversion_seguridad_documentos_sesiones_20261127.sql` |
| 20261128 legal | 20261127 | CHECK de `documentos_legales` y `aceptaciones_documentos`; `privado.exportar_datos` (renombrada y envuelta) | Privacidad/ARCO | `reversion_legal_delivery_20261128.sql` (se niega si hay aceptaciones de repartidores) |

## 2. Riesgos específicos de 20261127
- Toda petición con JWT de usuario consulta `auth.users`, `cuentas_estado` y `auth.sessions` (búsquedas por clave primaria).
- Un token sin claim `session_id` sigue funcionando (compatibilidad).
- Un token con `session_id` de una sesión borrada o vencida recibe 42501 `sesion_revocada`. Comportamiento esperado: al
  cerrar sesión «en todos los dispositivos», los access tokens dejan de servir de inmediato.
- Un baneo en Auth con fecha futura rechaza el token aunque no exista fila en `cuentas_estado`.

## 3. Secuencia propuesta (cada paso se detiene ante un fallo)
1. **Preflight de solo lectura:** migraciones aplicadas, Delivery apagado, negocios DEMO y conteo de sesiones activas.
2. **Respaldo** a `respaldos/` (esquema y datos de las tablas afectadas, definiciones de las funciones reemplazadas,
   políticas de `storage.objects`). Crear un respaldo **no** prueba la restauración.
3. `bash scripts/staging-delivery-20261125.sh`: limpieza E2E + 20261125 + verificación.
4. Aplicar 20261126 y verificar: triggers presentes, cero parámetros y cero subsidios.
5. Aplicar 20261127 y correr de inmediato la **regresión transversal** (§4). Si cualquier punto falla, revertir 20261127
   antes de continuar.
6. Desplegar la Edge Function `documento-repartidor` (requiere autorización aparte).
7. Aplicar 20261128 y verificar con `mis_datos_personales` de una cuenta de prueba.
8. `bash scripts/e2e-delivery-staging.sh`: 10/10, limpieza verificada y Delivery apagado.

## 4. Regresión transversal tras 20261127 (toda la API, no solo Delivery)
| Prueba | Cómo | Esperado |
|---|---|---|
| Catálogo anónimo | Abrir staging sin sesión | Productos visibles |
| Cliente con sesión | Login, carrito, cotizar y crear pedido | OK |
| Negocio | Bandeja de pedidos, cambio de estado | OK |
| Prestador | Solicitudes de servicio | OK |
| Admin | ERP, comisiones, ARCO | OK |
| E2E general | `node scripts/e2e-staging.mjs` (5 verificaciones) | 5/5 |
| Cerrar sesión global | Logout global y reuso del access token anterior | 42501 `sesion_revocada` |
| Service role | Edge Functions de notificaciones (si están desplegadas) | Sin cambios |

## 5. Reversión
En orden inverso: 20261128 → 20261127 → 20261126 → 20261125. 20261127 se puede revertir sola si falla la regresión
transversal: restaura la función de pre-request y las políticas previas desde `privado.seguridad_respaldo`.

## 6. Extensión 20261129–20261202 (Fase 5–6)
Se aplican después de 20261128, en orden, tras la E2E 10/10. Antes de cada una: `tests/cadena-reversion.test.mjs` en
verde localmente. Después de 20261130, repetir la E2E de Delivery: reemplaza `negocio_solicitar_repartidor` (agrega
restricciones de asignación). Después de 20261202, comprobar `admin_salud_operativa()` con una cuenta supervisora.

## 7. Bitácora de ejecución en staging
### 2026-11-13 · Compuerta 20261125 (autorizada) — APROBADA
- Respaldo `respaldos/staging_pre_20261125_20261113T234538Z.dump` (sha256 `55e2885ed2a77ef7…`, archivo `.sha256`
  local). Restaurado en local: 82 tablas y 191 filas iguales a staging, igual que `auth` y `storage`. El único error
  de `pg_restore` es el índice trigram que requiere `pg_trgm`: con la extensión presente hay 0 errores.
- Limpieza E2E (`e2e_limpieza.sql`, md5 `b3e0e576c764`):
  - 10 cambios (8 cuentas desactivadas, 1 vínculo revocado, 1 repartidor suspendido) y 0 fallos;
  - huella de las cuentas reales idéntica antes y después.
- Ensayo de 20261125 terminado en `ENSAYO_OK`; se comprobó que no persistió nada.
- Aplicada `20261125` (md5 `9345aca064ea`), registrada como `20261114000405_delivery_correcciones_20261125`.
- Verificación posterior:
  - `delivery_apto` nueva, definer, con `search_path` vacío y sin EXECUTE para anon, authenticated ni service_role;
  - respaldo de la definición previa guardado;
  - service_role sin privilegios en las 9 tablas de Delivery;
  - authenticated sin escritura; anon solo lee `delivery_tarifas`;
  - RLS en las 9 tablas, con 10 políticas;
  - 0 repartidores aptos o disponibles;
  - pre-request intacto;
  - Auth (13 usuarios, 9 sesiones, 33 refresh) y Storage (2 objetos, bucket privado) sin cambios.
- **Delivery: apagado.**
- Security Advisors: único hallazgo nuevo, INFO `rls_enabled_no_policy` en `privado.delivery_correcciones_respaldo`
  (intencional: sin acceso por API). Advertencias previas sin cambio: RPC definer ejecutables por diseño y
  `auth_leaked_password_protection` desactivada (ajuste del panel de Auth; requiere autorización).

### 2026-11-14 · Compuerta 20261126 (autorizada) — APROBADA
- **Precondiciones:**
  - respaldo `sha256 -c` OK;
  - 20261125 registrada; 20261126 ausente;
  - Delivery apagado;
  - md5 de la migración `877d492e00dc`; `supabase/` sin cambios locales.
- **Ensayo** (archivo íntegro con `COMMIT` sustituido por `ENSAYO_OK`): llegó al final. Verificado sin residuos (0 tablas,
  columnas, triggers o funciones nuevas).
- **Aplicada** como `20261114001228_economia_delivery_20261126`.
- **Objetos:**
  - 3 tablas con RLS y 3 políticas;
  - 4 triggers (`economia_oferta`, `economia_entrega_antes`, `economia_entrega_despues`, `economia_parametros_inmutables`);
  - columnas `condiciones_economicas` en ofertas y entregas (las 2 filas previas quedan en NULL, sin reescritura);
  - 7 RPC definer con `search_path` vacío, solo para authenticated;
  - funciones privadas no expuestas;
  - authenticated sin escritura; anon y service_role sin acceso.
- **Sin datos financieros creados:** 0 parámetros, 0 subsidios, 0 consumos, 0 eventos de auditoría económica.
- **Comportamiento** (como superusuario, en una transacción revertida):
  - oferta con déficit sin subsidio → `margen_negativo`;
  - reducción del pago de una entrega existente → `Pago y tarifa protegidos`;
  - margen positivo aceptado con `rentabilidad_confirmada=false` (6 costos no cuantificados).
- **Huella antes/después idéntica:** cuentas reales, pedidos, sub-órdenes, entregas, ofertas, liquidaciones (0), tarifas
  (1), Auth 13/9/33, Storage 2.
- **Delivery: apagado.**
- **Security Advisors:**
  - nuevas solo las 7 RPC en «definer ejecutable por authenticated», por diseño, con autorización interna;
  - nada para anon;
  - sin hallazgos nuevos de RLS.

### 2026-11-14 · Compuerta 20261127 + Edge Function (autorizada) — APLICADA; pendiente E2E con credenciales
- **Preflight:**
  - respaldo `sha256 -c` OK; 20261125 y 20261126 instaladas; Delivery apagado;
  - md5 de la migración `622954640ca3`, de la reversión `4e687826065d` y de la función `d2c987bdbc6f` + `c12b4b3800ba`;
  - vía de recuperación: SQL como `postgres` (sin PostgREST, no le aplica el pre-request) y la reversión versionada;
  - sesiones: 9 (3 reales válidas, 6 E2E de cuentas desactivadas y baneadas).
- **Ensayo** (archivo íntegro + simulación PostgREST con rol `authenticated` y claims `sub`/`session_id`):
  - 3 sesiones reales aceptadas; 6 E2E rechazadas (`cuenta_desactivada`);
  - sesión inexistente rechazada (`sesion_revocada`); anon permitido;
  - sin residuos.
- **Aplicada** como `20261114005211_seguridad_documentos_sesiones_20261127`.
- **Verificación:**
  - 6 funciones del dueño `postgres`, todas definer con `search_path` vacío (`sesion_vigente` y `verificar_cuenta_activa`
    para anon, authenticated y service_role; las demás solo para authenticated);
  - 9 políticas en `storage.objects` (nuevas `delivery_documentos_sesion` R y `delivery_documentos_cupo` R);
  - bitácora con RLS, sin escritura de authenticated ni acceso anon;
  - respaldo de la función y de 2 políticas previas;
  - pre-request intacto; Auth 13/9/33; Storage 2; Delivery apagado.
- **Regresión anónima REST/Auth/Storage** (catálogo, refaccionarias, documentos legales, denegaciones de `entregas`,
  `repartidor_mi_panel` y Storage, salud de Auth y JWT basura): **idéntica a la línea base (8/8)**.
- **Simulación por rol (revertida):**
  - reales: pre-request OK y lectura del perfil propio (3/3);
  - E2E rechazadas (6/6);
  - nadie lee el bucket con su JWT, incluido el dueño desactivado;
  - `interno_autorizar_documento` 42501 sin permiso (9/9); bitácora invisible.
- **Edge Function `documento-repartidor`:**
  - versión 1, `verify_jwt=true`; el código desplegado es idéntico al del repositorio;
  - sin Authorization 401; JWT inválido 401; token anon 403 `Acceso denegado` con `no-store`;
  - motivo o id inválido 400; GET 405;
  - CORS solo para orígenes permitidos; origen ajeno 403.
- **Pendiente:**
  - E2E general (5/5) y E2E de Delivery 10/10 con credenciales: revisor autorizado, revisor suspendido, acceso cruzado,
    token revocado tras logout global y bitácora;
  - configurar el secreto `ORIGENES_PERMITIDOS` de la función en staging con el origen del sitio de staging
    (workers.dev) para usarla desde el navegador; la E2E (sin cabecera Origin) no lo necesita.

### 2026-11-14 · Primera ejecución del orquestador — NO APROBADA (defecto real de producto)
- Marketplace 5/5 y Delivery 10/10; verificación final de lectura 8/8 en 0; Delivery apagado.
- Falló la limpieza por Auth del repartidor tras `admin_suspender_cuenta`: logout y baneo HTTP 500.
- Causa (logs de Auth): `privado.bloquear_acceso` (20261122) escribía `banned_until='infinity'`, que Auth no puede leer
  («Scan error … banned_until … into type *time.Time»). Afecta suspensión, desactivación y anonimización.
- Corrección local: `20261203_bloqueo_compatible_auth.sql` + reversión exacta; prueba `tests/bloqueo-auth.test.mjs`.

### 2026-11-14 · Compuerta 20261203 (autorizada, solo staging) — APLICADA; E2E APROBADA
- **Estado previo:** 4 migraciones (20261123, 20261125–20261127); 1 cuenta con `'infinity'`, la del repartidor E2E;
  **0 cuentas reales afectadas**; 5 cuentas no E2E sin baneo (huella `13a0bc3e…`); Delivery apagado.
- **Orden de historial:** adelantar 20261203 a 20261128–20261202 da el mismo esquema que el orden canónico, y la
  reversión en orden inverso de staging vuelve exacta (prueba nueva en `tests/cadena-reversion.test.mjs`). Sin conflicto.
- **Respaldo nuevo** `respaldos/staging_pre_20261203_20261114T042428Z.dump` (1 542 386 bytes, sha256 `24afd5cf7ebef877…`,
  `.sha256` verificado); restaurado en local: 88 tablas, conteos idénticos a staging tabla por tabla; 1 error conocido
  (índice `pg_trgm`). El respaldo previo intacto. Veredicto APTO.
  - Defecto corregido al respaldar: las variables libpq de staging pasaban al Postgres local de verificación
    (`PGSSLMODE=require`); la verificación corre ahora en un subshell sin ellas.
- **Ensayo** (archivo íntegro, COMMIT sustituido): `ENSAYO_OK {"infinito":0,"funciones_infinito":0,
  "funciones_corregidas":2,"e2e_reparadas_finitas":18}`; sin residuos.
- **Aplicada** como `20261114043215_bloqueo_compatible_auth_20261203`.
- **Verificación:**
  - 0 cuentas y 0 funciones con `'infinity'`; 18/18 cuentas E2E con baneo finito ~100 años y desactivadas;
  - `bloquear_acceso` y `anonimizar_cuenta`: definer, `search_path=""`, ACL `postgres=X/postgres`, dueño `postgres`
    (sin cambios; solo el cuerpo);
  - cuentas no E2E: misma huella, ninguna baneada;
  - Security Advisors: 193 hallazgos antes y después, 0 nuevos, 0 resueltos.
- **E2E única** (`reportes/staging_e2e_20261114T043336Z.md`, 600, sin patrones sensibles): **APROBADA**.
  - Marketplace 5/5 y Delivery 10/10, limpieza Auth y SQL completas en ambas;
  - verificación final 8/8 en 0; Auth lista todas las cuentas sin HTTP 500 (nueva comprobación del orquestador);
  - logs de Auth de la ventana: 0 respuestas 500 (2 logout 403 `session_not_found` esperados: sesiones ya revocadas);
  - 28 identidades E2E bloqueadas con baneo finito; 0 repartidores disponibles; Delivery apagado.

### 2026-11-14 · Compuerta 20261128 (autorizada, solo staging) — APLICADA; APROBADA sin E2E completa
- **Estado previo:** 20261203 sana (0 `'infinity'`, 2 funciones corregidas con la misma firma, 28 E2E bloqueadas,
  cuentas reales `13a0bc3e…`); objetos de 20261124 presentes (aplicados con la entrada `delivery_20261123`); 7 documentos
  legales en `borrador`, 0 aceptaciones; Delivery apagado.
- **Respaldo** `respaldos/staging_pre_20261128_20261114T051027Z.dump` (1 550 004 bytes, sha256 `03da0841d140a189…`,
  `.sha256` verificado). Restauración local con `pg_trgm`, `pgcrypto` y `uuid-ossp` en `extensions`: **0 errores**,
  88 tablas, conteos idénticos a staging. (El verificador ahora crea esas extensiones y guarda el texto de cada error;
  con eso el respaldo previo también restaura con 0 errores: el error conocido era la falta de `pg_trgm`.)
- **Impacto:** amplía 2 CHECK (3 claves legales y contexto `repartidor`; filas existentes compatibles); respaldo de
  las definiciones en `privado.legal_delivery_respaldo` (RLS, sin grants); `exportar_datos` → `exportar_datos_base` +
  envoltura con la sección `delivery` (llamadores `mis_datos_personales` y `arco_exportar_titular` la usan por nombre);
  sin cambios de políticas ni de datos existentes; no publica documentos.
- **Ensayo** (migración y reversión versionadas en una sola transacción revertida): `ENSAYO_OK` con todo verdadero:
  CHECK ampliados, respaldo 2 filas con RLS y sin grants, exportación no ejecutable por anon/authenticated/service_role,
  definer y `search_path` vacío, exportación previa idéntica (repartidor E2E y cuenta real), sección `delivery` de 7
  claves (repartidor: 1 entrega, 2 documentos; sin rutas, revisor ni actor), cuenta real con sección vacía, 0
  documentos publicados, **reversión exacta** (misma huella de funciones, restricciones, tablas y políticas). Sin residuos.
- **Aplicada** como `20261114051458_legal_delivery_20261128`.
- **Verificación:** md5 de las 3 funciones y de los 2 CHECK idénticos a una réplica local en el orden de staging;
  CHECK validados; dueño `postgres`, ACL `postgres=X/postgres`; `mis_datos_personales()` como `authenticated` (cuenta
  real activa, transacción revertida) devuelve la sección `delivery` vacía y la llamada directa sigue bloqueada;
  documentos 7 borradores; cuentas reales con la misma huella.
- **Security Advisors:** 193 → 194; único nuevo `rls_enabled_no_policy` (INFO) en `privado.legal_delivery_respaldo`,
  por diseño (deny-all, como los demás respaldos).
- **Regresión** (`bash scripts/staging-orquestador.sh verificar`, `reportes/staging_verificacion_20261114T051655Z.md`):
  humo anónimo 8/8, verificación final 8/8 en 0, Auth legible, Delivery apagado. E2E completa no justificada: el
  ensayo demostró que la migración solo cambia sus 3 funciones, 2 CHECK y 1 tabla (ninguna de flujos Marketplace o
  Delivery).
- **Legal:** los documentos de repartidores siguen siendo borradores en `docs/legal`; no están aprobados jurídicamente.

### 2026-11-14 · Compuerta 20261129 (autorizada, solo staging) — APLICADA; E2E APROBADA
- **Estado previo:** 20261128 instalada; 0 `'infinity'`; 28/28 E2E bloqueadas; 3 repartidores E2E suspendidos y no
  disponibles; 3 entregas (2 entregadas, 1 cancelada); 2 liquidaciones pagadas; cuentas reales `13a0bc3e…`; Delivery apagado.
- **Respaldo** `respaldos/staging_pre_20261129_20261114T055234Z.dump` (1 555 965 bytes, sha256 `ad84a6d9d847d78a…`,
  verificado): restauración local con extensiones, 0 errores, 89 tablas; huella de conteos idéntica a staging
  (`06fbee57…`, 430 filas).
- **Impacto analizado:** amplía 2 CHECK (`economia_parametros` + `salario_minimo_mensual`; `notificaciones` +
  `delivery_impugnacion`), parche textual verificado de `admin_guardar_parametro_economico`, 7 tablas nuevas con RLS
  (2 parámetros operativos sembrados: latido 120 s, impugnación 30 días), triggers AFTER en `repartidores`, `entregas`,
  `cuentas_estado` (eventos solo para repartidores) y `repartidor_documentos` (auditoría de rechazos); historial
  inmutable; 22 funciones definer con `search_path` vacío. Ninguna fila existente se modifica ni se crean eventos
  retroactivos.
- **Ensayo** (`supabase/staging/ensayos/ensayo_20261129.sql`, md5 `f086963a9a3f`, vía `staging-orquestador.sh ensayo`):
  `ENSAYO_OK` con todo verdadero — datos previos intactos tras aplicar y tras revertir; CHECK y parche; RLS; sin acceso
  anon/service_role; authenticated solo lectura; funciones `privado` no ejecutables por authenticated y `public` no por
  anon; simulación (subbloque revertido): el repartidor genera `disponible`, `reactivacion`, `suspension` de sistema,
  otra cuenta 0 eventos, historial inmutable, RLS 3 propios / 0 ajenos, parámetros invisibles a no supervisores;
  **reversión exacta**. Sin residuos.
- **Aplicada** con `staging-orquestador.sh aplicar` como `20261114055910_operaciones_repartidores_20261129`
  (registro en el historial en la misma transacción; md5 del historial = md5 del archivo `4acf2783fdbb…`;
  `created_by='staging-orquestador.sh'`).
- **Verificación:** 68 objetos de la migración idénticos a la réplica local (las 25 líneas extra locales son
  restricciones NOT NULL que PostgreSQL 18 registra en `pg_constraint` y 17 no); conteos de las 89 tablas previas
  idénticos al respaldo; cuentas reales sin cambios. Pruebas locales `operaciones-repartidores` 8/8.
- **Security Advisors:** 194 → 208: 12 WARN de RPC definer para authenticated (todas con guarda interna:
  `delivery_supervisor`, `es_superadmin` o `delivery_usuario`) y 2 INFO de tablas `privado` deny-all. Nada para anon.
- **E2E única** (`reportes/staging_e2e_20261114T060200Z.md`): **APROBADA** — Marketplace 5/5, Delivery 10/10,
  limpieza completa, verificación final 8/8 en 0, Auth legible, logs de Auth sin 500 (31×200, 9×204, 2×403
  `session_not_found` esperados). Los triggers registraron el flujo real: 6 eventos de sistema del repartidor E2E
  (`disponible`, `aceptacion`, `recogida`, `entrega`, `no_disponible`, `suspension`); 0 eventos de cuentas reales;
  0 cierres e impugnaciones (la reversión sigue siendo posible). 38/38 identidades E2E bloqueadas; Delivery apagado.

### 2026-11-14 · Bloque 20261130 → 20261201 → 20261202 (autorizado, solo staging) — APLICADO; APROBADO
Herramientas: `scripts/generar-ensayo.mjs` (ensayo desde los archivos versionados + aserciones con nombre en
`supabase/staging/ensayos/aserciones_<fecha>.sql`), `staging-orquestador.sh ensayo|aplicar|verificar|respaldo` y una
consulta de despliegue por objeto (`despliegue_<fecha>.sql`) contra una réplica local en el orden de staging.

| | 20261130 incidentes | 20261201 reembolsos | 20261202 salud |
|---|---|---|---|
| Respaldo (sha256, tablas, restauración) | `c777251a7f74…` · 98 · 0 errores | `849a0cd14f99…` · 107 · 0 errores | `7d4269300afe…` · 116 · 0 errores |
| Conteos respaldo = staging | `92081206…` (578 filas) | `d19144bd…` (731) | `239e8451…` (756) |
| Ensayo con reversión | ENSAYO_OK, reversión exacta | ENSAYO_OK, reversión exacta | ENSAYO_OK, reversión exacta |
| Versión registrada | `20261114070005` | `20261114070650` | `20261114071203` |
| Despliegue = repositorio | 89/89 objetos | 95/95 | 27/27 |
| Datos previos | intactos | intactos salvo +1 parámetro esperado; 5/5 entregas finales con `finalizada_en` | intactos |
| Advisors nuevos | 14 WARN + 2 INFO | 6 WARN + 3 INFO | 2 WARN + 1 INFO |
| Verificación posterior | E2E 5/5 + 10/10 | `verificar` (humo 8/8, contadores 0, Auth legible) | E2E 5/5 + 10/10 |

- **Defecto encontrado en staging y corregido antes de aplicar 20261130:** Supabase prohíbe borrar filas de Storage
  por SQL (`storage.protect_delete`); las reversiones de 20261130 y de 20261124 (ya instalada) borraban su bucket así
  y habrían fallado. Ahora habilitan `storage.allow_delete_query` solo en su transacción y solo tras comprobar que el
  bucket está vacío. La compuerta de reversión local instala la misma protección (falla sin la corrección, pasa con
  ella).
- **Ajustes del método:** ensayo con `search_path=''` fijo (20261130 usa `SET LOCAL search_path` y alteraba la huella);
  huella sin restricciones NOT NULL (PostgreSQL 18 vs 17); conteos por tabla para cambios esperados.
- **Advisors (todos previstos):** cada WARN es una RPC definer para `authenticated` con guarda interna comprobada
  (`delivery_usuario`, `delivery_supervisor`, `conducta_operador`, o predicado booleano con `sesion_vigente` usado por
  RLS); cada INFO es una tabla `privado` deny-all (RLS sin políticas ni grants). Nada nuevo para anon.
- **Pagos:** la única Edge Function desplegada es `documento-repartidor` (v2, solo lee `SUPABASE_*` y
  `ORIGENES_PERMITIDOS`); ningún código desplegado importa el adaptador de pagos; ninguna sentencia SQL llama a la red;
  0 reembolsos, asientos y cobros. No se pudieron listar nombres de secretos con las herramientas disponibles.
- **Límites (20261202):** incidente 10, conducta 5, reembolso 5, evidencia 30, actividad 240 por hora; simulación
  (revertida): sin usuario no cuenta, con usuario la 3.ª de 2 se rechaza con `limite_uso`; tras la E2E,
  `limites_uso`=0.
- **Endurecimiento pendiente (bajo):** `privado.proteger_columnas_refaccionaria()`, `privado.proteger_rol_perfil()`
  (triggers) y `privado.zona_horaria_valida(text)` conservan EXECUTE de PUBLIC desde migraciones antiguas; no son
  invocables con efecto, pero conviene revocarlo en una migración futura.
- **Estado final:** 10 migraciones en el historial; 58/58 identidades E2E bloqueadas; cuentas reales `13a0bc3e…` sin
  cambios; 0 `'infinity'`; 0 incidentes técnicos, reembolsos e impugnaciones (las reversiones siguen siendo posibles);
  Delivery apagado; 0 repartidores disponibles. Logs de Auth sin 500 en las tres E2E.
- **Recuperación:** primero corrección hacia adelante; las reversiones versionadas se niegan cuando exista historia
  operativa (incidentes, reembolsos, cierres o incidentes técnicos). Respaldos previos a cada migración en `respaldos/`.

## 8. Bloque 20261130–20261202: informe consolidado (APLICADO y aprobado el 2026-11-14; ver §7)
Revisión en paralelo por tres agentes de solo lectura (uno por migración) e integración y verificación por el agente
principal. Ninguno tocó staging ni el repositorio; sus hallazgos clave se comprobaron contra el SQL.

| Migración | Requiere | Toca lo existente | E2E tras aplicarla | Pruebas locales |
|---|---|---|---|---|
| 20261130 incidentes y conducta | `repartidor_impugnaciones` (20261129) | reemplaza `admin_reactivar_cuenta` y `negocio_solicitar_repartidor` (mismo comportamiento con 0 incidentes/restricciones); reconstruye 2 CHECK; bucket `incidentes-evidencia` + 6 políticas de Storage | **Sí** (Delivery usa `negocio_solicitar_repartidor`) | `incidentes-conducta` 9/9 |
| 20261201 reembolsos y contabilidad | `public.incidentes` (20261130) | `UPDATE entregas SET finalizada_en` (≤3 filas, sin cambio de estado); +1 parámetro `umbral_doble_aprobacion`=1000; renombra `anonimizar_cuenta` → `_base` conservando el baneo finito de 20261203 | No obligatoria (`verificar`) | `reembolsos-privacidad` 8/8 |
| 20261202 salud y límites | `ledger_asientos` (20261201) | 5 triggers BEFORE INSERT `limite_uso` (sin tocar filas) | Sí, como cierre del bloque | `salud-operativa` 3/3 |

- **Dinero:** ninguna sentencia transfiere dinero ni llama a un proveedor. Un reembolso es imposible en staging
  (`reembolsos_cobros_confirmados` vacía y nada la escribe). El adaptador `pagos-core.js` solo se activa con los
  secretos `PAGOS_PROVEEDOR='prueba'` y `PAGOS_PERMITIR_PRUEBA='true'`, que no existen; aun así no hace fetch y ninguna
  Edge Function lo importa. Verificar en la compuerta que esos secretos no existan.
- **Límites (20261202, ventana 1 h por usuario):** incidente 10, conducta 5, reembolso 5, evidencia 30, actividad de
  repartidor 240 (solo origen `repartidor`). Sin `auth.uid()` no se cuenta (postgres, service_role y limpieza exentos).
  Ninguna E2E actual inserta en esas tablas.
- **Correcciones integradas en local (comprobadas):**
  - Reversión de 20261201 dejaba `USAGE` en `privado` para `service_role` (concedido por la migración para el webhook
    de pagos). Ahora lo revoca. La compuerta de reversión incluye ACL de esquemas y lo detectaba (falla antes, pasa
    después).
  - 20261201 exige que el parche textual de `admin_guardar_parametro_operativo` surta efecto (antes sería un cambio
    silencioso nulo). md5 nuevos: migración `33d3c3a372ab`, reversión `fa52a02d7d05`.
- **Riesgos aceptados y documentados:**
  - 20261130 inserta el bucket sin `ON CONFLICT`: reaplicar tras un COMMIT parcial fallaría (los ensayos revierten).
  - Las reversiones se niegan con historia operativa: 20261130 con incidentes, reportes, evidencias u operadores con
    `atender_conducta`; 20261201 con reembolsos o asientos; 20261202 con un solo incidente técnico. Al primer uso real,
    revertir deja de ser opción: se corrige hacia adelante.
  - La reversión de 20261201 no se niega si hay filas en `reembolsos_cobros_confirmados` (hoy imposible).
  - El historial de `incidentes_tecnicos` es inmutable por trigger normal (no `ENABLE ALWAYS`); riesgo bajo.
- **Huellas:** excluir restricciones `contype='n'` al comparar con la réplica local (PostgreSQL 18 vs 17).
- **Plan de aplicación recomendado:** 20261130 → E2E completa; 20261201 → `verificar` + aserciones del ensayo;
  20261202 → E2E completa como cierre del bloque. Cada una con respaldo, ensayo (`ensayo`) y aplicación (`aplicar`).
  Las aserciones listas para cada ensayo están en los informes de los agentes, que se trasladarán a
  `supabase/staging/ensayos/` al preparar cada compuerta.

## 9. Plan original del bloque 20261128–20261202 (superado por §8; las huellas de 20261201 cambiaron)
- **Orden:** ~~20261128~~ (aplicada) → 20261129 → 20261130 → 20261201 → 20261202, uno por compuerta; cada archivo exige el anterior
  (`RAISE` si falta) y es transaccional. 20261203 ya está instalada: 20261201 renombra `anonimizar_cuenta` a
  `anonimizar_cuenta_base` conservando el cuerpo corregido (probado en orden de staging).
- **Huellas md5 (archivo · reversión):** 20261128 `e752709750f6`·`2cbc227188cb`; 20261129 `4acf2783fdbb`·`4e7eb792f364`;
  20261130 `84a90f1e0615`·`ed5423393091`; 20261201 `80ec14c42d13`·`afcdff94aa75`; 20261202 `eb365ac5aaf7`·`24b56ff811f6`.
- **Por compuerta:** respaldo nuevo (`bash scripts/staging-orquestador.sh respaldo pre_<fecha>`), ensayo con COMMIT
  sustituido, aplicación versionada, verificación de funciones/RLS/privilegios/advisors y huella de cuentas reales.
- **Cuidados conocidos:**
  - 20261128 solo registra documentos legales como borradores; no publica versiones ni inventa textos;
  - 20261201 es registro contable: ninguna instrucción transfiere dinero; el adaptador de pagos sigue apagado;
  - 20261202 agrega límites de uso por triggers: revisar que las E2E no los alcancen;
  - la reversión de 20261202 se niega si hay incidentes técnicos registrados.
- **Al final del bloque:** una sola ejecución del orquestador (Marketplace 5/5, Delivery 10/10, limpieza completa,
  Auth legible, Delivery apagado).

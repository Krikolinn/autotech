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

## 8. Siguiente bloque 20261128–20261202 (preparado, NO aplicado; requiere autorización)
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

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

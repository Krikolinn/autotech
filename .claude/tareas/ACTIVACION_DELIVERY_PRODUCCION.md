# Activación de AutoTech Delivery en producción (preparada, NO aplicada)

Requiere autorización explícita del dueño. Delivery queda **apagado** (`privado.ajustes_delivery.habilitado=false`):
nadie puede ofrecer, aceptar, recoger ni entregar hasta un cambio posterior, también autorizado.

## Migraciones, en orden
1. `supabase/migrations/20261123_delivery.sql` — reversión `supabase/operaciones/reversion_delivery_20261123.sql`
2. `supabase/migrations/20261124_delivery_comercial.sql` — reversión `supabase/operaciones/reversion_delivery_comercial_20261124.sql`
3. `supabase/migrations/20261125_delivery_correcciones.sql` — reversión `supabase/operaciones/reversion_delivery_correcciones_20261125.sql`
   (cuentas baneadas/eliminadas/bloqueadas dejan de ser aptas; service_role sin privilegios en tablas de Delivery;
   valida la matriz de privilegios y se revierte sola si no se cumple; idempotente).
4. `supabase/migrations/20261126_economia_delivery.sql` — reversión `supabase/operaciones/reversion_economia_delivery_20261126.sql`
   (motor económico: bloquea margen negativo sin subsidio; no carga tasas).
5. `supabase/migrations/20261127_seguridad_documentos_sesiones.sql`. Reversión: `supabase/operaciones/reversion_seguridad_documentos_sesiones_20261127.sql`.
   - Sesión vigente en el pre-request y en Storage.
   - Afecta a **todas** las peticiones REST: probar primero en staging.
   - Requiere desplegar la Edge Function `documento-repartidor` para que los revisores vean documentos.
6. `supabase/migrations/20261128_legal_delivery.sql`. Reversión: `supabase/operaciones/reversion_legal_delivery_20261128.sql`.
7. `20261129_operaciones_repartidores.sql`, `20261130_incidentes_conducta.sql`, `20261201_reembolsos_privacidad.sql` y
   `20261202_salud_operativa.sql`, cada una con su reversión en `supabase/operaciones/`.
   - 20261130 reemplaza `negocio_solicitar_repartidor` y `admin_reactivar_cuenta`.
   - 20261201 envuelve `privado.anonimizar_cuenta`.
Revertir en orden inverso, de 20261202 a 20261124. `tests/cadena-reversion.test.mjs` lo prueba en local.

## Estado de producción verificado (solo lectura, 2026-11-12)
0 sub-órdenes con repartidor, 0 sub-órdenes `Confirmada`/`En ruta`, sin tablas de Delivery, 0 buckets,
`codigos_entrega` con `intentos`/`usado_en`, 2 triggers previos en `sub_ordenes_envio`.

## Qué cambia en objetos existentes
- Reemplaza (con respaldo de la definición previa para la reversión): `negocio_bandeja_pedidos`,
  `mis_permisos_internos`, `admin_otorgar_permiso_interno`, `privado.notificacion_destinatario_vigente`,
  `privado.notificar` (lista de datos por evento `delivery_*`).
- Amplía los CHECK de `operadores_internos.permiso` (`revisar_repartidores`) y de eventos/entidades de notificaciones.
- Nuevo trigger `delivery_estado_suborden` en `sub_ordenes_envio`: con un repartidor asignado, solo él pasa la
  sub-orden a `En ruta`/`Entregada`; cancelaciones y vencimientos retiran ofertas y entregas.
- Storage: bucket privado `repartidor-documentos` y políticas en `storage.objects` limitadas a ese bucket
  (las restrictivas usan `bucket_id <> 'repartidor-documentos' OR …`, no afectan otros buckets).

## Procedimiento (el mismo de las activaciones anteriores)
1. Respaldo de esquema y datos afectados en `respaldos/` (600, fuera de Git).
2. Cargar los tres archivos en `privado.migraciones_pendientes` y comprobar md5 contra el repositorio.
3. Ensayo: aplicar los tres dentro de un bloque que termina en `RAISE EXCEPTION 'ENSAYO_OK'` (no deja cambios).
4. Aplicar 20261123, 20261124 y 20261125 con `apply_migration` desde el texto almacenado.
5. Verificar: `habilitado=false`, bucket privado, políticas, `negocio_bandeja_pedidos` con `entrega`, huella de
   funciones igual a la cadena local, Security Advisors sin hallazgos nuevos de Delivery.
6. Borrar la tabla de preparación. Registrar el resultado aquí.

## Antes de encender Delivery (decisiones del dueño)
Contrato y aviso de privacidad de repartidores (ubicación en vivo), tarifa/porcentaje del repartidor, periodicidad
de liquidación, quién revisa documentos (cuenta interna con `revisar_repartidores`), y el interruptor.

## Validación previa en staging (E2E v2)
1. Aplicar 20261125 en staging: `bash scripts/aplicar-migracion-staging.sh supabase/migrations/20261125_delivery_correcciones.sql`.
2. `bash scripts/e2e-delivery-staging.sh`. Al salir, siempre ejecuta `supabase/staging/e2e_limpieza.sql` (idempotente,
   solo cuentas `autotech-e2e-*@example.com`, se niega sin los negocios `DEMO · % Staging`) y apaga Delivery.
3. Recuperación manual tras un corte: repetir solo el paso de limpieza
   `psql "$STAGING_DB_URL" -X -qAt -v ON_ERROR_STOP=1 -f supabase/staging/e2e_limpieza.sql`; un error
   `LIMPIEZA INCOMPLETA {...}` indica qué invariante sigue sin cumplirse (solo conteos).
Una E2E correcta en staging no autoriza producción.

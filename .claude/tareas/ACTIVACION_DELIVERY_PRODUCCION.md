# Activación de AutoTech Delivery en producción (preparada, NO aplicada)

Requiere autorización explícita del dueño. Delivery queda **apagado** (`privado.ajustes_delivery.habilitado=false`):
nadie puede ofrecer, aceptar, recoger ni entregar hasta un cambio posterior, también autorizado.

## Migraciones, en orden
1. `supabase/migrations/20261123_delivery.sql` — reversión `supabase/operaciones/reversion_delivery_20261123.sql`
2. `supabase/migrations/20261124_delivery_comercial.sql` — reversión `supabase/operaciones/reversion_delivery_comercial_20261124.sql`
Revertir en orden inverso (primero 20261124).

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
2. Cargar ambos archivos en `privado.migraciones_pendientes` y comprobar md5 contra el repositorio.
3. Ensayo: aplicar ambos dentro de un bloque que termina en `RAISE EXCEPTION 'ENSAYO_OK'` (no deja cambios).
4. Aplicar 20261123 y luego 20261124 con `apply_migration` desde el texto almacenado.
5. Verificar: `habilitado=false`, bucket privado, políticas, `negocio_bandeja_pedidos` con `entrega`, huella de
   funciones igual a la cadena local, Security Advisors sin hallazgos nuevos de Delivery.
6. Borrar la tabla de preparación. Registrar el resultado aquí.

## Antes de encender Delivery (decisiones del dueño)
Contrato y aviso de privacidad de repartidores (ubicación en vivo), tarifa/porcentaje del repartidor, periodicidad
de liquidación, quién revisa documentos (cuenta interna con `revisar_repartidores`), y el interruptor.

# Activación en producción de 20261113, 20261114 y 20261115 (2026-11-05)

Autorización: mensaje del usuario «Sí, autorizo aplicar las migraciones 20261113, 20261114 y 20261115 en Supabase
producción, con verificaciones previas obligatorias».

## Efectos
| Migración | Efecto | Datos existentes |
|---|---|---|
| 20261113_srv_privacidad_columnas | Privilegios por columna en solicitudes, ofertas e historial SRV (sin cliente_id/actor_id/creada_por); política de ofertas con helper definer `privado.es_cliente_de_solicitud` | Sin cambios |
| 20261114_proteccion_negocios | Trigger que protege es_demo/verificado/reseñas/propietario en establecimientos; retira el INSERT directo; historial de sub-órdenes sin actor_id | Sin cambios |
| 20261115_alta_comercial | 4 tablas nuevas (catálogo de 8 actividades, solicitudes, verificaciones, historial), 11 RPC, 2 políticas RESTRICTIVE de UPDATE en negocios suspendidos/revocados | Sin cambios |

Ninguna contiene DELETE, TRUNCATE ni DROP TABLE; los UPDATE de negocios/perfiles viven solo dentro de RPC.

## Comprobaciones previas
- `node --test tests/*.test.mjs`: 642/642.
- Producción con A, B y SRV aplicadas (hasta 20261112); políticas, triggers y grants iguales a lo probado; ninguna
  vista depende de las tablas tocadas; `actualizar_calificacion_destino` es SECURITY DEFINER (el trigger no la bloquea).
- Respaldo: `respaldos/produccion_pre_alta_20261105T1952Z.json` (600, fuera de Git): negocios, membresías,
  capacidades, cobertura, roles, políticas, privilegios y conteos.
- Reversión: `supabase/operaciones/reversion_alta_20261115.sql` (revierte 15 y 14) +
  `supabase/operaciones/reversion_srv_privacidad_20261113.sql`; `tests/reversion-privacidad.test.mjs` exige estado
  idéntico al previo y reaplicación.
- Ensayo en producción: las tres en una transacción terminada por excepción (ENSAYO_OK, 8 actividades, trigger,
  INSERT denegado, cliente_id/actor_id ocultos, 7 establecimientos, 3 refaccionarias); comprobado que no persistió.

## Aplicación y verificación
- apply_migration: srv_privacidad_columnas_20261113, proteccion_negocios_20261114, alta_comercial_20261115.
- Huella md5 de las 18 funciones, 12 políticas, privilegios de columna y catálogo idéntica a PostgreSQL local.
- Security Advisors: sin hallazgos nuevos fuera de la categoría intencional de RPC SECURITY DEFINER.
- Sesiones reales: cliente DEMO borrador → enviada → retirada → enviada; superadmin en revisión, verificación
  guardada, aprobación con verificaciones pendientes / actividad no declarada / rechazo sin motivo denegados;
  rechazo con motivo. Cliente: tomar/aprobar/listar admin e INSERT directo → 42501; sigue `cliente`.
- Regresión: catálogo, pedidos, ofertas propias, solicitudes SRV, bandeja de tienda y de prestador; actor_id y
  cliente_id ocultos; cron de reservas y mantenimiento con ejecuciones correctas.
- No se aprobó ninguna solicitud en producción: la aprobación crea negocios no DEMO públicos. Aprobada, suspendida,
  reactivada y revocada quedan cubiertas por tests/alta-comercial.test.mjs.

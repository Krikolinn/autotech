# Activación en producción de 20261122 (privacidad operativa, 2026-11-05)

Autorización: «Autorizo aplicar la migración 20261122 en Supabase producción, siguiendo nuestro procedimiento seguro.»

## Endurecimiento previo
- **JWT ya emitidos:** borrar sesiones no invalida los tokens de acceso vigentes (hasta 1 h).
  `public.verificar_cuenta_activa()` se registra como `pgrst.db_pre_request` del rol `authenticator`: PostgREST la
  ejecuta antes de cada petición y rechaza las cuentas `desactivada` o `anonimizada`. Tiene EXECUTE para anon,
  authenticated y service_role, para no romper peticiones con la clave de servicio.
- **Anonimización apagada:** `privado.ajustes_privacidad.anonimizacion_habilitada=false`. `arco_ejecutar_cancelacion`
  falla con `anonimizacion_deshabilitada`. Solo se enciende con SQL del dueño tras la revisión legal.
- Pruebas: PostgreSQL 20/20; suite aislada 864/864 antes de aplicar.

## Procedimiento
- Producción: sin conflictos; las 3 funciones reemplazadas tienen la misma huella que en el repositorio; el rol
  `authenticator` conserva `supautils, safeupdate`, `statement_timeout` y `lock_timeout` (solo se agrega
  `pgrst.db_pre_request`); ninguna sentencia nueva viola `safeupdate`.
- Respaldo: `respaldos/produccion_pre_privacidad_20261105.json` (600).
- Staging privado: md5 `6394eb62104ab5c35ec8086c586f5e73` (55 760 bytes) igual al repositorio.
- Ensayo con excepción: 0 baneos, 0 perfiles alterados, 0 estados de cuenta, 0 aceptaciones; 7 documentos en
  borrador; anonimización false; 0 privilegios directos; anon solo `documentos_legales_vigentes` y
  `verificar_cuenta_activa`; cron intacto. Sin persistencia.
- Aplicada como `privacidad_operativa_20261122`; staging eliminado. Las 42 funciones nuevas o reemplazadas tienen
  la misma huella que en local (`160e53c5…`).

## Verificación con sesiones DEMO
- Cliente:
  - 7 documentos en borrador;
  - exportación de 19 secciones, incluido el chat heredado;
  - ARCO sin autenticación reciente → `autenticacion_reciente_requerida`;
  - impedimento `pedidos_activos` (pedido DEMO #14);
  - consentimiento de promociones registrado con `modo_prueba` y retirado;
  - bandeja ARCO y tabla directa denegadas.
- Superadmin: bandeja ARCO vacía; permiso `atender_arco` listado.
- Anónimo: catálogo de documentos (7).
- **JWT previo:** con `cuentas_estado=desactivada` (sin baneo), el token vigente del cliente fue rechazado en RPC,
  tabla y checkout (`cuenta_desactivada`). Al quitar la marca, todo funcionó; la marca de prueba se eliminó.
- Regresión: bandeja de la tienda, resumen, inventario y bandeja SRV correctos; los 2 cron con ejecuciones
  correctas.
- Advisors: «RLS sin políticas» (INFO) en las 6 tablas nuevas; WARN esperadas para las 2 funciones anónimas.
- Estado final: 0 cuentas en `cuentas_estado`, 0 baneos, 0 aceptaciones reales, 0 solicitudes ARCO.

# Activación de auxilio vial (SRV-1a + SRV-1b + SRV-1c) en producción

Requiere autorización explícita del usuario. Proyecto `uiizllxjrsstefjesmny` (plan Free: sin backups automáticos ni PITR).
Si cualquier paso falla o muestra diferencias importantes: detenerse, no continuar y no ejecutar reversiones destructivas
automáticamente.

## Resultado de la activación — MIGRACIONES APLICADAS 2026-11-05 07:30–07:35 UTC (autorizada por el usuario)
- Previas: Git limpio en 1c9b051; suite 567/567; Fases A/B intactas (14 migraciones, job de reservas con corridas OK, 0
  sub-órdenes abiertas, stocks iguales); huella de las 71 funciones previas `f4e68160…`.
- Respaldo: `respaldos/produccion_pre_srv_20261105T0720Z.json` (600; ledger, reglas, auditoría, configuración,
  establecimientos, cron.job, políticas del ledger, checksums y 5 definiciones protegidas).
- Ensayo con ROLLBACK en 3 partes (todas revertidas): (1) todo el DDL de 20261110/11/12, 28 funciones y el job → 10 tablas
  con RLS, 2 jobs, huella previa intacta; (2) y (3) las 11 funciones restantes de 20261111 + sus GRANT (la primera parte no
  las incluía: se completó el ensayo antes de aplicar). Producción verificada sin cambios después de cada ensayo.
- Aplicadas: `proveedores_auxilio_20261110`, `solicitudes_servicio_20261111`, `srv_mantenimiento_cron_20261112`.
- Verificación: huella de las 39 funciones SRV idéntica al repositorio (`a9f43752…`, COLLATE "C"); 71 previas sin cambio;
  RLS en las 10 tablas; GRANT solo SELECT donde corresponde (sin GRANT en códigos ni transiciones); índices únicos de oferta
  enviada/aceptada y de `solicitud_servicio_id`; jobs: `autotech_liberar_reservas` (sin cambios) y
  `autotech_mantenimiento_servicios` (*/5), ambos `succeeded` a las 07:35. Advisors: solo WARN intencionales.
- Interfaz en producción: categorías cargan, sin peticiones fallidas, formulario pide iniciar sesión.
- PENDIENTE: prueba de extremo a extremo con las 3 cuentas de prueba (no creadas aún). La activación comercial NO está
  finalizada.

## 0. Estado actual verificado (previo) (solo lectura, 2026-11-05)
- Migraciones aplicadas hasta `pg_cron_vencimientos_20261110` (Fase A + Fase B). Ninguna tabla SRV existe.
- pg_cron instalado; un solo job: `autotech_liberar_reservas` (*/5, postgres, activo). No se toca.
- `establecimientos_servicio`: 7 filas, TODAS `es_demo = true`, `verificado = false`, sin propietario. `modo_demo = true`.
- `auditoria_administrativa` sin columna `establecimiento_id` (la añade 20261110). `configuracion_publica` sin claves SRV.
- Helpers presentes: `privado.json_numero`, `coordenada_valida`, `distancia_km`, `es_superadmin`, `nuevo_codigo_entrega`,
  `tasa_iva_operacion`; `public.modo_demo_activo`.
- Perfiles: 2 (propietario superadmin y otra cuenta real «empleado» sin membresías). No hay cuentas de prueba.

## 1. Dependencias exactas
| Migración | Depende de |
|---|---|
| `20261110_proveedores_auxilio` | establecimientos_servicio, profiles, configuracion_publica, auditoria_administrativa (20261105), privado.es_superadmin (20261104), json_numero/coordenada_valida/distancia_km (20261103), modo_demo_activo (20261103) |
| `20261111_solicitudes_servicio` | 20261110; comisiones_ledger/reglas (20261106) + columnas fiscales (20261108); nuevo_codigo_entrega (20261106); tasa_iva_operacion + `tasa_iva` (20261108) |
| `20261112_srv_mantenimiento_cron` | 20261111; esquema `cron` (ya instalado). Solo crea/reemplaza el job `autotech_mantenimiento_servicios`. |
Nota: el archivo del repo `20261110_pg_cron_vencimientos.sql` ya está aplicado (`pg_cron_vencimientos_20261110`); no se reaplica.

## 2. Respaldo (antes de tocar nada)
1. Respaldo lógico JSON en `respaldos/produccion_pre_srv_<UTC>.json` (700/600, fuera de Git): `comisiones_ledger`,
   `comisiones_reglas`, `auditoria_administrativa`, `configuracion_publica`, `establecimientos_servicio`, `cron.job`, y
   checksums de productos, refaccionarias, productos_costos, establecimientos_servicio, profiles, pedidos, sub_ordenes_envio,
   movimientos_inventario (mismo método que la Fase B).
2. Definiciones (`pg_get_functiondef`) de las funciones que SRV no debe cambiar, para comparar después:
   checkout_crear_pedido, negocio_confirmar_entrega, liberar_reservas_vencidas, privado.devengar_comision_suborden,
   admin_recalcular_comision; y las políticas actuales de `comisiones_ledger`.

## 3. Ensayo con ROLLBACK (completo, no reducido)
- Concatenar el contenido de 20261110, 20261111 y 20261112 sin sus `BEGIN;`/`COMMIT;` y ejecutarlo dentro de
  `BEGIN; … ROLLBACK;` con `execute_sql`. Dentro del ensayo, antes del ROLLBACK: contar objetos creados, verificar que
  `cron.job` tendría 2 jobs (reservas + mantenimiento) y que las funciones de refacciones no cambiaron.
- Después del ROLLBACK: confirmar que no existe ninguna tabla SRV, que `cron.job` sigue con 1 job y que las claves de
  configuración no cambiaron. Si el tamaño impide enviarlo completo, ensayar por migración (cada una en su propio
  BEGIN…ROLLBACK acumulando las anteriores) y declararlo en el informe.

## 4. Aplicación (en orden, verificando cada una)
1. `apply_migration` `proveedores_auxilio_20261110` (contenido de `20261110_proveedores_auxilio.sql`).
2. `apply_migration` `solicitudes_servicio_20261111`.
3. Verificación intermedia: tablas con RLS activado; políticas esperadas; ninguna tabla SRV con GRANT de escritura a anon /
   authenticated; funciones `SECURITY DEFINER` con `search_path = ''`; md5 de cuerpos igual al repositorio (como en la
   Fase B); índices únicos `ofertas_servicio_enviada_unica_idx`, `ofertas_servicio_aceptada_unica_idx`, ledger
   `solicitud_servicio_id` UNIQUE; funciones de refacciones idénticas a las del paso 2.2.
4. `apply_migration` `srv_mantenimiento_cron_20261112`. Verificar: `cron.job` = 2 filas (`autotech_liberar_reservas` sin
   cambios + `autotech_mantenimiento_servicios`), sin duplicados; esperar una corrida y revisar `cron.job_run_details`
   (succeeded) para ambos jobs.
5. Security Advisors (seguridad y rendimiento): solo se aceptan los WARN intencionales ya conocidos (RPC SECURITY DEFINER con
   verificación interna, tablas con RLS sin políticas por diseño como `codigos_cierre_servicio`, leaked password = plan Pro).

## 5. Prueba funcional DEMO en producción (cuentas separadas y autorizadas)
Requisito del usuario: crear TRES cuentas de prueba propias desde la app (correos que controle; Claude no crea cuentas ni
escribe contraseñas): `cliente de prueba`, `proveedor DEMO A`, `proveedor DEMO B`. Cada sesión se inicia manualmente por el
usuario en un origen distinto del navegador para que no se mezclen: `http://127.0.0.1:5501`, `http://localhost:5501`,
`http://[::1]:5501` (servidor local ya configurado). El propietario (superadmin) solo hace tareas de plataforma.
1. Superadmin (propietario): `admin_asignar_personal_establecimiento(<proveedor A>, 3, 'admin')` (DEMO «Auto Eléctrico Móvil»)
   y `(<proveedor B>, 1, 'admin')` (DEMO taller). Auditoría generada.
2. Proveedor A (su sesión): declara capacidad `bateria`, cobertura (centro = ubicación DEMO del propio establecimiento, radio
   declarado en la prueba) y disponibilidad 1 h. Proveedor B: capacidad `bateria`, cobertura igual, disponibilidad 1 h.
   Todo queda en establecimientos DEMO (nunca verificados).
3. Cliente: solicitud «batería descargada» con consentimiento de ubicación (punto elegido en el mapa dentro de la cobertura
   DEMO; no su domicilio real). Esperado: `abierta`, `es_demo = true`, 2 disponibles.
4. Proveedor A ve la solicitud SIN coordenadas; envía oferta ficticia (total declarado, traslada IVA declarado, «PRUEBA DEMO»).
   Proveedor B también oferta.
5. Cliente ve ambas ofertas con «DEMO · ficticio», ninguna «Verificado»; acepta la de A (B queda descartada).
6. Proveedor B: no ve ubicación, no puede ofertar, avanzar ni completar (errores esperados). Doble aceptación: el cliente
   intenta aceptar la oferta de B → rechazada.
7. Proveedor A: en camino → en servicio; intenta completar con código erróneo (intentos restantes 4) y luego con el correcto
   que el cliente le dicta → completada. Reintentar completar → rechazado. Ledger: UNA fila `servicios`, sin_tarifa (o
   devengada con una regla DEMO temporal clara y desactivada al terminar, si el usuario lo autoriza), neto/IVA/total
   coherentes. `cobro_reportado` según lo que declare la prueba; no hay cargos.
8. Casos adicionales con las mismas cuentas: cancelación del cliente antes de aceptar; oferta rechazada; disponibilidad
   caducada (proveedor declara «no disponible» y se intenta ofertar/aceptar); expiración automática (una solicitud sin
   aceptar hasta que la venza el job — para no esperar 60 min, el usuario puede autorizar fijar
   `solicitud_servicio_minutos` temporalmente a un valor menor y restaurarlo; se documenta).
9. DEMO vs real: con `modo_demo = true` todas las solicitudes son DEMO; la regla «DEMO solo atiende DEMO» queda cubierta por las
   pruebas locales y, si el usuario lo autoriza, por una comprobación en transacción revertida con la sesión simulada de la
   cuenta de prueba del cliente (no de cuentas reales).
10. Restauración: retirar disponibilidad, revocar personal DEMO si el usuario lo decide; conservar solicitudes, historial y
    auditoría de prueba identificados como DEMO.

## 6. Verificación final
Pruebas locales completas; checksums de refacciones/pedidos/inventario iguales al respaldo; dos jobs de cron sanos; advisors;
navegador (cliente y prestador) sin errores; informe con lo observado (no solo SQL).

## 7. Reversión (solo con autorización)
1. Exportar tablas SRV a `respaldos/` (datos de prueba e historial).
2. `supabase/operaciones/reversion_srv_20261110.sql` (probada localmente): retira el job de mantenimiento (no el de reservas),
   la política del ledger para establecimientos, desvincula filas sin efecto contable del ledger, elimina funciones, triggers,
   tablas y claves SRV. Aborta si hay comisiones de servicios con efecto contable o solicitudes reales sin confirmación
   explícita. No toca refacciones, reservas, reglas de comisión, establecimientos ni registros de auditoría.

## 8. Objetivo posterior
Demostrar A) un pedido de refacción completo (ya probado en Fase B) y B) una solicitud de auxilio con oferta de prueba,
aceptación y cierre con código — ambos con cuentas de prueba separadas.

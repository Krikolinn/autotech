# Activación en producción de 20261120 (notificaciones, 2026-11-05)

Autorización: «Sí, autorizo aplicar la migración 20261120 en Supabase producción, únicamente para activar la
infraestructura de notificaciones y la bandeja dentro de AutoTech. Por ahora NO autorizo desplegar el despachador de
correo, el webhook, activar Resend ni crear un tercer cron.»

## Antes de aplicar
- Suite local 806/806 en 9cabc66 (27 pruebas PostgreSQL de notificaciones: aislamiento de triggers, antigüedad máxima,
  tope diario, supervisión agregada, reversión y reaplicación).
- 20261120 no reemplaza funciones existentes: solo crea 4 tablas, 22 funciones y 5 triggers. Columnas y funciones de
  las que depende (`proveedor_elegible_punto`, `distancia_km`, `es_superadmin`, personal, sub-órdenes, SRV,
  invitaciones, altas) presentes en producción; sin conflicto de nombres de trigger.
- Respaldo: `respaldos/produccion_pre_notificaciones_20261105.json` (600): conteos, triggers y cron previos.
- Método: igual que 16–19. Texto sin BEGIN/COMMIT cargado en `privado.migraciones_pendientes` (sin permisos),
  md5 `db446ceaf87d4bfcb869dccd314ffa25` (42321 bytes) idéntico al repositorio. Ensayo en bloque terminado en
  excepción (ENSAYO_OK: canal correo inactivo, 5 triggers, 0 privilegios de tabla para anon/authenticated/service_role,
  0 funciones ejecutables por anon, despacho no ejecutable por authenticated, pedidos 8, cron intacto) y comprobado que
  nada persistió. Aplicada con `apply_migration` (`notificaciones_20261120`); tabla de staging eliminada.

## Verificación
- Huella posterior: las 22 funciones idénticas a PostgreSQL local (md5 del cuerpo sin comentarios).
- RLS habilitada en las 4 tablas, sin políticas y sin privilegios directos: toda lectura pasa por RPC.
- EXECUTE: anon ninguna; authenticated solo `mis_notificaciones`, `marcar_notificaciones_leidas`,
  `negocio_resumen_pendientes`, `admin_resumen_notificaciones`, `admin_configurar_canal_notificacion`,
  `admin_configurar_limites_notificacion` (cada una valida `auth.uid()`, pertenencia activa o superadmin);
  service_role solo despacho (`notificaciones_reclamar`, `registrar_intento` ×2, `evento_proveedor`,
  `generar_recordatorios`); helpers de `privado` sin EXECUTE para nadie.
- Security Advisors: «RLS sin políticas» (INFO) en las 4 tablas nuevas, intencional; WARN de SECURITY DEFINER
  ejecutable por authenticated en las 6 RPC anteriores (control efectivo verificado arriba y en pruebas reales).
  Sin nuevas WARN para anon.
- Cron: solo los 2 trabajos existentes, con ejecuciones correctas antes y después. No se creó cron de despacho ni se
  desplegaron Edge Functions.

## Pruebas reales con sesiones DEMO (sin suplantación)
1. Cliente crea el pedido DEMO #14 (producto 3 de la refaccionaria DEMO #1, recoger en tienda, $522).
2. Solo el personal de la refaccionaria #1 recibe `pedido_nuevo` (datos: pedido, parte, total, plazo, modalidad).
   Proveedores A y B, superadmin y cliente: 0 avisos. `negocio_resumen_pendientes` del negocio ajeno → denegado.
3. La tienda confirma (RPC del ERP, 24 h) → el cliente recibe `pedido_confirmado`.
4. Campana: «1 sin leer», panel `role=dialog` con texto honesto sobre el correo.
5. Cliente marca [1,3]: solo la propia (#3) cambia; la #1 de la tienda sigue sin leer; la sub-orden sigue Confirmada.
6. Tienda y proveedor A intentan marcar avisos ajenos → 0 filas. Cliente: tabla directa, `notificaciones_reclamar`,
   `generar_recordatorios` y `admin_resumen_notificaciones` → denegados.
7. Superadmin: `admin_resumen_notificaciones` muestra solo conteos por canal/evento/estado; su bandeja personal vacía.
8. SRV: solicitud #6 sin cobertura (nadie disponible) sin avisos; tras declarar disponibilidad el establecimiento DEMO
   #1, la #7 avisa al personal de los establecimientos #1 y #3 (categoría, ~km, vencimiento; sin coordenadas ni
   descripción); la tienda no. Cancelación del cliente: sin aviso a prestadores sin oferta ni al propio cliente (por
   diseño). Pedido y SRV funcionan igual.
9. Sin correo: 3 filas de correo `descartada`/`canal_inactivo`, 0 intentos. 0 filas con datos sensibles.
10. Auditoría intacta (#48 = declaración de disponibilidad del proveedor). No se pudo consultar el log de Postgres
    desde la herramienta (tabla no disponible); la presencia de todos los avisos esperados descarta omisiones.

Datos de prueba que quedan: pedido DEMO #14 (Confirmado, reserva 1 unidad del producto 3, vence en 24 h), solicitudes
#6 (sin cobertura) y #7 (cancelada), 7 notificaciones, disponibilidad del establecimiento DEMO #1 por 1 h.

## Para activar el correo (no autorizado aún)
Dominio propio verificado (SPF/DKIM/DMARC) en Resend; secretos en Supabase (`RESEND_API_KEY`, `NOTIF_REMITENTE`,
`NOTIF_PROVEEDOR=resend`, `NOTIF_CRON_SECRET`, `RESEND_WEBHOOK_SECRET`, URL de la app); desplegar
`enviar-notificaciones` y `webhook-correo`; registrar el webhook en Resend; crear el tercer cron (cada 1–5 min) que
llame al despachador; por último `admin_configurar_canal_notificacion('correo', true, 'resend')`. Los avisos previos
no se envían: nacieron `descartada`; los posteriores caducan a los 360 min, con tope de 90/día (ajustable) y
revalidación de destinatario y entidad al reclamar. Detalle en `docs/NOTIFICACIONES.md`.

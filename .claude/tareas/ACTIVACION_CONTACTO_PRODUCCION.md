# Activación en producción de 20261121 (contacto seguro, 2026-11-05)

Autorización: «Sí, autorizo la activación controlada de la migración 20261121 en Supabase.» Condición: el teléfono
privado solo con cuentas y solicitudes DEMO hasta contar con aviso de privacidad adecuado.

## Control DEMO añadido antes de aplicar
`privado.contacto_privado_permitido(solicitud)` = solicitud `es_demo` (fijada por el servidor con el modo demo al
crearla; inmutable por trigger) **y** establecimiento asignado `es_demo` (una solicitud DEMO puede asignarse a un
negocio real verificado). Si no se cumple: `cliente_compartir_telefono` → `contacto_privado_no_disponible`,
`proveedor_contacto_servicio` nunca devuelve número y la UI no ofrece el formulario. Teléfono comercial y mensajes
rápidos sí funcionan en operación real. Habilitar el teléfono privado real exige una migración nueva tras la
revisión legal. Pruebas: PostgreSQL 13/13, UI 9/9, suite 828/828.

## Antes de aplicar
- Producción: sin conflictos de nombres; `notificaciones_evento_check` presente; `privado.notificar`,
  `notificacion_entidad_vigente` y `notificacion_personal` con la huella de 20261120; 8 establecimientos, todos DEMO;
  0 solicitudes no DEMO; 0 servicios activos; 2 cron correctos.
- Respaldo: `respaldos/produccion_pre_contacto_20261105.json` (600, fuera de Git): conteos, cron, triggers, CHECK y
  teléfono previo del establecimiento DEMO #1. Las definiciones reemplazadas son idénticas a 20261120 y la reversión
  `supabase/operaciones/reversion_contacto_servicio_20261121.sql` restaura ese texto (probada en la cadena local
  idéntica: reversión y reaplicación).
- Texto sin BEGIN/COMMIT en staging privado, md5 `c887bc529df5cc4f71fc84df239c07f0` (18131 bytes). Ensayo con
  excepción: RLS en 3 tablas, 0 privilegios directos, auxiliares sin EXECUTE, 5 RPC solo authenticated con
  `search_path=''`, trigger `contacto_cerrar`, CHECK con `servicio_mensaje`, notificaciones existentes válidas.
  Sin persistencia. Aplicada como `contacto_servicio_20261121`; staging eliminado.

## Verificación
- Huella: 11 funciones idénticas a PostgreSQL local.
- Security Advisors: «RLS sin políticas» (INFO) en las 3 tablas nuevas, intencional; WARN de SECURITY DEFINER para
  authenticated en las 5 RPC nuevas: todas pasan por `contacto_autorizar` (dueño o personal activo del asignado,
  estado activo, bloqueo FOR UPDATE). Sin nuevas WARN para anon.
- Cron: los 2 trabajos activos y con ejecuciones correctas. Checkout, inventario y comisiones sin cambios.

## Pruebas reales (sesiones DEMO propias, números ficticios no marcables)
Solicitud DEMO #8; ofertas de B (establecimiento DEMO #1) y A (#3); el cliente acepta la de B. Al #1 se le asignó
temporalmente el teléfono comercial ficticio `0000000001` y se restauró al terminar (antes vacío).
1. Antes de aceptar, contacto denegado con el mismo error que un id inexistente. Tras aceptar, el cliente ve
   el teléfono comercial con `tel:` y «Teléfono registrado por el negocio».
2. Compartir con consentimiento false o null → `consentimiento_requerido`; desde la UI sin casilla → mensaje en
   español. Con casilla (`0000000002`) el asignado lo ve; la respuesta al cliente solo trae «02».
3. Retiro: el asignado deja de verlo en la siguiente llamada.
4. Proveedor A (oferta no elegida), superadmin y consulta directa a la tabla → denegados.
5. En camino: el asignado sigue viéndolo; cancelación del cliente → cliente, prestador y mensajes denegados;
   número NULL con `servicio_cerrado`. Completar no se probó en producción para no devengar comisión DEMO
   (cubierto en PostgreSQL local junto con vencimiento y cancelación del prestador).
6. Mensajes: «Llego en ~15 min» con minutos declarados y «El cliente solicita que lo contacten»; cada aviso solo
   a la contraparte; A no recibe nada.
7. Límites: segundo mensaje en < 20 s → `limite_mensajes`; código del otro lado o ETA sin minutos → `mensaje_invalido`.
8. Tres envíos con la misma clave (dos simultáneos) → un mensaje y un aviso.
9. 0 apariciones del número en notificaciones, historial, auditoría ni consolas del navegador; 3 lecturas
   auditadas sin valor. Los 400/403 de consola son las denegaciones provocadas por las pruebas.
10. Móvil 360 px en la app real: sin desborde, 8 controles ≥ 44 px, borrador conservado durante el sondeo.
    Hallazgo: el botón flotante del asistente tapa el borde derecho del campo de teléfono (para correcciones móviles).

Datos de prueba: solicitud #8 (cancelada), ofertas #8 y #9, 2 mensajes, 2 avisos, 3 accesos auditados, constancia
de consentimiento sin número; disponibilidad 1 h de los establecimientos #1 y #3.

## Límites reales de eliminación
- El número se borra de `contacto_servicio` al retirar o cerrar; nunca se copió a otra tabla.
- Respaldos automáticos de Supabase (y PITR si se contrata) pueden conservar copias hasta su vencimiento; no se
  pueden editar. Documentarlo en el aviso de privacidad.
- AutoTech no escribe el número en logs. No se verificó si los registros internos del proveedor (API, Postgres)
  conservan parámetros de peticiones; tratarlo como posible y mencionarlo en la revisión legal.
- AutoTech no puede borrar lo que el prestador haya anotado o guardado en su dispositivo.

Pendiente: revisión legal de `docs/PRIVACIDAD_CONTACTO_SERVICIO.md`; `tel:` en teléfono físico; edición del teléfono
comercial por el propio negocio (hoy no existe RPC).

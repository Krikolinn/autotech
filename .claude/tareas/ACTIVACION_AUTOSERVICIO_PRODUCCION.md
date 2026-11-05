# Activación en producción de 20261116–20261119 (2026-11-05)

Autorización: «Sí, autorizo la activación controlada de las migraciones 20261116, 20261117, 20261118 y 20261119,
sujetas a las verificaciones de seguridad siguientes.»

## Antes de aplicar
- `node --test tests/*.test.mjs`: 755/755 (+1 con `tests/reversion-autoservicio.test.mjs`: revierte 19→16, estado
  idéntico al previo y reaplicación).
- Huella previa: políticas idénticas a la cadena local; `checkout_calcular` y `checkout_resolver_destino` difieren
  solo en comentarios (producción se aplicó sin ellos); 20261117 los reemplaza con el mismo código + filtro público.
  La vista del marketplace se reconstruye desde su definición vigente en la base.
- DEMO: «publicado» solo significa fuera de la preparación privada. Las 3 refaccionarias y 7 establecimientos siguen
  `es_demo = true` y los establecimientos `verificado = false`; visibles solo con modo demo, igual que antes.
  Ninguna solicitud pendiente (solo la #1, rechazada); autoaprobación creada apagada y prohibida por CHECK.
- Respaldo: `respaldos/produccion_pre_autoservicio_20261105T2214Z.json` y `respaldos/huella_pre_autoservicio_20261105.json` (600).
- Método: el texto exacto de cada migración (sin BEGIN/COMMIT) se cargó en `privado.migraciones_pendientes` (sin
  permisos para anon/authenticated) y se comprobó su md5 contra el repositorio (871ffc35…, da8df197…, bbe5d1f9…,
  4e68f8c5…). Ensayo: las cuatro dentro de un bloque terminado en excepción (ENSAYO_OK, sin persistencia). Aplicación:
  apply_migration por migración ejecutando ese texto verificado; la tabla de staging se eliminó. Probado localmente
  que aplicar vía EXECUTE produce el mismo esquema que la aplicación directa.

## Verificación
- Huella posterior: 54 funciones y 21 políticas idénticas a PostgreSQL local; reglas semilla idénticas.
- Security Advisors: solo «RLS sin políticas» (informativo) en las 7 tablas nuevas, intencional (acceso solo por RPC,
  sin privilegios directos), y las WARN ya conocidas.
- Cron: `autotech_liberar_reservas` y `autotech_mantenimiento_servicios` con ejecuciones correctas tras la activación.
- Excel (refaccionaria DEMO 1, sesión propia): validar sin escrituras; fila inválida, duplicado y reserva insuficiente
  → cero cambios; negocio ajeno denegado; aplicar 16→18 (lote 1) y revertir 18→16 (lote 2) con movimientos,
  auditoría y CSV.
- Autoservicio: solicitud #2 (proveedor A, refacciones) evaluada por el motor («revisar», riesgo normal), revisada por
  un operador con solo `revisar_negocios`, marcada DEMO y aprobada → refaccionaria DEMO #4 privada; preparada
  (horario 24 h, Excel), publicada por su admin, visible solo como DEMO y luego retirada. Escritura directa de
  `publicado_en` rechazada. Invitaciones: token entregado entre pestañas por cookie efímera, nunca impreso; correo
  distinto, reutilización, token falso y revocada rechazados; cambio de rol, revocación, último admin, negocio ajeno y
  superadmin protegidos. Solicitud #3 (proveedor B, grúa, regulada): riesgo alto, la misma persona no cuenta dos
  veces, segunda aprobación distinta crea establecimiento DEMO #8 no verificado y privado. Permisos internos del
  operador revocados al terminar. La invitación vencida se cubre solo en pruebas locales (vigencia mínima 1 día).

# SRV-1 — Solicitudes de auxilio vial y servicios mecánicos (diseño; implementación pendiente)

Arquitecto: Claude. Estado: SRV-1a y SRV-1b implementados y probados en LOCAL (2026-11-05). Nada aplicado en producción.

## Qué existe y se reutiliza (no se duplica)
- `establecimientos_servicio` = proveedor/negocio: `tipo` (taller_mecanico, electrico_automotriz, vulcanizadora, grua),
  `especialidades`, ubicación, `servicio_a_domicilio_auxilio` (móvil), `tarifa_base_servicio`, `costo_por_km`, horario,
  `verificado`, `es_demo`, `propietario_id`.
- Cotización de referencia: `cotizarServicio` + `calcularRutaRecta` (logistics-core.js) y su espejo en el servidor
  (`checkout_calcular`): grúa = vehículo→destino; móvil = base→vehículo. Se usa SOLO como «estimado de referencia», nunca como
  precio final ni como tiempo de llegada.
- Pantalla «Auxilio Vial» (index.html `#auxilio-vial`) y la herramienta del agente `cotizar_servicio_grua_o_mecanico`.
- Personal por negocio: hoy `personal_refaccionaria` es por refaccionaria. Para prestadores se añade el equivalente
  `personal_establecimiento` con los mismos helpers (`privado.gestiona_establecimiento`), sin tocar el de refaccionarias.
- Ledger de comisiones (COM-1): ya admite `linea = 'servicios'` y `establecimiento_id`; se añade `solicitud_servicio_id`.
- Hoy los servicios también se pueden añadir al carrito (sub-orden `servicio` del checkout). Se mantiene para 1.0; el flujo
  nuevo es el recomendado para auxilio. Unificarlos es una decisión posterior (📋), no un requisito.

## Modelo de datos nuevo
| Tabla | Propósito |
|---|---|
| `categorias_servicio` | cambio_llanta, bateria, mecanica_movil_menor, diagnostico_presencial, grua, traslado_taller, otro. Columnas: `apto_en_via` (se puede hacer junto al vehículo), `requiere_remolque`, `activa`, `orden`. Configurable por superadmin. |
| `capacidades_proveedor` | (establecimiento, categoría) + equipo declarado, notas; `verificada_por/en` (superadmin). |
| `cobertura_proveedor` | centro (lat/lng) + `radio_km` declarado; `zona_piloto` boolean. |
| `disponibilidad_proveedor` | estado `disponible`/`no_disponible` DECLARADO por el prestador, con `vigente_hasta` corto (p. ej. 2 h, 📋). Vencida = no disponible. |
| `solicitudes_servicio` | cliente, categoría, vehículo (`garage_vehiculos` opcional), ubicación (lat/lng + texto), descripción, banderas de seguridad (`en_via_rapida`, `hay_peligro`), estado, cancelaciones, `es_demo`. |
| `ofertas_servicio` | prestador → solicitud: precio neto, tiempo estimado DECLARADO por el prestador, condiciones, `expira_en`, estado (enviada, aceptada, rechazada, retirada, vencida). |
| `historial_solicitud` | transiciones con actor y motivo (como `historial_estados_suborden`). |
| `evidencias_servicio` | código de cierre de un solo uso (mismo mecanismo que RES-3), nota y foto opcional (Storage, fase 2). |

## Estados de una solicitud
abierta → con_ofertas → aceptada (el cliente elige UNA oferta) → en_camino → en_servicio → completada
y salidas: cancelada_cliente, cancelada_proveedor, sin_cobertura (nadie disponible en la zona), derivada_traslado
(la categoría no es apta en vía o el prestador lo decide → nueva solicitud de grúa/traslado a taller enlazada).
- «Disponible» solo si el prestador lo declaró y no venció; aun así la solicitud pasa por una OFERTA que el prestador envía:
  nunca se asigna a alguien que no aceptó.
- Sin ETA calculada: solo la que declara el prestador en su oferta, mostrada como «estimado del prestador».
- La comisión se devenga solo en `completada` (código de cierre) — misma regla que refacciones.

## Seguridad del cliente (reglas del producto y del agente)
- Antes de crear la solicitud: «¿Estás en un lugar seguro?». Si hay peligro inmediato (choque, humo, fuego, lesionados,
  vehículo en carril de circulación): mensaje fijo con el 911 y luces intermitentes/triángulos; la solicitud se puede crear
  después, nunca en lugar de pedir ayuda de emergencia.
- `en_via_rapida = true` o categoría con `apto_en_via = false` → solo se ofrecen grúa / traslado a taller.
- El agente IA: clasifica la solicitud en una categoría, hace las preguntas de seguridad, cita estimados de referencia como
  tales, NO diagnostica de forma definitiva ni sugiere reparaciones en zonas de tráfico. Cambio en las herramientas del agente
  limitado a crear/consultar solicitudes (sin optimizaciones nuevas).

## Piloto
- `configuracion_publica.piloto_servicios` (centro + radio, 📋 zona elegida por el usuario). Fuera de la zona: la solicitud
  se registra como `sin_cobertura` con aviso claro; no se muestran prestadores.
- Solo prestadores con `verificado = true` (CMP-1) participan fuera de modo demo; los DEMO nunca aparecen como verificados.

## Cumplimiento (⚖️ revisión profesional pendiente, no técnica)
Relación con prestadores (independientes, no empleados), responsabilidad por daños, seguros, facturación del servicio por el
prestador y de la comisión por AutoTech, información al consumidor (PROFECO), aviso de privacidad para ubicación en tiempo real.

## Tareas de implementación (para Codex, en orden)
1. SRV-1a SQL: catálogos, capacidades, cobertura, disponibilidad, `personal_establecimiento` + helpers, RLS. Pruebas locales.
2. SRV-1b SQL: solicitudes, ofertas, máquina de estados, historial, código de cierre, comisión `servicios`. Pruebas locales.
3. SRV-1c Frontend cliente: formulario de solicitud desde «Auxilio Vial» con preguntas de seguridad, lista de ofertas,
   aceptar, código de cierre. SRV-1d ERP del prestador: bandeja de solicitudes en su cobertura, enviar oferta, avanzar estados.
4. SRV-1e Agente: herramientas para crear/consultar solicitudes y reglas de seguridad.

## Decisiones del usuario necesarias (📋)
Zona del piloto; vigencia de la disponibilidad declarada; si la oferta del prestador puede diferir del estimado de referencia
(recomendado: sí, mostrando ambos); prestadores reales para el piloto y su verificación.

## Activación SRV en producción (requiere autorización explícita; no ejecutada)
1. Respaldo lógico + checksums (como Fase B). Ensayo con ROLLBACK.
2. `apply_migration`: 20261110_proveedores_auxilio → 20261111_solicitudes_servicio.
3. Programar `public.vencer_solicitudes_servicio()` en pg_cron (job aparte, */5, sin duplicados) — hoy el vencimiento es
   perezoso (al consultar), suficiente para el flujo pero no cierra solicitudes que nadie vuelve a consultar.
4. Datos que NO se inventan: prestadores reales verificados (CMP-1), sus capacidades, cobertura y personal asignado; zona del
   piloto (`piloto_servicios`); tasas de comisión de servicios (hoy `sin_tarifa`).
5. Decisiones pendientes 📋: vigencias provisionales (solicitud 60 min, oferta 30 min, 3 solicitudes/h); si el precio declarado
   incluye IVA (ledger guarda neto/IVA en NULL); revisión legal (prestadores independientes, PROFECO, aviso de privacidad de
   ubicación); el enlace de mapa del prestador asignado abre OpenStreetMap con las coordenadas del cliente.
6. Prueba real DEMO A–L equivalente a la Fase B con un prestador DEMO y la sesión del propietario.

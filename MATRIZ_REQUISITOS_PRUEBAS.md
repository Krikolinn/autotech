# Matriz de requisitos y pruebas

Estado: ✅ implementado y probado localmente · 🌐 verificado además en staging · 🔶 en curso · ⬜ pendiente.
«Probado» significa una prueba automatizada que falla si el requisito se rompe.

## Fase 1 — Delivery v2

| Req | Requisito | Implementación | Prueba | Estado |
|---|---|---|---|---|
| D-01 | Solo el negocio dueño solicita repartidor; cliente y otros negocios reciben 42501 | `privado.delivery_negocio` | `delivery-correcciones` «aislamiento…»; E2E paso 6 | ✅ |
| D-02 | Primera aceptación gana; una entrega por sub-orden | `repartidor_aceptar_oferta` (bloqueos) | `delivery-correcciones` «concurrencia…» (dos procesos) | ✅ |
| D-03 | Solicitud idempotente | `negocio_solicitar_repartidor` | `delivery-correcciones` «asignación…» | ✅ |
| D-04 | Pago según tarifa v2 y tarifa copiada a oferta y entrega | 20261124 | `delivery-comercial` «tarifas…»; `delivery-correcciones` «asignación…»; E2E paso 6 | ✅ 🌐 (entrega E2E: 30.00) |
| D-05 | Cuentas bloqueadas/eliminadas/desactivadas no reciben ofertas | 20261125 `delivery_apto` | `delivery-correcciones` «cuentas bloqueadas…» (falla sin la migración) | ✅ |
| D-06 | Matriz de privilegios de Delivery; service_role sin acceso directo | 20261125 validación posterior | `delivery-correcciones` «migración idempotente…» | ✅ 🌐 (simulada en lectura) |
| D-07 | Limpieza E2E idempotente, acotada y verificada | `supabase/staging/e2e_limpieza.sql` | `delivery-correcciones` 3 pruebas de limpieza | ✅ |
| D-08 | JWT vigente de cuenta suspendida rechazado en REST/RPC | `verificar_cuenta_activa` (pre-request) | `delivery-correcciones` «limpieza E2E…» | ✅ 🌐 (config verificada) |
| D-09 | Delivery apagado al terminar la E2E | trap de `e2e-delivery-staging.sh` | `e2e-delivery-staging.test` + ensayo local | ✅ |
| D-10 | E2E remota 10/10 | `scripts/e2e-delivery-staging.mjs` | ejecución en staging | ⬜ 🔐 |

## Fase 2 — Economía unitaria (invariantes)

| Req | Invariante | Implementación | Prueba | Estado |
|---|---|---|---|---|
| E-1 | Sin margen negativo involuntario al despachar | Trigger `economia_oferta` (20261126) | `economia-delivery` «pago 300 sin subsidio bloquea…», «distancia extrema…» | ✅ |
| E-2 | Remuneración aceptada nunca se reduce | Trigger `economia_entrega_antes` | `economia-delivery` «inmutabilidad incluso para UPDATE como superusuario» | ✅ |
| E-3 | Ofertas con versión, vigencia e idempotencia | `expira_en` + `version_calculo` en condiciones | `economia-delivery` (bloqueo de toda la solicitud); `delivery-correcciones` «asignación…» | ✅ |
| E-4 | Decimal exacto | `numeric` en `economia_envio` | `economia-delivery` «numeric exacto…» (23.00) | ✅ |
| E-5 | Parámetros configurables, auditados, con vigencia y solo inserción | `economia_parametros` | `economia-delivery` «versiones vigentes», «inmutabilidad…» | ✅ |
| E-6 | Subsidio solo con autorización y presupuesto; concurrencia | `delivery_subsidios` + consumos con bloqueo | `economia-delivery` «reserva exacta…», «dos aceptaciones concurrentes…», «autorización…» | ✅ |
| E-7 | Copia inmutable de condiciones económicas | `condiciones_economicas` en oferta y entrega | `economia-delivery` «reserva exacta…, copia…» | ✅ |
| E-8 | Costos no cuantificados impiden afirmar rentabilidad | `costos_no_cuantificados`, `rentabilidad_confirmada` | `economia-delivery` «positivo sin cuantificar…» | ✅ |
| E-9 | Simulación administrativa igual a la oferta real | `admin_simular_economia_envio` | `economia-delivery` «simulación coincide…» | ✅ (RPC; panel visual ⬜) |

## Fase 3 — Auth, Storage y sesiones

| Req | Requisito | Implementación | Prueba | Estado |
|---|---|---|---|---|
| S-01 | Bucket privado; el repartidor solo accede a su carpeta | 20261124 + 20261127 | `seguridad-documentos` «Storage: dueño sí…» | ✅ |
| S-02 | Sin URL firmadas reutilizables: el revisor no lee ni firma con su JWT; recibe el archivo por función con `no-store` | 20261127 + `documento-repartidor` + `repartidor.js` | `seguridad-documentos`; `documentos-core` (6); E2E paso 2 | ✅ local (función sin desplegar 🔐) |
| S-03 | JWT previo a una suspensión rechazado en REST, RPC y Storage | `sesion_vigente` en el pre-request y en la política `delivery_documentos_sesion` | `seguridad-documentos` «JWT previo…» (falla sin la política); E2E paso 10 | ✅ |
| S-04 | Revocación de sesión y refresh tokens; sesión vencida o baneo en Auth | `privado.bloquear_acceso` + `auth.sessions` | `seguridad-documentos` «sesiones…» | ✅ |
| S-05 | Acceso administrativo por solicitud, con motivo, tope de 60/h y bitácora inmutable sin contenido | `interno_autorizar_documento`, `delivery_documentos_accesos` | `seguridad-documentos` «acceso administrativo…» | ✅ |
| S-06 | Revisor suspendido o con sesión revocada no obtiene documentos | ídem | `seguridad-documentos` «revisor suspendido…» | ✅ |
| S-07 | Cargas: tipos, 5 MB, ruta propia, cupo de 20, sin reemplazo, `cacheControl` 0 | bucket + políticas + `repartidor.js` | `seguridad-documentos` «cupo…»; `delivery-comercial` «Storage…» | ✅ |
| S-08 | Suspensión y reactivación solo por superadmin, con motivo y auditadas; no revierte la desactivación del titular | `admin_suspender_cuenta`, `admin_reactivar_cuenta` | `seguridad-documentos` «reactivación…» | ✅ |
| S-09 | Realtime sin exposición de Delivery | Sin tablas en `supabase_realtime` (staging, solo lectura) | Consulta del 2026-11-13 | 🌐 |

## Fase 4 — Legal

| Req | Requisito | Implementación | Prueba | Estado |
|---|---|---|---|---|
| L-01 | Documentos de repartidores versionables y aceptables con trazabilidad | 20261128 (claves y contexto) sobre 20261122 | `legal-delivery` «documentos legales…» | ✅ (contenido en borrador ⚖️) |
| L-02 | El acceso ARCO incluye datos de Delivery sin rutas ni identidad de revisores | `privado.exportar_datos_delivery` | `legal-delivery` «ARCO acceso…» | ✅ |
| L-03 | Paquete documental 12–18 | `docs/legal/12…18` | Revisión profesional | ⚖️ |
| L-04 | Anonimización de datos de Delivery | — | — | ⬜ (requiere plazos) |
| L-05 | Exigir aceptación vigente antes de operar como repartidor | — | — | ⬜ (al publicar versiones vigentes) |

## Fase 5 — Operaciones comerciales

| Req | Requisito | Implementación | Prueba | Estado |
|---|---|---|---|---|
| O-01 | Eventos de actividad con hora del servidor e idempotencia; conectado ≠ disponible ≠ trabajado; desconexión inesperada, duplicados y medianoche | 20261129 | `operaciones-repartidores` (tiempos, actividad) | ✅ |
| O-02 | Ingresos brutos, ajustes con doble control, deducciones no cuantificadas explícitas; cierre mensual versionado, reproducible y exportable | 20261129 | `operaciones-repartidores` (ingresos, cierres) | ✅ |
| O-03 | Impugnaciones con revisor distinto del decisor; resolver no reactiva ni paga; canal externo para cuentas suspendidas | 20261129 | `operaciones-repartidores` (impugnación) | ✅ |
| O-04 | Incidentes con estados, plazos, escalamiento, apelación y evidencias privadas; accidente/emergencia con ruta humana | 20261130 | `incidentes-conducta` (1–6) | ✅ |
| O-05 | Bloqueo crítico impide reactivar la cuenta | 20261130 (`admin_reactivar_cuenta`) | `incidentes-conducta` (fraude) | ✅ |
| O-06 | Conducta: confidencialidad del denunciante, permiso explícito, lecturas auditadas, restricciones de asignación | 20261130 | `incidentes-conducta` (conducta, restricciones) | ✅ |
| O-07 | Reembolsos con doble aprobación, ledger balanceado e inmutable, confirmación solo externa, conciliación por otra persona | 20261201 + `pagos-core.js` | `reembolsos-privacidad`, `pagos-core` | ✅ (proveedor 🔌) |
| O-08 | Anonimización de Delivery que conserva importes; purga solo con plazo definido | 20261201 | `reembolsos-privacidad` (purga, anonimización) | ✅ (plazos ⚖️) |

## Fase 6 — Infraestructura

| Req | Requisito | Prueba | Estado |
|---|---|---|---|
| I-01 | La cadena 20261123–20261202 se revierte al esquema exacto previo y se reaplica | `cadena-reversion` | ✅ |
| I-02 | Restauración real en un clúster aislado (esquema, privilegios, conteos, RLS) | `restauracion` | ✅ local |
| I-03 | Compuerta de secretos y de service_role en el frontend; CI | `escanear-secretos`, `scripts/verificar.sh` | ✅ |
| I-04 | Salud operativa, incidentes técnicos y límites de abuso | `salud-operativa` | ✅ |

## Fase 7
Ver `READINESS_AUTOTECH.md`. Documentos legales existentes: `docs/legal/00–11` (borradores).

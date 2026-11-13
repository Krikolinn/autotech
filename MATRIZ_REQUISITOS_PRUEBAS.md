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
| E-1 | Sin margen negativo involuntario al despachar | Fase 2 | `economia.test` | 🔶 |
| E-2 | Remuneración aceptada nunca se reduce | Fase 2 | `economia.test` | 🔶 |
| E-3 | Ofertas con versión, vigencia e idempotencia | `ofertas_entrega.expira_en` + Fase 2 | `economia.test` | 🔶 |
| E-4 | Decimal exacto | `numeric`/centavos (ADR-T04) | `economia.test` | 🔶 |
| E-5 | Parámetros configurables, auditados y con vigencia | Fase 2 | `economia.test` | 🔶 |
| E-6 | Subsidio solo con autorización y presupuesto | Fase 2 | `economia.test` | 🔶 |
| E-7 | Copia inmutable de condiciones económicas | Fase 2 | `economia.test` | 🔶 |
| E-8 | Costos no cuantificados impiden afirmar rentabilidad | Fase 2 | `economia.test` | 🔶 |

## Fase 3 — Auth y Storage

| Req | Requisito | Estado |
|---|---|---|
| S-01 | Bucket de documentos privado con políticas por carpeta y revisor | ✅ (`delivery-comercial` «Storage…») |
| S-02 | URL firmadas de 60 s para revisores | ✅ (E2E paso 2) |
| S-03 | Storage condicionado al estado de cuenta | ⬜ |
| S-04 | Política de JWT y sesiones simultáneas documentada y configurada | ⬜ 🔐 |
| S-05 | Bitácora de accesos a documentos sensibles | ⬜ |

## Fases 4–7
Se agregan filas al iniciar cada fase. Documentos legales existentes: `docs/legal/00–11` (borradores).

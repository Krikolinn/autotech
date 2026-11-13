# Plan de cierre — AutoTech comercial

Complementa (no reemplaza) `PLAN_MAESTRO_AUTOTECH.md`, `CHECKLIST_LANZAMIENTO_AUTOTECH.md` y
`docs/PILOTO_PENDIENTES.md`. Riesgos en `RIESGOS_Y_BLOQUEOS_PRODUCCION.md`; decisiones en
`DECISIONES_ARQUITECTURA_Y_NEGOCIO.md`; trazabilidad en `MATRIZ_REQUISITOS_PRUEBAS.md`.

Regla: nada remoto (staging, producción, Cloudflare, pagos, despachos) sin autorización explícita del dueño.

## Estado por fase (2026-11-13)

| Fase | Estado | Siguiente paso | Depende de |
|---|---|---|---|
| 1. Cierre Delivery v2 | Código y pruebas listos (`ed16ff4`, `6a16753`) | 🔐 Runbook de staging + E2E 10/10 | Autorización |
| 2. Motor económico | En implementación local | Invariantes I1–I8 con pruebas | ADR-N01, N02 para valores |
| 3. Auth/Storage | Parcial (ADR-T03) | JWT/sesiones, Storage con estado de cuenta, bitácora de documentos | Fase 1 |
| 4. Legal MX | Borradores en `docs/legal/` | Investigación vigente + documentos faltantes (repartidores, gestión algorítmica, entregas, conservación, matriz fiscal-laboral) | Revisión profesional |
| 5. Operaciones | Estados de pedido y Delivery existen | Reclamos/incidentes, reembolsos, tickets | Fases 2 y 4 |
| 6. Infra/release | Sin CI; respaldos sin probar | CI con Postgres efímero; restauración medida | — |
| 7. Readiness | — | Documento con criterios verificables | Fases 1–6 |

## Prioridades

### P0 (bloquean cualquier operación real)
1. Fase 1: validación 10/10 en staging (🔐) e instalación en producción con Delivery apagado (🔐).
2. Fase 2: impedir margen negativo involuntario (B-01), no reducir remuneración aceptada, copia inmutable de
   condiciones, subsidios con autorización y presupuesto.
3. Fase 4: dictamen laboral de repartidores (B-03), identidad legal (B-04), documentos revisados (B-05).
4. Decisiones ADR-N01…N04.

### P1 (antes del piloto con negocios reales)
5. Fase 3: política de JWT y sesiones; Storage condicionado al estado de cuenta; bitácora de accesos a documentos.
6. Fase 6: CI con las 954 pruebas; restauración probada en staging; RPO/RTO medidos.
7. Fase 5: reclamos e incidentes de entrega; reembolsos con auditoría.
8. Fase 2: panel de simulación económica para el administrador.

### P2
9. Fase 3: corrección del trigger `zz_perfil_aceptacion_invitacion` (R-06).
10. Fase 6: rate limiting, alertas de costos, accesibilidad y rendimiento móvil (`docs/PILOTO_PENDIENTES.md` §3).
11. Asesor IA con precios por tienda (R-12).

## Autorizaciones pendientes, en orden
1. `bash scripts/staging-delivery-20261125.sh` (limpieza + migración en staging).
2. `bash scripts/e2e-delivery-staging.sh` (E2E 10/10).
3. Migraciones de Fase 2 en staging, cuando estén probadas localmente.
4. Instalación de Delivery (20261123–25 + Fase 2) en producción con Delivery apagado.

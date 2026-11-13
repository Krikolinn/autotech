# 17 — Matriz de obligaciones fiscales y laborales (para contador y abogado)

> Ninguna celda es una conclusión: cada fila marca qué está **confirmado** en fuentes oficiales, qué es una
> **decisión** y qué **falta**. Detalle fiscal previo: `.claude/tareas/FISCAL_REQUISITOS_PLATAFORMA.md`,
> `09_POLITICA_COMISIONES_FACTURACION.md`. Laboral: `12_REPARTIDORES_MARCO_LABORAL.md`.

| Obligación | Sujeto | Estado | Soporte en la plataforma |
|---|---|---|---|
| Capítulo de plataformas digitales de la LFT (en vigor desde el 22-06-2025) | AutoTech como plataforma [CONFIRMAR] | ✅ vigente; aplicación a AutoTech ⚖️ | Política algorítmica (14), suspensión humana auditada |
| Inscripción ante el IMSS de quien gane ≥ 1 salario mínimo mensual; retención y entero de cuotas | Plataforma [CONFIRMAR patrón] | ✅ Reglas del IMSS (DOF 24-06-2025) vigentes; reforma a la LSS ⚖️ [VERIFICAR DOF] | ⬜ reporte de ingreso neto mensual; parámetro `costo_laboral_repartidor_pct` |
| INFONAVIT | Ídem | ⚖️ | ⬜ |
| Retención de ISR e IVA de plataformas a personas físicas (LISR 113-A, LIVA 18-J [CONFIRMAR artículos vigentes]) | AutoTech si cobra o paga por cuenta de terceros | ⚖️ contador | Parámetros `retencion_isr_pct` y `retencion_iva_pct` (informativos) |
| CFDI por comisión y por servicio de entrega | AutoTech / negocio [DECISIÓN ID-2] | ⚖️ | ⬜ proveedor de facturación (PAC) |
| Constancias de retención e informes al SAT | AutoTech | ⚖️ | ⬜ |
| Acceso en línea del SAT (CFF 30-B) | Plataformas | [CONFIRMAR] (`FISCAL_REQUISITOS_PLATAFORMA.md`) | ⬜ |
| Reparto de utilidades | Patrón | ⚖️ | ⬜ |
| Seguridad y salud en el trabajo; protocolo contra acoso | Plataforma | ✅ exigido (STPS) | ⬜ protocolo |
| Registro de contratos | Plataforma | [CONFIRMAR autoridad y procedimiento] | ⬜ |
| Avisos y consentimiento de datos (LFPDPPP 2025) | AutoTech | ✅ vigente | `documentos_legales`, `aceptaciones_documentos` (20261122) |

Bloqueo derivado: **sin dictamen laboral y fiscal no se encienden despachos reales** (`RIESGOS_Y_BLOQUEOS_PRODUCCION.md`
B-03, B-08).

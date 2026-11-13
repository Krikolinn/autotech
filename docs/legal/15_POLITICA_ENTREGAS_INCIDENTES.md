# 15 — Política de entregas, incidentes y reclamaciones (BORRADOR)

> Para revisión jurídica y operativa. Complementa `08_POLITICA_CANCELACIONES_RECLAMACIONES.md`. Describe lo que el
> sistema hace hoy y marca lo que falta. **No promete tiempos de entrega**: el sistema no los puede verificar.

## 1. Estados de una entrega (implementados)
`asignada → recogida → entregada`, o `cancelada` desde `asignada` o `recogida`.

| Transición | Quién | Evidencia |
|---|---|---|
| asignada | Repartidor, al aceptar la oferta | `entregas.asignada_en`; condiciones económicas copiadas |
| recogida | Solo el repartidor asignado | `recogida_en`; la sub-orden pasa a «En ruta» |
| entregada | Solo el repartidor asignado, con el código de 6 dígitos del cliente (5 intentos) | `entregada_en`; ganancia registrada |
| cancelada | Negocio (con motivo), o automáticamente si la sub-orden vence o se cancela | `cancelada_motivo`; se libera cualquier subsidio |

## 2. Incidentes (pendientes de implementar)
| Incidente | Responsable de atender | Compensación | Estado |
|---|---|---|---|
| El repartidor no recoge | Negocio: cancela y vuelve a solicitar | [POLÍTICA DE PAGO PARCIAL] | Reasignación ✅; pago parcial ⬜ |
| Producto dañado o incorrecto | [NEGOCIO / AUTOTECH: según el papel de AutoTech, ID-2] | Garantía LFPC (cap. IX, art. 92) | ⬜ |
| Cliente ausente | [PROCEDIMIENTO DE REINTENTO O DEVOLUCIÓN] | [CARGO] | ⬜ |
| Accidente del repartidor | [ASEGURADORA / IMSS según dictamen] | [COBERTURA] | ⬜ |
| Pérdida o robo | [RESPONSABLE] | [SEGURO DE MERCANCÍA] | ⬜ |
| Fraude (código, identidad) | Plataforma: suspensión humana inmediata (L-6), auditada | — | ✅ suspensión; ⬜ expediente |

## 3. Reclamaciones del cliente
- Canal: [CORREO / FORMULARIO]. Plazo de respuesta: [PLAZO].
- El derecho de queja ante Profeco no se limita (LFPC art. 99).
- Evidencia disponible:
  - horarios de cada estado;
  - última posición durante la entrega (conservación según el documento 16);
  - uso del código de entrega.

## 4. Pendiente para operar
1. Tabla y flujo de incidentes con responsable, plazo y resolución auditada (Fase 5).
2. Reembolsos y contracargos dependientes del proveedor de pagos (ADR-002).
3. Seguros contratados y sus coberturas reales.

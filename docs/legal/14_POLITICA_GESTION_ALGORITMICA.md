# 14 — Política de gestión algorítmica de AutoTech Delivery (BORRADOR)

> **Borrador para revisión jurídica.** Describe el comportamiento **real** del código (migraciones 20261123–20261127). Si
> el código cambia, esta política debe actualizarse **y comunicarse antes** a las personas repartidoras (marco
> laboral, L-5). Marcadores: [RAZÓN SOCIAL], [CORREO DE SOPORTE], [PLAZO DE RESPUESTA].

## 1. Quién puede recibir ofertas
Una persona repartidora recibe ofertas de un negocio solo si se cumplen **todas** estas condiciones:
1. Está vinculada con ese negocio y el negocio aceptó el vínculo.
2. Fue aprobada por una persona revisora.
3. Se marcó como disponible.
4. Tiene un vehículo activo e identificación aprobada y vigente con archivo. Para vehículos distintos de bicicleta,
   también licencia aprobada y vigente.
5. No tiene otra entrega en curso.
6. Su cuenta está activa y no bloqueada.

## 2. Cómo se reparte una oferta
- Primero se ofrece a las personas **asociadas** al negocio; solo si no hay ninguna disponible, a las **independientes**.
- Dentro de ese grupo, la oferta llega **al mismo tiempo a todas**: no hay calificaciones, puntajes ni ranking.
- La oferta muestra el **pago antes de aceptar** y vence en [90] segundos (parámetro `oferta_segundos`).
- La primera persona que acepta obtiene la entrega. Rechazar o dejar vencer una oferta **no tiene penalización**.
- El pago se calcula con la tarifa vigente del negocio, la tarifa general o el porcentaje de ajuste
  (`docs/MODELO_ECONOMICO_DELIVERY.md`). **Una vez aceptado, el pago no se reduce.**

## 3. Ubicación
- Solo se registra durante una entrega asignada o en curso.
- Se rechazan las posiciones con precisión peor que 1 km.
- El cliente ve la última posición de su propia entrega, pero no el teléfono de la persona repartidora.

## 4. Decisiones que toma una persona, no el sistema
- Aprobar o rechazar documentos y personas repartidoras, siempre con motivo.
- Suspender a una persona repartidora o su cuenta. Requiere motivo, queda auditado y se notifica.
- No existe desactivación automática por métricas.
- La suspensión inmediata se reserva para fraude o seguridad (L-6).
- Ver documentos de identidad: cada acceso queda registrado con persona, motivo y hora.

## 5. Revisión e inconformidades
**[PENDIENTE: canal y plazo]**
- La persona repartidora podrá pedir la revisión de una suspensión o un rechazo.
- La atenderá una persona distinta de quien tomó la decisión.
- Plazo de respuesta: [PLAZO DE RESPUESTA].
- Canal: [CORREO DE SOPORTE].

## 6. Cambios a esta política
**[PENDIENTE]** Cada cambio se publica como nueva versión en `documentos_legales` y se avisa con [ANTICIPACIÓN]
antes de aplicarse.

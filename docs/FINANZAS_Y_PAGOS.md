# Finanzas y pagos: análisis para decidir (sin integración)

> Análisis técnico y comercial del 2026-11-05. **No se integró ninguna pasarela.** Las tarifas citadas provienen de las
> páginas oficiales consultadas ese día y deben revisarse al decidir; lo demás se marca [CONFIRMAR]. No sustituye la
> revisión del contador ni del abogado.

## 1. Situación actual de AutoTech
- El cliente paga directamente al negocio; AutoTech no toca el dinero.
- El sistema **devenga** la comisión al cerrar una entrega (código de 6 dígitos) o un servicio (código de cierre).
  Hay tabla de pagos reportados y conciliación manual. No hay tasas cargadas.
- **Problema:** para cobrar, AutoTech tendría que facturar y perseguir a cada negocio. No escala y tiene riesgo de
  impago.

## 2. Dos modelos posibles
| | A. Pago directo al negocio (hoy) | B. Pago procesado por la plataforma |
|---|---|---|
| Cómo cobra AutoTech | Factura periódica al negocio por comisiones devengadas | La comisión se retiene automáticamente en cada pago |
| Riesgo de impago | Alto | Bajo |
| Reembolsos y contracargos | Del negocio | Según el modelo de cargo, pueden afectar el saldo de AutoTech (ver §3) |
| Complejidad | Baja | Media/alta (webhooks, conciliación, KYC de negocios) |
| Fiscal | CFDI de comisión | Además, posibles retenciones de plataforma [CONFIRMAR CON CONTADOR] |
| Regulatorio | Bajo | Que el dinero pase por la plataforma puede tener implicaciones (p. ej. Ley Fintech) [CONFIRMAR CON ABOGADO] |

Recomendación técnica: **piloto con el modelo A** (facturación mensual de comisiones con conciliación ya
existente). Diseñar el modelo B para cuando haya volumen, con un procesador regulado que sea quien custodia los
fondos.

## 3. Stripe Connect (México)
- **Separate charges and transfers:**
  - un cargo al cliente y transferencias a varias cuentas conectadas, lo que encaja con un carrito de varias
    refaccionarias, una transferencia por sub-orden;
  - las comisiones de Stripe, reembolsos y contracargos se cargan al **saldo de la plataforma**.
- **Destination charges:** un cargo por negocio, con la comisión de la plataforma como `application_fee`.
- **Payouts a cuentas conectadas:** la página de precios de Connect México indica **0.25 % + MXN $12 por payout**.
- [CONFIRMAR] disponibilidad de Connect para una plataforma mexicana con cuentas conectadas mexicanas, tarifa de
  procesamiento de tarjetas vigente en https://stripe.com/mx/pricing y requisitos de verificación de negocios.
- Fuentes: https://docs.stripe.com/connect/marketplace/tasks/accept-payment/separate-charges-and-transfers ·
  https://stripe.com/en-mx/connect/pricing

## 4. Mercado Pago (Split de pagos / marketplace, México)
- Cada negocio vincula su cuenta por **OAuth**; la plataforma cobra con el token del vendedor.
  - Comisión de la plataforma: `marketplace_fee` en Checkout Pro y `application_fee` en Checkout API.
  - Mercado Pago descuenta primero su comisión y después la de la plataforma.
- Modelo 1:1: **un vendedor por pago**. Un carrito con varias refaccionarias requiere **varios pagos**, uno por
  negocio. El modelo 1:N está limitado a vendedores con cartera administrada y requiere al equipo comercial.
- Requisitos: los vendedores necesitan cuenta con nivel de verificación (KYC) requerido; los tokens se renuevan
  periódicamente.
- Ventaja local: muchos negocios ya tienen Mercado Pago y retiran a su cuenta bancaria.
- [CONFIRMAR] tarifas vigentes por método de pago y plazos de liberación de fondos.
- Fuente: https://www.mercadopago.com.mx/developers/en/docs/split-payments/split-1-1/integration-configuration/integrate-marketplace

## 5. Comparación para AutoTech
| Criterio | Stripe Connect | Mercado Pago Split |
|---|---|---|
| Carrito con varias refaccionarias | Un cargo, varias transferencias | Varios pagos, uno por negocio (1:1) |
| Alta de negocios | Onboarding de Stripe (KYC) | OAuth con su cuenta de Mercado Pago |
| Reembolsos y contracargos | Con cargos separados, recaen en la plataforma | En el pago del vendedor [CONFIRMAR] |
| Adopción en negocios pequeños de México | Menor | Mayor (probable) |
| Retiro a banco | Payouts a cuenta bancaria | Retiro desde la cuenta de Mercado Pago |

Propuesta: evaluar **Mercado Pago para auxilio vial** (un prestador por servicio, encaja con 1:1) y decidir el
carrito de refacciones según el volumen de pedidos de varios negocios. Hoy el checkout ya divide el pedido en
sub-órdenes por negocio.

## 6. Recibir comisiones en BBVA
- La cuenta BBVA debe estar a nombre del **mismo titular legal** que la cuenta del procesador y que emite los CFDI
  (persona física con actividad empresarial o persona moral) [CONFIRMAR con BBVA y el procesador].
- La CLABE se captura **solo en el panel del procesador** (o del banco). Nunca en el código, el repositorio ni la base
  de datos de AutoTech. La columna `clabe` de `datos_fiscales_participante` es de los negocios, no de AutoTech.
- Con el modelo A, los negocios transfieren a esa CLABE; la referencia de pago se concilia en
  `comisiones_pagos_reportados`.

## 7. Arquitectura futura para no cobrar a mano (modelo B)
1. **Checkout:** crea el pago en el procesador por sub-orden (Mercado Pago) o un cargo con transferencias (Stripe),
   con la comisión calculada por el servidor a partir de `comisiones_reglas`.
2. **Webhook firmado** (Edge Function, mismo patrón que `webhook-correo`): registra pago aprobado, reembolso y
   contracargo con su id del procesador, de forma idempotente.
3. **Libro:** `devengada` (entrega con código) → `cobrada` (fee retenido por el procesador) → `depositada` (payout a
   BBVA, conciliado con el reporte del procesador) → `ajustada` (reembolso o contracargo).
4. **Reembolsos:** se inician desde la plataforma con motivo y auditoría; el ajuste de comisión se registra
   automáticamente.
5. **Facturación:** CFDI de comisión generado por un PAC desde el libro [PENDIENTE: proveedor de facturación].
6. Pruebas solo en modo de prueba del procesador antes de cualquier cobro real.

## 8. Suscripciones para negocios (etapa posterior)
LFPC art. 76 Bis fr. VIII y IX (reforma DOF 12-12-2025): informar el cobro recurrente, obtener consentimiento
expreso, avisar 5 días naturales antes de una renovación automática y permitir la cancelación inmediata. Ambos
procesadores ofrecen suscripciones [CONFIRMAR].

## 9. Preguntas para el contador
- Régimen del titular que recibirá comisiones en BBVA.
- ¿Las retenciones del régimen de plataformas aplican en el modelo A, en el B o en ambos?
- IVA y CFDI de la comisión; complemento de pago.
- Tratamiento de reembolsos y contracargos en comisiones ya facturadas.
- Obligaciones si la plataforma recibe el pago completo y luego transfiere al negocio.

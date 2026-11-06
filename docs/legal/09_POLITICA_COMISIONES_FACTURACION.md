# 09 — Política de comisiones, liquidaciones y facturación (PROPUESTA pendiente de aprobación)

> Propuesta comercial para revisión del dueño, el contador y el abogado. **No hay tasas aprobadas ni cobros
> activos.** Los porcentajes y montos aparecen como [PENDIENTE DE DEFINIR].

## 1. Qué existe hoy en el sistema
- **Reglas de comisión** por tipo de operación (venta de refacciones, servicio de auxilio). La estructura existe;
  no hay tasas cargadas.
- **Libro de devengo**: al cerrar una venta o un servicio, el sistema calcula y **registra** la comisión según la
  regla vigente en ese momento. Es un registro contable, **no un cobro**.
- **Pagos reportados y conciliación**: el negocio reporta un pago (por ejemplo, una transferencia) y un operador lo
  aplica contra las comisiones devengadas. No hay conexión bancaria ni pasarela.
- **Datos fiscales del negocio** para facturar: RFC, régimen, domicilio fiscal, CLABE y correo de facturación.

## 2. Comisión devengada frente a comisión cobrada
| Concepto | Significado | Cuándo ocurre |
|---|---|---|
| Devengada | AutoTech tiene derecho a cobrarla porque la operación se concretó | Al registrar la entrega con código, o el cierre del servicio con código |
| Facturada | AutoTech emitió el CFDI por la comisión | [PENDIENTE DE DEFINIR] periodo |
| Cobrada | El negocio pagó y AutoTech lo concilió | Al aplicar el pago reportado |
| Ajustada | Corrección por cancelación, devolución o error, con registro | Por un operador, con motivo y auditoría |

Una operación cancelada, rechazada o vencida **no devenga** comisión. [CONFIRMAR] tratamiento de devoluciones
posteriores a la entrega.

## 3. Propuesta de esquema (a definir)
- **Base:**
  - Refacciones: [PENDIENTE DE DEFINIR] subtotal de productos sin IVA, o con envío.
  - Auxilio: [PENDIENTE DE DEFINIR] precio ofertado sin IVA.
- **Tasa:**
  - Refacciones: [PENDIENTE DE DEFINIR] %.
  - Auxilio: [PENDIENTE DE DEFINIR] %.
  - Grúas: [PENDIENTE DE DEFINIR], si las tarifas máximas reguladas lo permiten [CONFIRMAR CON ABOGADO].
- **Mínimos o máximos por operación:** [PENDIENTE DE DEFINIR].
- **Periodo de liquidación:** [PENDIENTE DE DEFINIR] (propuesta: mensual, con estado de cuenta descargable).
- **Forma de pago del negocio a AutoTech:** transferencia a [PENDIENTE DE DEFINIR: cuenta bancaria comercial].
- **Piloto:** [PENDIENTE DE DEFINIR] periodo sin comisión para los primeros negocios. Debe constar por escrito.

## 4. Facturación
- AutoTech emite el CFDI por su comisión al negocio. [CONFIRMAR CON CONTADOR] régimen, uso de CFDI y si el
  complemento de pago aplica.
- El negocio emite al cliente el CFDI de su venta o servicio. AutoTech no factura en nombre del negocio.
- [CONFIRMAR CON CONTADOR] si AutoTech, como plataforma tecnológica, debe retener ISR e IVA a negocios personas
  físicas, o emitir CFDI de retenciones e informes, **aunque no cobre el precio al cliente**. Esto cambia la
  operación: si AutoTech no recibe el pago, no puede retener sobre él.

## 5. Transparencia hacia el negocio
- Antes de activar cobros, el negocio debe aceptar el anexo de comisiones con la versión y fecha registradas.
- El negocio podrá consultar cada comisión devengada con su operación, base, tasa y estado.
  [PENDIENTE técnico: vista de estado de cuenta para el negocio]
- Cambios de tasa: aviso previo de [PENDIENTE DE DEFINIR] días. Aplican solo a operaciones posteriores; el sistema
  ya guarda la regla vigente en cada devengo.

## 6. Hacia el cliente
- El cliente paga el precio publicado por el negocio. Si la comisión se repercute en el precio, el total que ve el
  cliente debe seguir siendo el precio final (art. 7 Bis LFPC).
- [PENDIENTE DE DEFINIR] si se cobrará alguna tarifa de servicio al cliente. Hoy no existe.

## 7. Antes de activar cobros
1. Aprobar tasas y anexo (dueño y abogado).
2. Definir obligaciones fiscales (contador).
3. Cuenta bancaria comercial y facturación electrónica (PAC).
4. Vista de estado de cuenta para negocios.
5. Prueba con negocios DEMO.
6. Autorización expresa para activarlo en producción.

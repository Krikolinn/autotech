# Modelo económico de Delivery (20261126)

No es asesoría fiscal ni financiera. No contiene tasas: todas las cifras las define el dueño con su contador desde
`admin_guardar_parametro_economico`. Mientras falte un parámetro, la rentabilidad **no se afirma**.

## Por envío
```
contribución_envío = costo_envío_cobrado − pago_repartidor − procesamiento − seguro − reserva_incidentes − costo_laboral
```
| Término | Fuente | Parámetro |
|---|---|---|
| costo_envío_cobrado | `sub_ordenes_envio.costo_envio` (checkout del servidor) | — |
| pago_repartidor | tarifa vigente: negocio > general > `ajustes_delivery.porcentaje_repartidor` | `delivery_tarifas` |
| procesamiento | % del envío cobrado | `procesamiento_pct` |
| seguro | importe fijo por entrega | `seguro_entrega` |
| reserva_incidentes | % del envío cobrado | `reserva_incidentes_pct` |
| costo_laboral | % del pago al repartidor (cargas laborales o de seguridad social, si aplican) | `costo_laboral_repartidor_pct` |
| retenciones ISR/IVA | % del pago; **informativas**, no restan contribución (se enteran por cuenta del repartidor) | `retencion_isr_pct`, `retencion_iva_pct` |

- Parámetro sin vigencia o con valor NULL = **no cuantificado**: no se suma y aparece en `costos_no_cuantificados`.
- `rentabilidad_confirmada` solo es verdadera si no falta ningún parámetro y la contribución es ≥ 0 (invariante E-8).
- La comisión de AutoTech sobre productos (`comisiones_reglas`) se calcula aparte y no compensa un envío negativo.

## Margen negativo
Si la contribución del envío es negativa, la oferta solo se crea con un **subsidio autorizado y con presupuesto**:
primero el del negocio y después el de la plataforma (ADR-N01). Sin él, `negocio_solicitar_repartidor` falla con
`margen_negativo` y no se crea ninguna oferta. El subsidio se consume al aceptar (bloqueo de fila; nunca supera el
presupuesto) y se libera si la entrega se cancela.

Ejemplo verificado en pruebas: envío cobrado $100 y tarifa del negocio base $300 al 100 %. El déficit es de $200: sin
subsidio la solicitud se rechaza, y con subsidio se consumen exactamente $200.

## Copia inmutable
Cada oferta y entrega guarda `condiciones_economicas`:
- versión del cálculo;
- ids de los parámetros usados;
- tarifa;
- desglose;
- subsidio.

Ni siquiera el superusuario puede reducir el pago aceptado, cambiar la tarifa ni alterar esa copia. Los parámetros
solo admiten inserción: un cambio es una nueva vigencia.

## Lo que este modelo todavía no cubre
- Quién financia el envío entre cliente, negocio y AutoTech (ADR-N03): el flujo de dinero no está definido.
- Costos fijos (infraestructura, soporte) y costo de procesamiento del pedido completo.
- Descuentos: el checkout no los tiene.
- Panel visual de simulación: hoy existe la RPC `admin_simular_economia_envio`; la interfaz del ERP es P1.

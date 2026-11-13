# Decisiones de arquitectura y negocio (ADR)

Formato: contexto · decisión · consecuencias. «Tomada» = decisión técnica ya aplicada en el código. «Requiere al dueño» =
no se implementa hasta su autorización; incluye opciones, costos/riesgos, recomendación y consecuencias.

## Tomadas

### ADR-T01 · Toda escritura sensible pasa por RPC `SECURITY DEFINER` con `search_path=''`
RLS de solo lectura propia en tablas; escrituras exclusivas de RPC con autorización explícita y auditoría. Aplica a
checkout, comisiones, Delivery y personal. Consecuencia: los privilegios de tabla se validan en cada migración nueva
(20261125 lo hace para Delivery y revierte la transacción si no se cumple).

### ADR-T02 · Interruptor operativo de Delivery apagado por defecto
`privado.ajustes_delivery.habilitado=false`. Ninguna migración lo enciende; la E2E de staging lo enciende solo durante
la prueba y lo apaga al salir (trap + limpieza verificada).

### ADR-T03 · Suspensión efectiva en el servidor, no solo en Auth
Bloquear en Auth no invalida un access token emitido. La suspensión se materializa en `cuentas_estado` y la aplica
`public.verificar_cuenta_activa` como `pgrst.db_pre_request` (cada petición REST/RPC) y dentro de las RPC de Delivery.
Superficies sin cubrir (Storage, Realtime, `/auth/v1/user`) se tratan en la Fase 3 (R-01).

### ADR-T04 · Importes en decimal exacto en el servidor
El servidor calcula en centavos enteros (`bigint`) o `numeric`; el cliente muestra, nunca decide. El JavaScript del
navegador redondea solo para presentación.

### ADR-T05 · Remuneración del repartidor según tarifa vigente (negocio > general > ajuste)
Fórmula: `max(mínimo, base + por_km × km) × porcentaje`; sin tarifa, `costo_envio × porcentaje_ajuste`. La E2E valida
esta regla (`ed16ff4`). La remuneración aceptada se copia a la entrega y no depende de cambios posteriores de tarifa.

### ADR-T06 · Repartidor no apto si su cuenta está bloqueada, eliminada, desactivada o bloqueada temporalmente
`privado.delivery_apto` (20261125) evita ofertas a cuentas inhabilitadas.

### ADR-T07 · Motor económico como capa de cálculo sobre las tablas existentes (Fase 2)
Se reutilizan `comisiones_reglas`, `delivery_tarifas`, `privado.tarifa_envio_centavos` y `delivery_liquidaciones`; se
agregan parámetros de costos versionados, subsidios con presupuesto y una copia inmutable de condiciones económicas
por oferta/entrega. Costos sin cuantificar se representan como «no cuantificado» (NULL), nunca como 0, y bloquean
afirmar rentabilidad. No se reescribe el checkout.

## Requieren al dueño

### ADR-N01 · Quién absorbe una diferencia negativa de envío
| Opción | Costo/riesgo | Consecuencia |
|---|---|---|
| A. Prohibir: no se despacha si el pago al repartidor excede lo cobrado de envío | Algunos pedidos lejanos no se despachan | Margen nunca negativo; simple |
| B. Subsidio del negocio con presupuesto propio y autorización | El negocio debe gestionar presupuesto | Trazable; el negocio decide |
| C. Subsidio de plataforma con presupuesto | Gasto de AutoTech | Requiere tope mensual |
**Recomendación:** A por defecto + B opcional; C desactivado hasta tener financiamiento. **Implementación:** Fase 2
(bloqueo en `negocio_solicitar_repartidor`, tabla de subsidios con presupuesto, consumo auditado).

### ADR-N02 · Tasas de comisión y tarifas de envío definitivas
Hoy: `comisiones_reglas` sin tasas; tarifas de envío fijas en SQL. **Recomendación:** cargarlas como parámetros
versionados desde el panel de administración; nada se cobra hasta tener contrato con el negocio (B-05).

### ADR-N03 · Flujo del dinero de Delivery
| Opción | Riesgo | Consecuencia |
|---|---|---|
| A. El negocio paga al repartidor directamente | Fuera de control de AutoTech; disputas | AutoTech solo registra |
| B. El negocio entrega el envío cobrado a AutoTech (factura mensual) y AutoTech liquida | Riesgo de impago (como comisiones, modelo A) | Reutiliza conciliación existente |
| C. Pago procesado por la plataforma (modelo B de `FINANZAS_Y_PAGOS.md`) | Regulatorio/KYC, retenciones | Escala; requiere procesador |
**Recomendación:** B para el piloto, C al escalar. Consecuencia legal: B y C implican que AutoTech paga a personas
físicas → obligaciones de plataforma (B-03, B-08). **Implementación:** libro de envío devengado por negocio, igual que
comisiones.

### ADR-N04 · Procesador de pagos
Análisis existente en `docs/FINANZAS_Y_PAGOS.md` (Stripe Connect vs Mercado Pago). **Recomendación:** decidir tras
ADR-N03; pruebas solo en modo de prueba del procesador.

### ADR-N05 · Clasificación laboral de repartidores
Decisión jurídica (B-03). La implementación técnica mantiene ambas modalidades (`independiente`, `asociado`) y la
asignación con criterios documentados (política de gestión algorítmica, Fase 4).

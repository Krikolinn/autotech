# Readiness de AutoTech — estado verificable (2026-11-13)

**Veredicto: NO está listo para producción comercial.** Hay bloqueos críticos externos (jurídicos, fiscales, de
proveedor) y validaciones remotas pendientes. Nada se activa automáticamente: Delivery permanece apagado, no hay pagos
reales ni despachos.

Leyenda:
- ✅ implementado y probado (local);
- 🟡 implementado, pendiente de staging;
- 🔌 pendiente de proveedor externo;
- ⚖️ pendiente de revisión jurídica o fiscal;
- 🔴 bloqueante para producción.

## 1. Funcionalidad comercial
| Área | Estado | Evidencia |
|---|---|---|
| Catálogo, carrito, checkout del servidor, reservas | ✅ 🌐 (staging en uso) | Suite; E2E general 5/5 en staging |
| Delivery: registro, documentos, vínculos, despacho, entrega con código | ✅ 🟡 | `delivery*`, `e2e-delivery-staging` (offline 15/15); E2E remota 10/10 ⬜ |
| Motor económico, sin margen negativo involuntario y con subsidios auditados | ✅ 🟡 | `economia-delivery` 14/14 |
| Actividad, tiempo efectivo, ingresos y cierres mensuales | ✅ 🟡 | `operaciones-repartidores` 8/8 |
| Incidentes, apelaciones y protocolo de conducta | ✅ 🟡 | `incidentes-conducta` 9/9 |
| Reembolsos, ledger y conciliación | ✅ 🟡 🔌 | `reembolsos-privacidad` 8/8; sin proveedor, nada se confirma |
| Paneles de UI para Fase 5 (incidentes, impugnaciones, cierres, reembolsos) | ⬜ | Solo RPC; interfaz pendiente |

## 2. Seguridad por actor
| Control | Estado | Evidencia |
|---|---|---|
| RLS y escrituras solo por RPC en todo Delivery y la Fase 5 | ✅ | Matriz validada por 20261125; pruebas de acceso cruzado en cada suite |
| Token previo a una suspensión rechazado en REST, RPC y Storage | ✅ 🟡 | `seguridad-documentos` (prueba de mutación) |
| Documentos sin URL reutilizables y acceso auditado | ✅ 🟡 | Edge Function `documento-repartidor` sin desplegar |
| Secretos fuera del repositorio; frontend sin `service_role` | ✅ | `scripts/verificar.sh` |
| Límites de abuso | ✅ 🟡 | `salud-operativa` |

## 3. Economía, liquidaciones y pagos
| Tema | Estado |
|---|---|
| Fórmula y barrera de margen | ✅ |
| Tasas de comisión, tarifas de envío y parámetros de costo | ⚖️ 🔴 (dueño y contador; hoy «no cuantificados») |
| Flujo de dinero de Delivery (ADR-002: adaptador, sin transferencia manual definitiva) | 🔌 🔴 |
| Proveedor de pagos y conciliación externa | 🔌 🔴 |
| Doble aprobación y ledger inmutable | ✅ |

## 4. Legal, laboral y datos
| Tema | Estado |
|---|---|
| Versionado y aceptación de documentos legales | ✅ (20261122 + 20261128) |
| Contenido de términos, avisos y acuerdos | ⚖️ 🔴 (`docs/legal/03–18` en borrador) |
| Clasificación laboral de repartidores e inscripción ante el IMSS | ⚖️ 🔴 (`docs/legal/12`, `17`) |
| Tiempo efectivo e ingreso neto para el umbral | ✅ (indicador, no clasificación); valor del salario mínimo ⚖️ |
| ARCO con datos de Delivery; anonimización; purga con plazos | ✅; plazos ⚖️ (sin plazo no se purga) |
| Identidad legal, RFC y domicilio | 📋 🔴 |

## 5. Operación e infraestructura
| Tema | Estado |
|---|---|
| Reversión de toda la cadena (esquema exacto) | ✅ `cadena-reversion` |
| Restauración real en un clúster aislado | ✅ local · ⬜ con copia de staging (autorización) · RTO de producción [MEDIR] |
| Salud operativa y registro de incidentes técnicos | ✅ 🟡 |
| CI | ✅ definido (`.github/workflows/verificar.yml`); sin remoto Git configurado |
| Alertas automáticas y monitoreo externo de disponibilidad | ⬜ |
| Experiencia móvil en dispositivos reales y accesibilidad | ⬜ (`docs/PILOTO_PENDIENTES.md` §3) |
| Dominio y publicación HTTPS del piloto | 📋 🔴 |

## 6. Bloqueos críticos abiertos (impiden «Production Ready»)
1. Dictamen laboral y del IMSS sobre los repartidores (B-03).
2. Dictamen fiscal: retenciones, CFDI y régimen (B-08).
3. Revisión jurídica de los documentos legales (B-05) e identidad legal (B-04).
4. Proveedor de pagos contratado y validado (ADR-002).
5. Tasas, tarifas y parámetros de costo definidos (ADR-003).
6. Validación en staging de 20261125–20261202, despliegue de `documento-repartidor` y E2E 10/10.
7. Dominio y HTTPS del piloto.

## 7. Material para el PIA (no requiere producción)
**Diez capturas sugeridas** (en staging, con datos DEMO):
1. Catálogo con comparación de tiendas.
2. Checkout con desglose de IVA y envío.
3. Mapa con origen y destino.
4. Bandeja de pedidos del negocio.
5. Panel del repartidor con una oferta que muestra el pago.
6. Revisión de documentos con acceso registrado.
7. Seguimiento del cliente durante la entrega.
8. Liquidación con doble control.
9. Privacidad y ARCO (exportación).
10. Salida de `scripts/verificar.sh` en verde.

**Guion del video (5–7 min):**
1. Problema.
2. Recorrido del cliente.
3. Negocio y repartidor.
4. Seguridad: suspensión con token previo rechazado.
5. Economía: margen negativo bloqueado.
6. Pruebas y compuertas.
7. Pendientes reales para producción.

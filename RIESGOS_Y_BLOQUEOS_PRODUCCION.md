# Riesgos y bloqueos de producción — AutoTech

Estado al 2026-11-13. Solo pendientes reales, verificados en el código, en staging (consultas de solo lectura) o en
la documentación existente (`CHECKLIST_LANZAMIENTO_AUTOTECH.md`, `docs/PILOTO_PENDIENTES.md`,
`docs/FINANZAS_Y_PAGOS.md`, `docs/legal/`). Nada aquí autoriza operaciones comerciales.

Leyenda: 🔴 bloquea lanzamiento · 🟠 bloquea escalar · 🟡 mejora · 📋 decisión del dueño · ⚖️ revisión profesional · 🛠️ técnico

## Bloqueos 🔴

| ID | Bloqueo | Evidencia | Tipo | Desbloquea |
|---|---|---|---|---|
| B-01 | Margen negativo posible en Delivery: no hay tope entre lo cobrado de envío y el pago al repartidor | `negocio_solicitar_repartidor` (20261124) calcula `pago` sin compararlo con `costo_envio`; `delivery_guardar_tarifa` acepta base/porcentaje arbitrarios | 🛠️📋 | Motor económico (Fase 2) + decisión de subsidios |
| B-02 | Flujo de dinero de Delivery indefinido: el cliente paga el envío al negocio (modelo A) pero AutoTech liquida al repartidor | `docs/FINANZAS_Y_PAGOS.md` §1; `delivery_liquidaciones` (20261124) | 📋⚖️ | ADR-N03 |
| B-03 | Clasificación laboral de repartidores (reforma LFT de plataformas digitales) sin validar | Sin documento ni dictamen; contrato de repartidor inexistente | ⚖️ | Dictamen laboral + contrato |
| B-04 | Identidad legal, papel de AutoTech (¿vende o intermedia?), RFC, domicilio y contacto | `CHECKLIST_LANZAMIENTO` ID-1, ID-2; `CONFIG_NEGOCIO.contacto=null` | 📋⚖️ | Dueño + abogado |
| B-05 | Documentos legales solo en borrador (aviso de privacidad, términos, acuerdos) | `docs/legal/03–09` | ⚖️ | Revisión jurídica |
| B-06 | Sin procesador de pagos; los pedidos nacen sin método de pago | `CHECKLIST` CO-1; `docs/FINANZAS_Y_PAGOS.md` | 📋⚖️🛠️ | ADR-N04 |
| B-07 | Comisiones sin tasas cargadas y tarifas de envío sin confirmar | `comisiones_reglas` vacía (20261106); `privado.tarifa_envio_centavos` fija ($80+$8/km; $150+$15/km mín. $200) | 📋 | Dueño |
| B-08 | Obligaciones fiscales de plataforma (retenciones ISR/IVA, CFDI de comisión) sin resolver | `.claude/tareas/FISCAL_REQUISITOS_PLATAFORMA.md`; `docs/PILOTO_PENDIENTES.md` §6 | ⚖️ | Contador |
| B-09 | Delivery v1/v2/correcciones no instalados en producción; validación 10/10 en staging pendiente | `ACTIVACION_DELIVERY_PRODUCCION.md`; commits `ed16ff4`, `6a16753` | 🛠️ autorización | Runbook `scripts/staging-delivery-20261125.sh` |
| B-10 | Sin dominio ni publicación HTTPS del piloto (autotechmx.com sin comprar; Worker `piloto` sin desplegar) | `wrangler.jsonc`, `docs/PILOTO_PENDIENTES.md` §4 | 📋 | Dueño |

## Riesgos 🟠

| ID | Riesgo | Evidencia | Mitigación propuesta |
|---|---|---|---|
| R-01 | ~~Ventana de token vigente tras suspender~~ **Cerrado en local (20261127)**: REST, RPC y Storage exigen sesión vigente; GoTrue rechaza sesiones borradas; Realtime no publica tablas. Falta aplicarlo en staging y producción 🔐 | `seguridad-documentos.test` | Runbook de staging |
| R-02 | Duración del JWT y política de sesiones no verificadas (no legibles por SQL) | Configuración de Auth en el panel | Fase 3: leer/fijar en el panel con autorización |
| R-03 | ~~Sin registro de accesos a documentos~~ **Cerrado en local (20261127)**; la Edge Function `documento-repartidor` necesita despliegue 🔐 | — | Despliegue autorizado |
| R-04 | ~~Sin CI~~ **Mitigado:** `scripts/verificar.sh` + `.github/workflows/verificar.yml` (falta remoto Git); antes: sin CI: las 954 pruebas solo corren en la máquina del dueño; corrida completa sensible a espacio en `/tmp` | No existe `.github/workflows` | Fase 6: pipeline con Postgres efímero |
| R-05 | **Parcial:** restauración probada en local (`tests/restauracion.test.mjs`); con datos de staging y RTO real pendientes. Antes: respaldos: plan gratuito de Supabase sin PITR; restauración nunca probada en producción | `docs/PRESUPUESTO.md` | Fase 6: RPO/RTO medidos con restauración en staging |
| R-06 | Trigger `zz_perfil_aceptacion_invitacion` falla con `service_role` en actualizaciones `cliente→cliente` (42501 sobre `auth.users`) | Reproducido en local; staging idéntico al repo | Corregir orden de condiciones (latente: ninguna Edge Function escribe `profiles`) |
| R-07 | Retención de datos sin plazos (GPS de entregas, ubicaciones de repartidores) | `CHECKLIST` PR-4; `entregas.ultima_lat/lng` | Fase 4: política de conservación + purga programada |
| R-08 | Correo real no configurado (Resend, SPF/DKIM/DMARC) | `docs/PILOTO_PENDIENTES.md` §1 | Dueño + autorización |
| R-09 | Precio con IVA: falta confirmar que la base guarda precios netos; IVA fijo 16 % (¿zona fronteriza?) | `CHECKLIST` TC-2, TC-6 | Contador |

| R-14 | Laboral (ADR-004): **técnicamente cubierto** (20261129–30: tiempo efectivo, ingreso neto, cierres, impugnación, protocolo de conducta); falta el dictamen que fije criterios y umbral | `docs/legal/12` §4 | Fase 5 tras el dictamen |
| R-15 | ~~La anonimización ARCO no cubre Delivery~~ **Cerrado en local (20261201)**; los plazos de purga siguen pendientes ⚖️ | `docs/legal/18` | Al definir plazos de conservación |

## Riesgos 🟡
- R-10 Panel de cobertura del prestador limitado (`docs/PILOTO_PENDIENTES.md` §2).
- R-11 Correcciones móviles pendientes en diálogos nativos y objetivos táctiles (§3).
- R-12 Asesor IA cita un solo precio cuando una pieza tiene precio en dos tiendas.
- R-13 Prueba `NOTIF-3 Svix` dependía del reloj (corregida en `6a16753`).

## Lo que NO es un riesgo abierto (ya verificado)
Aislamiento por RLS de Delivery, matriz de privilegios (validada por 20261125), aceptación concurrente (una sola
entrega), limpieza E2E idempotente, Delivery apagado en staging y producción sin objetos de Delivery.

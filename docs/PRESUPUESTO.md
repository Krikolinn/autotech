# Presupuesto de infraestructura y beneficios estudiantiles (escenarios, no cotización)

> Estimaciones con hipótesis explícitas al 2026-11-05. Los precios vienen de páginas oficiales consultadas ese día o
> se marcan [VERIFICAR]. Pueden cambiar; **no son costos garantizados**. Montos en USD salvo que se indique.

## Hipótesis
- Frontend estático en Cloudflare, sin Worker dinámico.
- **Piloto (10 negocios):** ≤ 300 usuarios activos al mes, ≤ 1 000 pedidos o servicios al mes, mapas en catálogo y
  auxilio.
- **100 negocios:** ≤ 5 000 usuarios activos al mes, ≤ 15 000 operaciones al mes.
- El asistente de IA se usa en una fracción de sesiones, con límite por usuario (ya existe) y tope de gasto en la
  consola del proveedor.
- Sin pagos procesados en el piloto (modelo A de `docs/FINANZAS_Y_PAGOS.md`).

## Servicios y planes
| Servicio | Gratis | Cuándo pagar | Referencia |
|---|---|---|---|
| Cloudflare Workers Static Assets | Peticiones a estáticos gratuitas e ilimitadas; 20 000 archivos por versión | Solo si se agrega lógica de servidor (Workers Paid) [VERIFICAR precio] | developers.cloudflare.com/workers/static-assets/billing-and-limitations |
| Cloudflare Access | Hasta ~50 usuarios | Más usuarios internos | cloudflare.com/zero-trust/products/access |
| Supabase | 2 proyectos activos, BD 500 MB, 50 000 MAU, 5 GB egress; **pausa tras 1 semana sin actividad** | **Piloto real: Pro $25/mes** (100 000 MAU, 8 GB disco, 250 GB egress); cómputo mayor con costo adicional | supabase.com/pricing |
| MapTiler | 5 000 sesiones de mapa/mes, 100 000 peticiones de API; **solo uso no comercial** | **Piloto comercial: plan de pago** (Flex ≈ $30/mes según la página consultada) [VERIFICAR] | maptiler.com/cloud/pricing · maptiler.com/terms/cloud |
| OSM Nominatim (dirección desde coordenadas) | Servidor público con política de uso estricta (bajo volumen, sin uso masivo) [VERIFICAR] | Con 100 negocios: geocodificación de MapTiler o propia | operations.osmfoundation.org/policies/nominatim |
| Groq / Gemini (IA) | Planes gratuitos con límites por minuto y día | Por consumo; fijar tope de gasto [VERIFICAR precios vigentes] | console.groq.com/docs/rate-limits |
| Resend (correo) | Plan gratuito con límite diario y mensual [VERIFICAR cifras] | Cuando los avisos superen el límite | resend.com/pricing |
| Dominio | — | Renovación anual [VERIFICAR precio de .com o .com.mx] | registrador elegido |
| Monitoreo | Analítica de Cloudflare y reportes de Supabase | Alertas externas si se requieren | — |
| Pasarela de pago | Sin cuota fija; comisión por transacción | Solo al activar el modelo B (Stripe Connect: payout 0.25 % + MXN $12) | stripe.com/en-mx/connect/pricing |

## Escenarios (mensual, aproximado)
| Escenario | Infraestructura mínima | Estimación |
|---|---|---|
| Desarrollo y pruebas | Cloudflare Free, Supabase Free (prod + staging), MapTiler Free (no comercial, solo pruebas), IA con tope bajo | **$0** + dominio opcional |
| Piloto 10 negocios | Cloudflare Free, **Supabase Pro**, **MapTiler de pago**, Resend Free, IA con tope | **≈ $55–70 + IA + dominio** [VERIFICAR] |
| 100 negocios | Lo anterior; posible cómputo mayor en Supabase, plan de correo de pago, geocodificación de pago | **≈ $100–200 + IA** según uso [VERIFICAR] |
| Crecimiento | Workers Paid si hay lógica en el borde, réplicas o cómputo mayor, soporte | Se recalcula con datos reales del piloto |

Puede seguir gratis a largo plazo: hosting estático, HTTPS, Access para el equipo y analítica básica.
Requerirán pago en un piloto comercial: Supabase (por la pausa y los respaldos), mapas (por la licencia) y, después,
correo e IA por volumen.

## Beneficios estudiantiles (GitHub Student Developer Pack)
Criterio: usar solo lo que aporte sin crear dependencia; todo debe seguir funcionando al terminar los beneficios.
| Beneficio | Evaluación | Recomendación |
|---|---|---|
| Dominio gratis 1 año (Name.com: .live, .studio, .app, .dev, etc.; Namecheap: .me) | Solo el primer año; la renovación es a precio normal [VERIFICAR]; no incluye .com ni .com.mx | **No usar para la marca.** Registrar el dominio definitivo con dinero propio al decidir el nombre |
| Créditos de Azure | AutoTech no usa Azure; consumirlos crearía dependencia | No canjear |
| Pruebas en dispositivos reales en la nube (si el pack lo incluye) | Útil para probar iOS Safari sin tener iPhone | **Reservar** para la semana de pruebas móviles; activar solo entonces |
| Monitoreo y APM con vigencia limitada | No es necesario para el piloto | No activar por ahora |

Fuentes: education.github.com/pack · name.com/partner/github-students

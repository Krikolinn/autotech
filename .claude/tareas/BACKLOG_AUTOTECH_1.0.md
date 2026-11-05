# Backlog AutoTech 1.0 (2026-11-04)

Fuente: CHECKLIST_LANZAMIENTO_AUTOTECH.md, AUDITORIA_AUTOTECH.md, ARQUITECTURA_AUTOTECH.md y consultas de solo lectura a la
base en vivo (políticas, columnas, roles). No es una auditoría nueva.
Regla del usuario: no más optimizaciones del agente IA (T4 congelada). Prioridad: funciones comerciales completas.

Modelo comercial provisional (D-2, D-3, 2026-11-04): marketplace intermediario + software de gestión para negocios.
El multi-negocio es obligatorio: cada negocio solo administra su inventario, precios y pedidos (NEG-1 a NEG-6).

Leyenda: 🛠️ técnico, se puede hacer ya · 📋 requiere decisión del usuario · 🔐 toca RLS/Supabase de producción
(Codex solo escribe la migración y las pruebas locales; Claude la aplica solo con autorización explícita).

## Estado verificado del módulo de negocios (punto de partida)
- No existe relación personal ↔ refaccionaria. `profiles` solo tiene `rol` (cliente, empleado, admin_refaccionaria, superadmin).
- `privado.es_personal_autorizado()` = «tiene rol de personal»: cualquier empleado escribe productos, costos, movimientos y
  lotes de TODAS las refaccionarias (políticas `productos_*_personal`, `costos_personal`, `movimientos_personal`, `lotes_personal`).
- `productos.refaccionaria_id` tiene `DEFAULT 1` y el alta del ERP (inventory-excel.js:1470) no lo envía: todo cae en la 1.
- Las 3 refaccionarias (todas DEMO) tienen `propietario_id` nulo; la política de UPDATE de refaccionarias es por propietario.
- Ninguna refaccionaria puede ver los pedidos que recibe: `pedidos`, `sub_ordenes_envio` y `pedido_items` solo los ve el comprador.
- Hay 2 perfiles, ambos `empleado`. `tests/rls-erp.test.mjs` ya prueba RLS contra PostgreSQL local con las migraciones reales.

## Modelo comercial de desarrollo (decisión del usuario, 2026-11-05)
- Tres líneas: (1) refacciones y productos, (2) auxilio vial y servicios mecánicos, (3) ERP y herramientas para negocios.
  AutoTech es intermediario: no tiene inventario ni flotilla propia.
- Monetización soportada desde la arquitectura: comisión por venta de refacciones COMPLETADA, comisión por servicio/grúa
  COMPLETADO, suscripciones opcionales al ERP; publicidad y logística después. Tasas configurables por categoría, negocio o
  convenio; NINGUNA tasa definida sin validación comercial (📋). Ledger auditable: operación, negocio, base, tasa, importe,
  estado, ajustes, liquidación. Comisión devengada ≠ dinero cobrado. Sin pasarela ni cobros en esta etapa.
- Pedidos: checkout autoritativo en Supabase; reserva temporal de stock (disponible / reservado / físico / vendido); el negocio
  confirma o rechaza; estados por sub-orden; recogida con pago directo; código de entrega de un solo uso (no prueba de pago).
- Servicios: solicitudes separadas del checkout (cambio de llanta, batería, mecánica móvil menor, diagnóstico, grúa, traslado a
  taller, otros), con proveedor, capacidades, cobertura, disponibilidad CONFIRMADA, cotización, aceptación, estados,
  cancelación, evidencia y comisión. Sin ETA por distancia recta. Casos inseguros → traslado a taller. El agente orienta y
  clasifica, no diagnostica; peligro inmediato → seguridad y emergencias primero.
- Logística: A recogida, B repartidor propio del negocio, C proveedor externo (fase posterior). Sin flota de AutoTech.
  Entrega de mercancía, asistencia mecánica y remolque son cosas distintas.
- Cumplimiento: verificación de identidad, negocio, habilidades, equipo, seguros y documentos antes de prestadores reales;
  revisión profesional (laboral, fiscal, contractual, PROFECO) = ⚖️ pendiente. Nada DEMO como verificado.
- Piloto en zona limitada antes de cualquier reparto bajo demanda.

## Bloques comerciales siguientes (orden)
| # | Tarea | Tipo | Depende de |
|---|---|---|---|
| RES-1 | 🟡 Hecho local (sin aplicar). Reserva de stock en checkout (`stock` = disponible, `stock_reservado`, `reservas_stock`), expiración transaccional, liberación auditada. | 🛠️🔐 | NEG-1; ventana de reserva 📋 (provisional 24 h, configurable) |
| RES-2 | 🟡 Hecho local (sin aplicar). Estados por sub-orden con máquina de transiciones e historial: Pendiente → Confirmada / Rechazada → Lista para recoger / En ruta → Entregada; Cancelada (cliente) y Expirada. Estado del pedido derivado. | 🛠️🔐 | RES-1 |
| RES-3 | 🟡 Hecho local (sin aplicar). Código de entrega de un solo uso (intentos limitados, regenerable por el cliente); la venta (`salida_venta`) se registra al entregar; «cobro reportado por el negocio» como dato, no como prueba. | 🛠️🔐 | RES-2 |
| COM-1 | 🟡 Hecho local (sin aplicar). Reglas de comisión (global/categoría/negocio/convenio, vigencia) SIN tasas sembradas; ledger devengado solo al completar; sin regla → `sin_tarifa`; ajustes y estados facturada/liquidada auditados. | 🛠️🔐 | RES-3; tasas y base de cálculo 📋 |
| RES-4 | 🟡 Hecho local (sin aplicar). Frontend: acciones en la bandeja (confirmar, rechazar, lista, en ruta, entregar con código); el cliente ve estado y código en «Mis pedidos» y puede cancelar mientras proceda. | 🛠️ | RES-1..3 |
| SRV-1 | 🟡 SRV-1a hecho local (proveedores, capacidades, cobertura, disponibilidad, personal, piloto); SRV-1b pendiente. 📐 Diseñado (`.claude/tareas/SRV-1_DISENO_AUXILIO_VIAL.md`). Solicitudes de auxilio vial reutilizando `establecimientos_servicio`, `cotizarServicio` y el ecosistema (ver diseño en progreso). | 🛠️🔐 | NEG-*; cobertura/verificación 📋 |
| HOR-1 | 🟡 Hecho local. Horarios por negocio (zona, nocturnos, especiales, 24 h) y pestaña ERP «Horario». | 🛠️🔐 | Fase B |
| RES-5 | 🟡 Hecho local. Plazo de respuesta hábil (30 min), recogida acotada, vencimiento pg_cron, límites anti-abuso. Falta UI de horarios del negocio. | 🛠️🔐 | Fase B |
| COM-2 | 🟡 Hecho local. Datos fiscales protegidos, operación en el ledger, pagos reportados, reporte mensual; sin retenciones. | 🛠️🔐⚖️ | revisión fiscal |
| LOG-1 | Métodos de entrega por negocio (recogida, repartidor propio) con tarifas reales declaradas por el negocio. | 🛠️ | RES-4 |
| SUB-1 | Suscripciones ERP: planes y estado por negocio (sin cobro). | 🛠️ | precios 📋 |
| CMP-1 | Verificación de prestadores y negocios (documentos, seguros) antes de marcar «verificado». | 🛠️📋⚖️ | revisión legal |

## P0 — imprescindible para 1.0

| # | Tarea | Tipo | Depende de |
|---|---|---|---|
| NEG-1 | 🟡 Hecho local (sin aplicar). Tabla `personal_refaccionaria (usuario_id, refaccionaria_id, rol_negocio 'admin'/'empleado', activo)` + helpers `privado.refaccionarias_de_usuario()` y `privado.gestiona_refaccionaria(id)`; `superadmin` global. | 🛠️🔐 | — |
| NEG-2 | 🟡 Hecho local (sin aplicar). RLS por negocio en `productos` (insert/update/delete), `productos_costos`, `movimientos_inventario`, `lotes_importacion_excel` y UPDATE de `refaccionarias` (admin del negocio). Lectura pública sin cambios. | 🛠️🔐 | NEG-1 |
| NEG-3 | 🟡 Hecho local. ERP: el alta usa la refaccionaria del usuario (selector si tiene varias), los listados y el dashboard se filtran por negocio; quitar el `DEFAULT 1` (NOT NULL + validación). | 🛠️ | NEG-1/2 |
| NEG-4 | 🟡 Hecho local (sin aplicar). Bandeja de pedidos del negocio: el personal ve (solo lectura) las `sub_ordenes_envio` y `pedido_items` de su refaccionaria, con datos de entrega mínimos. | 🛠️🔐 | NEG-1; datos del comprador visibles: 📋 PR-1 |
| NEG-5 | 🟡 Hecho local (sin aplicar), con auditoría. Alta de personal: RPC para que `superadmin` (y después el admin del negocio) asigne un usuario existente a una refaccionaria. Sin invitaciones por correo hasta tener SMTP (NV-1). | 🛠️🔐 | NEG-1 |
| NEG-6 | Estados del pedido movidos por el negocio vía RPC con validación de transición. Con D-2: el negocio confirma o rechaza la solicitud y registra que cobró y entregó; el cliente puede cancelar mientras siga Pendiente. Nombres exactos de estados y plazos de reserva: 📋 CO-2. | 🛠️🔐 | 📋 CO-2 (detalle) |
| AC-7 | 🟡 Hecho local. Registrar en `movimientos_inventario` los ajustes de stock del ERP (hoy solo las altas/entradas). | 🛠️ | NEG-2 |
| D-1 | PENDIENTE: identidad legal de AutoTech (ID-1 a ID-3: razón social, RFC, domicilio, marca), aviso de privacidad y términos (PR-*, docs/legal/). El papel ya está definido en D-3. | 📋⚖️ | usuario + abogado |
| D-2 | ✅ PROVISIONAL (2026-11-04): sin cobro en línea ni distribución de fondos en 1.0. El cliente solicita/reserva; el negocio confirma el pedido y cobra directamente al cliente. Pagos de marketplace y comisiones: fase posterior (CO-1, PG-1 siguen abiertos para esa fase). | 📋 provisional | — |
| D-3 | ✅ PROVISIONAL (2026-11-04): marketplace intermediario multi-negocio. Las refaccionarias venden sus productos y fijan precio y disponibilidad; talleres y prestadores responden por sus servicios; AutoTech conecta, administra búsquedas, solicitudes, reservas y pedidos, y no compra, almacena ni transporta. Monetización inicial: suscripciones opcionales a herramientas comerciales/ERP; comisiones y publicidad después. Porcentajes, precios de suscripción y contratos: SIN DEFINIR (ID-4). | 📋 provisional | — |
| D-4 | Datos semilla y apagado del modo DEMO al lanzar (DP-1 a DP-3, §7). | 📋 | usuario |

## P1 — necesario poco después o para operar con calidad

| # | Tarea | Tipo | Depende de |
|---|---|---|---|
| CO-3 | Cancelación con devolución de stock (RPC). | 🛠️🔐 | 📋 política de cancelación |
| NV-1 | SMTP propio y plantillas de Auth en español. | 🛠️ | 📋 dominio/identidad |
| CK-3 | Autoalojar fuentes/librerías y compilar Tailwind (sin CDN en producción). | 🛠️ | — |
| ERP-A | El ERP guarda «año» como un solo año y el catálogo usa rangos (`modelo_ano`); `editarProducto` depende de que la tabla esté cargada. | 🛠️ | — |
| AC-6 | 2FA para cuentas de personal. | 🛠️ | — |
| PR-10 / A11Y-7 | Borrar coordenadas GPS del carrito al cerrar sesión; revisión manual de foco en modales y mapa. | 🛠️ | — |
| RS-1 | Reseñas solo con compra verificada. | 🛠️🔐 | 📋 regla de reseñas |
| NV-5 | Capacidad del agente IA (cuota de Groq o segundo proveedor). | 💰 | 📋 presupuesto |

## P2 — mejora continua

- E2E con Playwright de los flujos de compra, ERP y bandeja de pedidos.
- Partir `logistics-ecosystem.js`; delegación de eventos en lugar de `onclick` en línea.
- PR-3 eliminación de cuenta en autoservicio (tras la política de retención PR-4).
- Botón de micrófono real (`activarMicrofono()` ya existe) — decisión de producto.
- T4 del agente (parte fija de herramientas) — congelada por decisión del usuario; parte fija en 14,296/14,300 bytes.

## Orden de ejecución técnico (sin esperar decisiones)
1. NEG-1 + NEG-2 (migración + pruebas en PostgreSQL local) → revisión → aplicar en vivo con autorización.
2. NEG-3 (ERP por negocio) y AC-7.
3. NEG-5 (asignación de personal por superadmin).
4. NEG-4 (bandeja de pedidos, solo lectura) → NEG-6 cuando se decida CO-2.

## Primera delegación a Codex: NEG-1 + NEG-2 (solo archivos locales)
- Codex escribe `supabase/migrations/<fecha>_personal_por_refaccionaria.sql` y `tests/rls-negocio.test.mjs` con el arnés de
  `tests/rls-erp.test.mjs` (PostgreSQL efímero). Casos: empleado de A no escribe en B; admin de A edita su refaccionaria;
  superadmin global; cliente y anon sin cambios; la compra (checkout_*) y la lectura pública siguen igual.
- Claude corre las pruebas fuera del sandbox (el Postgres local no arranca dentro), revisa la migración y la aplica en
  Supabase solo con la autorización del usuario, asignando los 2 perfiles actuales a su refaccionaria (dato a confirmar 📋).

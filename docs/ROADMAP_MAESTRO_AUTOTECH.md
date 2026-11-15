# Roadmap maestro de AutoTech hasta v1.0

**Fuente única de verdad del desarrollo.** Versión del documento: **R-1** · Fecha de corte: 2026-11-14 ·
Rama `auditoria-endurecimiento` · Responsable de mantenerlo: coordinador técnico (Claude) con aprobación del dueño.

Este documento reemplaza como lista de trabajo a los backlogs dispersos (`PLAN_CIERRE_AUTOTECH.md`,
`READINESS_AUTOTECH.md` §backlog, `docs/PILOTO_PENDIENTES.md`, `RIESGOS_Y_BLOQUEOS_PRODUCCION.md`). Esos archivos quedan
como **evidencia y detalle**; ninguna tarea nueva se registra en ellos. Los informes de detalle de esta versión se
resumen aquí (§5–§11); el detalle de despliegue en staging vive en `docs/STAGING_PLAN_20261125_28.md` §7.

---
## 0. Gobierno del alcance

### 0.1 Reglas
1. **Un elemento = un identificador permanente** (`AT-<área>-<n>`). Nunca se reutiliza ni se renumera.
2. **Estado solo con evidencia**: código (archivo:línea), prueba (`tests/…`), E2E o compuerta de staging (§7 del plan de
   staging). Sin evidencia, el estado máximo es IMPLEMENTADO.
   - **IMPLEMENTADO**: el código existe, sin prueba que falle si se rompe.
   - **PROBADO**: prueba local y/o E2E de staging que lo cubre (se cita).
   - **INCOMPLETO**: parcial (falta UI, RPC, datos o integración).
   - **AUSENTE**: necesario para la etapa y no existe.
   - **DIFERIDO**: decidido explícitamente para una versión posterior.
3. **Control de cambios**: un requisito nuevo entra como fila nueva con `Origen: CC-<fecha>-<n>` y versión objetivo; si
   toca una versión **cerrada**, va a la siguiente. Los criterios de aceptación de una versión cerrada no se editan; se
   corrigen con una fila nueva.
4. **Congelamiento de v1.0**: desde la aprobación de R-1, v1.0 solo admite (a) defectos P0/P1 de lo ya comprometido,
   (b) requisitos legales o de seguridad que bloqueen el piloto. Toda mejora no bloqueante va a **v1.1** (mejoras del
   piloto) o **v2.0** (lanzamiento comercial y escalamiento). Mover un elemento entre versiones requiere nota en §12.
5. **Prioridades**: P0 bloquea la etapa; P1 necesario para la etapa pero con alternativa temporal documentada;
   P2 mejora importante; P3 deseable.
6. **Responsables**: `Coord` (coordinador técnico, integra y único que modifica staging), `Agente-SQL`, `Agente-UI`,
   `Agente-QA`, `Agente-Docs` (subagentes o Codex con tareas acotadas), `Dueño` (decisiones de negocio),
   `Legal`, `Fiscal` (profesionales externos). Ningún agente aprueba asuntos jurídicos o fiscales.

### 0.2 Etapas (no se confunden)
| Etapa | Qué demuestra | Versión |
|---|---|---|
| **E1 · Listo para presentación FIME** | Que el sistema funciona y está bien construido (alumno y docente) | v0.9-FIME |
| **E2 · v1.0 listo para piloto cerrado** | Que funciona con negocios reales bajo control, sin dinero ni público abierto | v1.0 |
| **E3 · Listo para lanzamiento comercial** | Que es legal, financiable y operable a escala pública | v2.0 |

---
## 1. Estado verificado al corte

| Hecho | Evidencia |
|---|---|
| Migraciones 20261123–20261203 aplicadas en **staging** (10 entradas en el historial), todas con respaldo, ensayo, reversión exacta, verificación de despliegue por objeto y E2E/verificación | `docs/STAGING_PLAN_20261125_28.md` §7 |
| E2E de staging aprobadas tras 20261203, 20261129, 20261130 y 20261202: Marketplace 5/5, Delivery 10/10, limpieza completa, Auth sin HTTP 500 | `reportes/staging_e2e_*.md` (fuera de Git) |
| Producción `uiizllxjrsstefjesmny` **sin** Delivery ni fases 20261123+ | READINESS B-09 |
| Suite local 1038/1038 en el último commit verificado (`4c4f128`); compuerta del bloque en curso | `scripts/verificar.sh` |
| Delivery apagado; 0 pagos, reembolsos, asientos o incidentes técnicos en staging | §7 del plan de staging |
| Sin pruebas en navegador real; las UI se prueban con DOM simulado (`vm`) | `tests/*-ui.test.mjs`; no hay Playwright |
| Documentos legales: todos **BORRADOR** | `docs/legal/` |
| POO real: `class Refaccion` (`app.js:122`), `ErrorAsesorIA` (`ai-agent.js:223`), `ErrorProveedor` (`supabase/functions/asesor-ia/proveedores.js:33`) | §8.3 |

---
## 2. Definiciones de terminado

### 2.1 E1 · Listo para presentación FIME
- [ ] Commit congelado y etiquetado localmente; `scripts/verificar.sh` en verde ese día (resultado registrado).
- [ ] Guion de demostración (AT-QA-1) ejecutado en navegador real, escritorio y móvil, el mismo día de la grabación.
- [ ] Flujos demostrados sin simular nada: catálogo y comparación, login, ubicación, checkout de prueba, asesor IA (o su
      estado «no configurado» mostrado tal cual), ERP (pedidos, inventario Excel), prestador (ofertas), alta comercial,
      vista de base de datos con RLS.
- [ ] Documento PDF (AT-FIME-1) con el formato exigido y POO descrita con honestidad (§10).
- [ ] Video ≤ 5:00 sin narración (AT-FIME-2).
- [ ] Datos DEMO rotulados; sin secretos ni credenciales en capturas.
- **No exige**: dominio, negocios reales, documentos legales aprobados, pagos, Delivery, SEO.

### 2.2 E2 · v1.0 listo para piloto cerrado
- [ ] Todo lo de E1.
- [ ] Producción con las migraciones vigentes aplicadas (mismo procedimiento de compuertas que staging), Delivery apagado.
- [ ] Dominio y HTTPS; acceso restringido a la lista del piloto (puerta de acceso / Cloudflare Access).
- [ ] Panel de Auth endurecido: contraseña ≥ 8, protección de contraseñas filtradas, MFA para superadmin y ERP (AT-SEC-2/3).
- [ ] Aviso de privacidad, términos para participantes y acuerdo simple con cada negocio, **revisados por profesional**.
- [ ] 5–10 negocios reales verificados, inventario real, fotos reales o «Sin foto»; `modo_demo` apagado en el piloto.
- [ ] Sin cobros en línea (modelo A: pago en tienda o directo al negocio, comisión en cero o diferida y documentada).
- [ ] Interfaces mínimas de operación: reportar problema (cliente/negocio), suspender cuenta, encender/apagar Delivery
      (aunque siga apagado), selector de permisos completo, cobertura del prestador.
- [ ] Correo transaccional o decisión documentada de operar solo con notificaciones en la app.
- [ ] Monitoreo básico, respaldo y restauración de producción ensayados; runbooks probados.
- **No exige**: pasarela de pagos, Delivery encendido, SEO, dictamen laboral (mientras Delivery siga apagado).

### 2.3 E3 · Listo para lanzamiento comercial
- [ ] Todo lo de E2 y criterios de ampliación del piloto cumplidos (§9.3).
- [ ] Bloqueos de negocio cerrados o descartados formalmente (§7.2): identidad legal, documentos definitivos, fiscal,
      pagos con conciliación, parámetros económicos y rentabilidad medida; Delivery solo con dictamen laboral.
- [ ] Evaluación de seguridad independiente (pentest con alcance RLS/RPC/Storage/Edge), SCA/SBOM, pruebas de carga.
- [ ] SEO y analítica con consentimiento; soporte con SLA; plan de incidentes y brechas ensayado.

---
## 3. Backlog maestro

Formato: **ID · Módulo/funcionalidad · P · Estado · Depende de · Responsable · Criterio de aceptación · Evidencia
actual · Versión · Riesgo/decisión**. Los estados provienen de la auditoría de código de §5 (archivo:línea en su fila).

### 3.1 Plataforma, datos y despliegue
| ID | Funcionalidad | P | Estado | Dep. | Resp. | Criterio de aceptación | Evidencia | Ver. | Riesgo / decisión |
|---|---|---|---|---|---|---|---|---|---|
| AT-PLT-1 | Bloque de migraciones Delivery y fases 3–6 en staging | P0 | PROBADO | — | Coord | 10 entradas en historial, E2E aprobada | STAGING_PLAN §7 | 0.9 | Cerrado |
| AT-PLT-2 | Mismas migraciones en producción, Delivery apagado | P0 | AUSENTE | AT-PLT-1, autorización | Coord | Compuerta por migración idéntica a staging; advisors triados; E2E con identidades temporales | — | 1.0 | Requiere autorización explícita; producción sin respaldo automatizado propio |
| AT-PLT-3 | Remoto Git + CI real (`.github/workflows/verificar.yml`) | P1 | INCOMPLETO | Dueño | Coord | CI corre en cada push; acciones fijadas por SHA | workflow existe; sin remoto | 1.0 | Push fuera del alcance actual |
| AT-PLT-4 | Catálogo paginado / búsqueda en servidor | P1 | AUSENTE | — | Agente-SQL+UI | Primera carga ≤ 60 productos; búsqueda por RPC con trigram; sin `select('*')` total | `app.js:457` | 1.0 | Primer cuello de egress |
| AT-PLT-5 | Índices verificados con EXPLAIN (`productos(activo)`, ledger por referencia, `sub_ordenes_envio(estado, repartidor_id)`) | P2 | AUSENTE | datos realistas | Agente-SQL | Plan con y sin índice documentado; índice solo si mejora | §8.2 | 1.1 | No crear sin medir |
| AT-PLT-6 | Dependencias: Tailwind compilado, SRI, versiones exactas (`jsr:@supabase/supabase-js@2`) | P1 | INCOMPLETO | — | Agente-UI | CSP sin `cdn.tailwindcss.com`; SRI en todo CDN | `despliegue/_headers` | 1.0 | CSP `'unsafe-inline'` |
| AT-PLT-7 | Revocar EXECUTE de PUBLIC en `privado.proteger_columnas_refaccionaria()`, `proteger_rol_perfil()`, `zona_horaria_valida()` | P3 | AUSENTE | — | Agente-SQL | Migración con reversión; ninguna función `privado` ejecutable por PUBLIC | STAGING_PLAN §7 bloque | 1.1 | Riesgo bajo (triggers/validador) |
| AT-PLT-8 | Archivar SQL raíz duplicados (`supabase_schema.sql`, `supabase_fase4/6_migration.sql`) | P3 | AUSENTE | — | Agente-Docs | Movidos a `archivo/` con nota; ninguna herramienta los usa | §8.4 | 1.1 | Riesgo de aplicar uno obsoleto |
| AT-PLT-9 | Quitar `console.log` con fragmentos de la clave anon (`app.js:400-401`) y el fallback de esquema `42703/PGRST204` (`app.js:463`) | P2 | AUSENTE | AT-PLT-2 | Agente-UI | Sin registro de claves; errores de esquema visibles | §8.4 | 1.0 | Fallback oculta errores reales |
| AT-PLT-10 | TypeScript gradual (`checkJs` en `*-core.js`, tipos generados de Supabase) | P2 | AUSENTE | `package.json` mínimo | Agente-QA | `tsc --noEmit` en CI sin errores en núcleos | §8.5 | 1.1 | Sin reescritura |
| AT-PLT-11 | `ARQUITECTURA_AUTOTECH.md` actualizado o sustituido por §8 | P3 | INCOMPLETO | — | Agente-Docs | Refleja Delivery, ledger, notificaciones | §8 | 1.1 | — |
| AT-PLT-12 | Mapa base comercial: clave pública de MapTiler con orígenes autorizados por dominio y respaldo OpenStreetMap solo en desarrollo/staging | P0 | INCOMPLETO | Dueño: dominios definitivos y plan MapTiler | Coord + Agente-UI | Producción carga MapTiler en su dominio; staging nunca queda en cuadrícula; producción nunca usa teselas de OSM | 2026-11-14: la clave pública acepta `localhost`/`127.0.0.1` y rechaza otros dominios; `respaldoDesarrollo` (false en producción, true en el paquete de staging) usa OSM con atribución si falta la clave o MapTiler responde 403; verificado en Chromium (escritorio y 390 px) en los tres casos; pruebas `core-correcciones` | 1.0 | Falta agregar los dominios de staging/producción a la clave y contratar el plan comercial |

### 3.2 Seguridad
| ID | Funcionalidad | P | Estado | Dep. | Resp. | Criterio de aceptación | Evidencia | Ver. | Riesgo / decisión |
|---|---|---|---|---|---|---|---|---|---|
| AT-SEC-1 | Barridos de catálogo en CI: toda tabla `public` con RLS, todo definer con `search_path=''`, grants por rol contra lista permitida | P1 | INCOMPLETO | — | Agente-QA | Prueba falla si una tabla/función nueva incumple | Hoy por compuerta (§7.1 D1–D3) | 1.0 | — |
| AT-SEC-2 | Contraseña ≥ 8 y protección de contraseñas filtradas | P0 | AUSENTE | autorización | Dueño | Advisor `auth_leaked_password_protection` resuelto | advisor vigente | 1.0 | Puede requerir plan Pro [VERIFICAR] |
| AT-SEC-3 | MFA (TOTP) para superadmin y personal ERP; RPC admin exigen AAL2 | P0 | AUSENTE | AT-SEC-2 | Agente-SQL+UI | Sin MFA, RPC admin responde 42501 | — | 1.0 | — |
| AT-SEC-4 | Auditoría dirigida de `innerHTML` (~100 usos) con datos de usuario; prueba con cargas XSS | P1 | INCOMPLETO | — | Agente-QA | 0 inserciones sin escape; prueba de regresión | `escapeHtml` parcial | 1.0 | — |
| AT-SEC-5 | Una prueba negativa por RPC definer (cliente ajeno ⇒ 42501) generada desde inventario | P1 | INCOMPLETO | — | Agente-QA | Cobertura 100 % de RPC `public` definer | suites por dominio | 1.0 | IDOR |
| AT-SEC-6 | Documentos y evidencias: validar firma (magic bytes) en la Edge Function, `nosniff`, decisión de antivirus | P1 | INCOMPLETO | — | Agente-SQL | Archivo con extensión falsa rechazado | `documentos-core.js` | 1.0 | — |
| AT-SEC-7 | Asistente IA: límite persistente por usuario/día, tope de gasto, batería de prompt injection | P1 | INCOMPLETO | autorización (migración del límite) | Agente-QA | Pruebas de inyección en CI; límite en BD | límite por instancia (20/min); presupuesto fijo de instrucciones+herramientas ≤ 14,300 caracteres por llamada (14,288 tras el lote IA-1 del 2026-11-14); fotos reducidas a 1600 px antes de enviarse; sin llamadas reales en pruebas | 1.0 | Costos · validación en vivo diseñada en `docs/RUNBOOKS.md` §6.1 (requiere claves del dueño y desplegar `asesor-ia` en staging) · 2026-11-15: `asesor-ia` desplegada en STAGING (v1) con guarda de prueba: solo cuentas `autotech-e2e-cliente-*`, un intento por solicitud (sin respaldo ni reintento), tope de 7 llamadas por instancia; sondeo de costo cero: staging NO tiene clave de proveedor (500) y `ORIGENES_PERMITIDOS` no incluye orígenes locales → prueba en vivo detenida a la espera de las claves del dueño · **Validación en vivo (2026-11-15, staging, Groq):** 3 llamadas (cap 7): 2× `openai/gpt-oss-120b` OK (3,080+89 y 3,257+39 tokens) y 1× `qwen/qwen3.8-27b` 429 de Groq (foto no analizada); total 6,465 tokens. Prueba 1 detectó un falso negativo del filtro por vehículo (marca y modelo en columnas separadas) — corregido con prueba de regresión; la IA no inventó piezas ni precios y el carrito quedó intacto. Pendiente: repetir prueba 1 tras la corrección y resolver el límite de Groq para visión · **2026-11-15 (local, sin desplegar):** control comercial en PostgreSQL — migración `20261205_consumo_ia` (reserva atómica previa, cierre con consumo real o conservador, idempotencia, límites por usuario/minuto/día/fotos/tokens/simultáneas, presupuesto global día/mes en solicitudes, tokens y USD con tarifas fechadas, resumen para superadmin) y `asesor-ia/consumo.js` (falla cerrada); 18 pruebas nuevas, incluida concurrencia real; **2026-11-15: aplicado en STAGING** (migración registrada, `asesor-ia` v6, 11/11 controles sin tokens, 0 llamadas de generación); producción pendiente de autorización (`docs/RUNBOOKS.md` §6.2). Texto validado en vivo; visión: fichas de inferencia y búsqueda por componentes **sin validar en vivo** |
| AT-SEC-8 | Escaneo del historial Git (gitleaks o similar) y rotación de la clave de IA expuesta antes (C4) | P0 | INCOMPLETO | — | Dueño+Coord | 0 hallazgos o rotación registrada | escáner solo del árbol | 1.0 | — |
| AT-SEC-9 | Rate limiting en Cloudflare y revisión de límites de Auth/PostgREST | P2 | AUSENTE | dominio | Coord | Reglas documentadas y probadas | — | 1.1 | — |
| AT-SEC-10 | Triage firmado de Security Advisors (236 hallazgos en staging, todos clasificados) | P1 | INCOMPLETO | — | Coord+Dueño | Cada hallazgo: aceptado (con guarda citada) o con tarea | STAGING_PLAN §7 (por compuerta) | 1.0 | — |
| AT-SEC-11 | Pentest externo, SCA/SBOM continuo, pruebas de carga | P0 (E3) | AUSENTE | E2 | Externo | Informe sin críticos abiertos | — | 2.0 | Presupuesto |
| AT-SEC-12 | Respaldo de producción con PITR y RTO/RPO medidos | P0 | AUSENTE | plan Pro | Dueño+Coord | Restauración ensayada con tamaño real | staging sí (respaldos verificados) | 1.0 | — |

### 3.3 Producto por rol (de la auditoría de §5)
| ID | Funcionalidad | P | Estado | Dep. | Resp. | Criterio de aceptación | Evidencia | Ver. | Riesgo / decisión |
|---|---|---|---|---|---|---|---|---|---|
| AT-QA-1 | Guion de demostración en navegador real (escritorio + móvil) y una prueba Playwright del camino feliz cliente→tienda | P0 | INCOMPLETO | AT-QA-2 | Agente-QA | Guion cronometrado sin fallos; prueba automatizada en verde | L1 (2026-11-14): recorridos anónimos verificados en Chromium y Firefox reales sobre el paquete de staging (inicio, menú, catálogo, búsqueda, carrito con 2 tiendas, ubicación manual, mapa, auxilio, login y recuperación sin envío, teclado, 375 px); paneles autenticados de cliente, tienda y prestador verificados por AT-QA-2 (2026-11-14); sin Playwright en CI | 0.9 | Evidencia FIME |
| AT-QA-2 | QA autenticada automática en navegador real (staging): `staging-orquestador.sh qa-navegador crear|ejecutar|estado|limpiar`; ejecutor de secretos separado de recorridos editables (`scripts/qa-navegador/`) | P0 | PROBADO (cliente, tienda, prestador) · operador PENDIENTE | concesión legítima de permiso interno para el operador | Coord | Credenciales descifradas solo en el proceso del ejecutor y escritas por CDP en el formulario normal; recorridos sin credenciales; red con producción bloqueada; perfil limpio por papel; limpieza verificada con los 8 contadores | 2026-11-14 (`reportes/qa-navegador/20261114T205200Z`): 25 PASA, 1 NO VERIFICABLE (cotización/chat del prestador: falta fixture cruzado), 0 FALLA, 0 peticiones a hosts no permitidos; pedido DEMO creado y cancelado por el propio cliente; `verificar` APROBADA tras `limpiar`. Defecto D1: un prestador ve la entrada al ERP (la app rechaza el acceso por falta de refaccionaria) | 0.9 | Sin operador: no se inventa quién otorgó un permiso |
| AT-UI-1 | Selector de permisos internos con `revisar_repartidores` y `atender_conducta`; agregar `atender_conducta` a la lista blanca de `admin_otorgar_permiso_interno` | P1 | INCOMPLETO | migración | Agente-SQL+UI | Ambos otorgables desde la UI; prueba | `index.html:1474`; `20261123_delivery.sql:82` | 1.0 | Hoy solo por SQL |
| AT-UI-2 | Aceptación de acuerdos de negocio/prestador/repartidor con contexto de negocio; exigirla antes de publicar | P0 | INCOMPLETO | AT-LEG-1 | Agente-UI | `aceptar_documento` con `p_tipo_negocio`; publicar falla sin aceptación | `privacidad.js:63-69`; `20261122:407` | 1.0 | Documentos en borrador |
| AT-UI-3 | Superadmin: suspender/reactivar cuenta y encender/apagar Delivery con confirmación y auditoría | P1 | INCOMPLETO | — | Agente-SQL+UI | Acciones desde UI con motivo; Delivery con RPC auditada | RPC suspensión probada (E2E paso 10); Delivery solo SQL | 1.0 | — |
| AT-UI-4 | «Reportar problema» (cliente, negocio, repartidor) + bandeja de operador para incidentes y conducta | P1 | INCOMPLETO | AT-PLT-1 | Agente-UI | Flujo completo en navegador; usa `incidente_reportar`/`conducta_*` | RPC + `tests/incidentes-conducta` | 1.0 | Sin UI hoy |
| AT-UI-5 | Panel del prestador: capacidades, cobertura y horario | P1 | INCOMPLETO | — | Agente-UI | Usa `proveedor_guardar_*` ya probadas | `PILOTO_PENDIENTES` §2 | 1.0 | — |
| AT-UI-6 | Ocultar ERP de refaccionaria a personal solo de establecimiento | P2 | INCOMPLETO | — | Agente-UI | El botón solo aparece con `personal_refaccionaria` activa | `auth.js:348`; `index.html:132-138` | 1.0 | Confunde en la demo |
| AT-UI-7 | Reseñas solo de clientes con compra entregada o servicio completado | P2 | IMPLEMENTADO (sin verificación) | — | Agente-SQL | Política RLS que lo exige + prueba | `logistics-ecosystem.js:2159-2175` | 1.0 | Reputacional |
| AT-UI-8 | Quitar o implementar permisos `soporte_pedidos` y `disputas` (hoy sin consumidor) | P2 | AUSENTE | — | Dueño | Decisión registrada | §5 | 1.0 | — |
| AT-UI-9 | Pantallas de reembolsos, cierres mensuales, ajustes e impugnaciones de repartidores, salud operativa | P2 | INCOMPLETO | AT-PAY-1 | Agente-UI | UI usa RPC existentes | RPC + pruebas locales | 1.1 | Solo con Delivery/pagos |
| AT-UI-10 | Revisión móvil 360–414 px y sustitución de diálogos nativos | P1 | INCOMPLETO | — | Agente-UI+QA | Capturas sin desbordes; objetivos táctiles ≥ 44 px | `PILOTO_PENDIENTES` §3 | 1.0 | — |
| AT-UI-11 | Valor de rol muerto `admin_refaccionaria` | P3 | IMPLEMENTADO (sin uso) | — | Agente-SQL | Retirado o documentado | `auth.js:311,348` | 1.1 | — |

### 3.4 Catálogo e identidad visual (§9)
| ID | Funcionalidad | P | Estado | Dep. | Resp. | Criterio de aceptación | Evidencia | Ver. | Riesgo / decisión |
|---|---|---|---|---|---|---|---|---|---|
| AT-CAT-1 | Revisión y aprobación de la propuesta de rediseño (§9.2) | P0 | AUSENTE | — | Dueño | Propuesta aprobada antes de tocar UI | — | 0.9 | Requisito del dueño |
| AT-CAT-2 | Producto canónico + ofertas por tienda (aditivo, FK nula retrocompatible) | P1 | AUSENTE | AT-CAT-1 | Agente-SQL | Migración con reversión; catálogo actual idéntico con FK nula | §9.3 | 1.0 | — |
| AT-CAT-3 | Inventario demo con 10 SKU de fabricante real y número de parte **confirmado por una persona** en el catálogo oficial | P0 (FIME visual) | AUSENTE | AT-CAT-2 | Dueño+Agente-Docs | 10 filas con fuente documentada; 0 números inventados | **0 SKU aptos hoy** (§9.4) | 0.9 | No inventar números de parte |
| AT-CAT-4 | 10 fotografías exactas con licencia registrada | P0 (FIME visual) | AUSENTE | AT-CAT-3 | Dueño | Cada foto: mismo fabricante, n.º de parte y presentación; licencia guardada | seed actual usa fotos genéricas de Unsplash como pieza exacta (`supabase_schema.sql:464-478`) | 0.9 | Derechos de uso |
| AT-CAT-5 | Retirar fotos genéricas presentadas como pieza exacta y defaults engañosos (`'Universal'`, `'2015-2025'`) | P0 | INCOMPLETO | AT-CAT-10 | Agente-SQL+UI | Sin foto ⇒ «Sin foto»; sin dato ⇒ «sin dato» | L1: frontend corregido y probado (`imagenDeProducto` trata bancos de fotos genéricas como «Sin foto»; `vehiculoIndicadoPorVendedor` oculta «Universal»/«2015-2025» en catálogo, ERP e IA; importación y alta individual ya no los envían; `tests/presentacion-honesta`). **Pendiente en la base**: defaults de columna y `COALESCE` de la importación (AT-CAT-10) | 0.9 | Honestidad del catálogo · AT-CAT-10 aplicado en staging (2026-11-15): sin defaults en productos nuevos ni importación |
| AT-CAT-10 | Migración: quitar defaults `'Universal'`/`'2015-2025'` de `productos` y de la importación 20261116; fotos de vendedor con revisión previa (bucket privado `catalogo-fotos`, `producto_fotos`, permiso `revisar_catalogo`) | P1 | PROBADO (staging) · producción AUSENTE | AT-PLT-2 (producción en 20261122: falta `sesion_vigente` y la lista de permisos de 20261129/30) + autorización | Agente-SQL+UI | Columnas sin default engañoso; importación con celda vacía guarda vacío; pendientes privadas; aprobación legítima; máx. 8; datos existentes sin cambio | 2026-11-15: respaldo verificado + ensayo `ENSAYO_OK` (reversión exacta) + aplicada como `20261115013558_catalogo_fotos_20261204`; local `tests/catalogo-fotos.test.mjs` 7/7 y cadena de reversión; E2E HTTP real `staging-orquestador.sh e2e-fotos` 11/11; navegador real (ERP subida/validación/pendiente, aprobación por revisor con permiso otorgado, catálogo con foto y retiro) 12/12; fixtures 0 · `verificar` APROBADA; 0 productos históricos por revisar en staging | 1.0 | Compuerta preparada: `docs/RUNBOOKS.md` §2.1 (producción leída en solo lectura: 14 productos DEMO, 1 heredado). Pendiente: miniaturas para móvil |
| AT-CAT-6 | Búsqueda normalizada por nombre, SKU, n.º de parte y categoría | P1 | INCOMPLETO | AT-PLT-4 | Agente-UI | `BKR-6E` = `bkr6e`; busca SKU | hoy no busca SKU ni descripción (`app.js`) | 1.0 | — |
| AT-CAT-7 | Selector marca › modelo › año › motor ligado al garage | P1 | INCOMPLETO | AT-CAT-8 | Agente-UI | Cascada real; 5 marcas fijas reemplazadas | `index.html:229` | 1.0 | — |
| AT-CAT-8 | Compatibilidad verificada (`vehiculos_catalogo`, `fitment` con estado y fuente) | P1 | AUSENTE | AT-CAT-2 | Agente-SQL | «Compatible» solo con estado `verificado` y fuente; IA igual | texto libre hoy | 1.1 | Datos de fitment con licencia |
| AT-CAT-9 | Comparador de ofertas, filtros (disponibilidad, ubicación, precio, marca), tarjetas nuevas, `aria-live` | P1 | INCOMPLETO | AT-CAT-1 | Agente-UI | Lighthouse móvil accesibilidad ≥ 95, rendimiento ≥ 80; sin desborde a 320 px | comparación por `claveParte` existe (`logistics-core.js:137`) | 1.0 | Conservar identidad visual |

### 3.5 Pagos, finanzas y Delivery
| ID | Funcionalidad | P | Estado | Dep. | Resp. | Criterio de aceptación | Evidencia | Ver. | Riesgo / decisión |
|---|---|---|---|---|---|---|---|---|---|
| AT-PAY-1 | Decisión de modelo de pagos (ADR-N03/N04) | P0 (E3) | AUSENTE | Legal, Fiscal | Dueño | ADR firmado | `docs/FINANZAS_Y_PAGOS.md` | 2.0 | Ley Fintech [CONFIRMAR] |
| AT-PAY-2 | Comunicar en UI y comprobante «pago en tienda / sin pago en línea» | P0 | PROBADO (frontend) | — | Agente-UI | Texto visible en checkout y comprobante | L1: checkout explica pago directo a cada refaccionaria y que el comprobante no es CFDI; botón «Revisar y confirmar pedido» sin icono de tarjeta; mensajes «antes de confirmar el pedido»; comprobante con total por vendedor y «Pago: Pendiente · se paga directamente a cada vendedor» (`tests/comprobante`); verificado en Chromium. Comprobante de un pedido DEMO verificado en navegador con sesión real (AT-QA-2, 2026-11-14) | 0.9 | Evita confusión en demo y piloto |
| AT-PAY-3 | Proveedor de pagos en modo prueba con conciliación | P1 (E3) | INCOMPLETO | AT-PAY-1 | Agente-SQL | Webhook firmado, idempotente, conciliado | adaptador solo prueba (`_shared/pagos-core.js`), no desplegado | 2.0 | — |
| AT-PAY-4 | Parámetros económicos y tasas reales cargados | P0 (E3) | AUSENTE | Fiscal | Dueño | `comisiones_reglas` y parámetros con fuente | vacíos | 2.0 | No inventar tasas |
| AT-DLV-1 | Encender Delivery | P0 (E3) | DIFERIDO | dictamen laboral, AT-PAY-1 | Dueño | Decisión separada con B-03/B-08 resueltos | apagado por diseño | 2.0 | Marco laboral de plataformas |

### 3.6 Legal y negocio (identificados para revisión profesional; ningún agente los aprueba)
| ID | Asunto | P | Estado | Resp. | Ver. |
|---|---|---|---|---|---|
| AT-LEG-1 | Aviso de privacidad, términos y acuerdos de negocio/prestador para el piloto | P0 (E2) | BORRADOR | Legal | 1.0 |
| AT-LEG-2 | Identidad legal de AutoTech (RFC, razón social, ¿vende o intermedia?) | P0 (E2) | AUSENTE | Dueño+Legal | 1.0 |
| AT-LEG-3 | Plazos de conservación y purga (hoy no se purga) | P1 | AUSENTE | Legal | 1.0 |
| AT-LEG-4 | Transferencias a proveedores (IA, mapas, correo) declaradas en el aviso | P1 | AUSENTE | Legal | 1.0 |
| AT-LEG-5 | Fiscal: CFDI, retenciones de plataformas, IVA | P0 (E3) | AUSENTE | Fiscal | 2.0 |
| AT-LEG-6 | Marco laboral de repartidores | P0 (E3 con Delivery) | AUSENTE | Legal | 2.0 |
| AT-LEG-7 | Soporte, disputas, garantías y reclamaciones (LFPC) | P1 | BORRADOR | Dueño+Legal | 1.0 |
| AT-LEG-8 | Plan de brechas de datos y contactos | P1 | AUSENTE | Legal+Coord | 1.0 |

### 3.7 FIME y lanzamiento
| ID | Entregable | P | Estado | Dep. | Resp. | Ver. |
|---|---|---|---|---|---|---|
| AT-FIME-1 | Documento PDF (§10.1) | P0 (E1) | AUSENTE | AT-QA-1, capturas | Agente-Docs + estudiante | 0.9 |
| AT-FIME-2 | Video ≤ 5 min (§10.2) | P0 (E1) | AUSENTE | AT-QA-1 | Estudiante | 0.9 |
| AT-FIME-3 | 10 capturas auténticas (objetivo, no requisito) | P1 | AUSENTE | AT-QA-1 | Agente-QA | 0.9 |
| AT-MKT-1 | Plan de piloto Monterrey (§11) aprobado por el dueño | P1 | BORRADOR (este documento) | — | Dueño | 1.0 |
| AT-MKT-2 | Instrumentación mínima de eventos sin datos personales | P2 | AUSENTE | AT-LEG-1 | Agente-UI | 1.0 |
| AT-MKT-3 | SEO: páginas por pieza/zona, datos estructurados, sitemap | P2 | AUSENTE | dominio, AT-CAT-2 | Agente-UI | 2.0 |

---
## 4. Backlog priorizado por etapa (vista resumida)

**E1 · FIME (v0.9):** AT-QA-1, AT-CAT-1, AT-CAT-5, AT-PAY-2, AT-CAT-3 + AT-CAT-4 (si el dueño confirma piezas y
licencias; si no, el catálogo se presenta con «Sin foto» y se explica), AT-UI-6, AT-FIME-1..3.

**E2 · piloto cerrado (v1.0):** AT-PLT-2, AT-PLT-4, AT-PLT-6, AT-PLT-9, AT-SEC-1..8, AT-SEC-10, AT-SEC-12, AT-UI-1..5,
AT-UI-7, AT-UI-8, AT-UI-10, AT-CAT-2, AT-CAT-6, AT-CAT-7, AT-CAT-9, AT-LEG-1..4, AT-LEG-7, AT-LEG-8, AT-MKT-1, AT-MKT-2.

**E3 · comercial (v2.0):** AT-PAY-1, AT-PAY-3, AT-PAY-4, AT-DLV-1, AT-LEG-5, AT-LEG-6, AT-SEC-9, AT-SEC-11, AT-CAT-8,
AT-UI-9, AT-MKT-3; v1.1 recibe AT-PLT-5, AT-PLT-7, AT-PLT-8, AT-PLT-10, AT-PLT-11, AT-UI-11.

---
## 5. Matriz de roles y funciones (auditoría de código, 2026-11-14)

AutoTech es **una sola SPA** (`index.html` + `privacidad.html`) sin router: las «páginas» son modales y paneles por rol;
el control real está en RPC y RLS, no en la interfaz. **Ningún flujo tiene prueba en navegador real.**

### 5.1 Roles reales
| Rol | Fuente de verdad | Asignación |
|---|---|---|
| Anónimo | sin sesión | — |
| Cliente | `profiles.rol='cliente'` | Por defecto al registrarse; el rol no lo envía el cliente (trigger `trg_proteger_rol_perfil`) |
| Empleado / admin de negocio | `profiles.rol='empleado'` + `personal_refaccionaria` o `personal_establecimiento` con `rol_negocio` admin/empleado | Alta comercial aprobada, invitación aceptada o asignación por superadmin |
| Prestador (taller, vulcanizadora, grúa, eléctrico, mecánico móvil) | **No es rol**: `establecimientos_servicio.tipo` + `personal_establecimiento` | Alta comercial con actividades de establecimiento |
| Repartidor | Tabla `repartidores` (pendiente/aprobado/suspendido/rechazado), no `profiles.rol` | Autorregistro; aprobación por `revisar_repartidores` |
| Operador interno | `operadores_internos(permiso)`: revisar_negocios, revisar_prestadores, soporte_pedidos, disputas, supervisor_operaciones, atender_arco, revisar_repartidores, atender_conducta | Solo superadmin; nunca a sí mismo |
| Superadmin | `profiles.rol='superadmin'` | Solo SQL/seed; ninguna RPC lo concede |
| `admin_refaccionaria` | Valor aceptado por CHECK y guards | **Nunca asignado** (valor muerto) |

### 5.2 Resumen por rol (detalle archivo:línea en la auditoría de código; filas clave)
| Rol | PROBADO | INCOMPLETO | AUSENTE / DIFERIDO |
|---|---|---|---|
| Anónimo | catálogo y búsqueda, mapa y directorio, cotizador de envío/auxilio, login/registro/recuperación, asesor IA (exige sesión) | — | — |
| Cliente | carrito y checkout en servidor con destinos (E2E 5/5), historial y comprobante, cancelar sub-orden, seguimiento Delivery (E2E), direcciones, auxilio vial y chat con prestador, notificaciones en app, alta comercial, privacidad/ARCO | garage (IMPLEMENTADO sin prueba), reseñas sin verificación de compra, reembolso e incidentes (RPC sin UI) | pago en línea (DIFERIDO), correo (DIFERIDO), calificar repartidor (AUSENTE) |
| Empleado refaccionaria | ERP, inventario, importación Excel, bandeja y transiciones de pedidos (E2E), pedir repartidor (E2E), horario (lectura), comisiones (lectura), avisos | alta individual de refacción (IMPLEMENTADO) | — |
| Admin refaccionaria | horario, equipo e invitaciones, publicar/despublicar, tarifas y vínculos Delivery (E2E) | subsidios, datos fiscales, aceptación del acuerdo de refaccionarias (RPC sin UI) | cobro de comisiones (DIFERIDO) |
| Prestador | bandeja con elegibilidad (E2E), disponibilidad, ofertas, completar con código, chat, equipo y publicación | capacidades y cobertura propias (RPC sin UI) | ERP de taller (AUSENTE; ve el botón de ERP de refaccionaria), ver comisión |
| Repartidor | registro, vehículo y documentos, vínculo, disponibilidad y ofertas, recogida/GPS/entrega con código, liquidaciones sin pago (todo E2E 10/10, con Delivery encendido solo durante la prueba) | impugnaciones y cierres, reportar incidente, aceptar acuerdo y consentimiento de ubicación (RPC sin UI) | dinero real (DIFERIDO) |
| Operadores | altas comerciales con motor de reglas, supervisión de altas, ARCO, revisión de repartidores y documentos (E2E), liquidaciones (E2E) | cierres/ajustes/impugnaciones, conducta e incidentes, reembolsos, conciliación (RPC sin UI) | soporte_pedidos y disputas sin consumidor |
| Superadmin | ERP de todos los negocios, personal, permisos internos (E2E), reglas | suspender cuenta (RPC probada, sin UI), parámetros económicos, comisiones, publicar documento legal, catálogos, salud operativa, canales de notificación (RPC sin UI) | encender/apagar Delivery (solo SQL) |

### 5.3 Hallazgos de interfaz
- Sin botones sin manejador ni enlaces rotos (contratos estáticos `tests/contratos-modulos`, `tests/dom-ids`); ninguna RPC
  llamada desde el frontend falta en las migraciones.
- Selector de permisos incompleto (`index.html:1474`) y `atender_conducta` no otorgable por RPC (AT-UI-1).
- Acuerdos de negocio/repartidor sin aceptación posible (AT-UI-2).
- Personal de taller ve el ERP de refaccionaria (AT-UI-6).
- 87 funciones públicas sin consumidor en el JS (incluye helpers de RLS, cron y Edge).
- Flujos sin ninguna evidencia de interfaz: panel de repartidor, checkout con mapa, garage, alta individual, reseñas,
  Leaflet/GPS real, Storage, diálogos en móvil, recorrido completo login → rol → panel (AT-QA-1).

---
## 6. Arquitectura real

```mermaid
flowchart LR
  subgraph Navegador
    ADP["Adaptadores DOM (app, auth, cart, inventory-excel, logistics-ecosystem, repartidor, ai-agent)"]
    CORE["Núcleos puros *-core.js"]
    ADP --> CORE
  end
  subgraph Cloudflare
    W["Worker de acceso (staging/piloto)"] --> A["Assets estáticos + _headers (CSP)"]
  end
  subgraph Supabase
    AUTH[Auth]; REST["PostgREST + RPC SECURITY DEFINER"]; STO["Storage (documentos, evidencias)"]
    EF["Edge Functions: asesor-ia, documento-repartidor, enviar-notificaciones, webhook-correo"]
    PG["Postgres: public (RLS) · privado (helpers, no expuesto) · pg_cron"]
  end
  EXT["Groq / Gemini · MapTiler / Nominatim · Resend (apagado)"]
  Navegador -->|HTTPS| W
  ADP -->|JWT| AUTH
  ADP -->|from/rpc| REST --> PG
  ADP --> STO
  ADP --> EF --> PG
  EF --> EXT
  ADP --> EXT
```
- Sin `package.json` ni bundler: ~35 módulos ES en la raíz; Tailwind, supabase-js 2.45.4, SheetJS y Leaflet por CDN;
  `scripts/empaquetar.mjs` copia a `dist/` y escanea secretos.
- Backend: 38 migraciones, 24 reversiones, ~393 `SECURITY DEFINER`, 84 tablas con RLS; desplegada solo
  `documento-repartidor` en staging; pagos con adaptador solo de prueba, sin desplegar.
- Contextos: catálogo, pedidos/checkout, inventario/reservas, Delivery, finanzas (comisiones + ledger de partida doble),
  servicios/auxilio, identidad/privacidad/ARCO, alta comercial, notificaciones, legal, salud operativa, IA. Los límites
  son de convención (un solo esquema `public`); el acoplamiento más fuerte es Delivery ↔ `sub_ordenes_envio`.
- Consistencia: checkout con `FOR UPDATE` ordenado + advisory lock + idempotencia; aceptación de oferta con bloqueos e
  índices únicos parciales; ledger con constraint trigger diferido, sellado e idempotente; colas con `SKIP LOCKED`.
- Límites: catálogo descargado completo (`app.js:457`), casi sin caché (`no-cache` global), CSP con `'unsafe-inline'`
  y CDN, Nominatim no apto para volumen, sin alertas externas, respaldo automatizado solo en staging.

### 6.1 Decisiones
| CONSERVAR | MEJORAR | CAMBIAR | ELIMINAR |
|---|---|---|---|
| Postgres + RLS + RPC definer como capa de negocio; núcleos puros compartidos con Edge; frontend sin bundler (por ahora); idempotencia, locks e índices únicos; ledger de partida doble; pruebas con Postgres efímero y reversiones; Worker de acceso para el piloto | paginación del catálogo; índices medidos; caché de estáticos con hash; tipos con `checkJs`; observabilidad y alertas; respaldo de producción; documentación de arquitectura; tarifas duplicadas JS/SQL (hoy cubiertas por prueba de paridad) | CSP/CDN → CSS compilado y dependencias propias con SRI; Nominatim → proveedor con SLA antes de volumen; adaptador de pagos al integrar | `console.log` con fragmentos de clave; fallback de esquema desfasado; SQL raíz duplicados |

**No hacer sin beneficio medible:** reescritura con framework, migración a MySQL (se pierden RLS, definer, advisory locks,
`SKIP LOCKED`, constraint triggers diferidos y pg_cron), microservicios (obligarían a sagas en checkout y ledger).

### 6.2 Paradigmas y patrones realmente usados
- **Estructurado/procedural** (dominante): adaptadores DOM extensos (`cart.js`, `inventory-excel.js`,
  `logistics-ecosystem.js`) y toda la lógica de negocio en PL/pgSQL.
- **Funcional por convención**: núcleos `*-core.js` de funciones puras probadas en Node; `Object.freeze` en tablas de
  configuración; pruebas de propiedades con PRNG semillado.
- **POO (acotada y real)**: `Refaccion` (`app.js:122`, constructor y métodos de presentación), `ErrorAsesorIA extends
  Error` (`ai-agent.js:223`), `ErrorProveedor extends Error` (`proveedores.js:33`), `Comprobacion extends Error`
  (`scripts/e2e-comun.mjs:14`), dobles de DOM en pruebas (`tests/helpers/dom-dialogos.mjs`).
- **Patrones**: Adapter/Strategy (proveedores de IA, correo, pagos), cadena con respaldo (IA), Factory con cierre,
  Observer (eventos `window` y triggers de notificación), máquinas de estado en BD, idempotencia, cola con lease
  (outbox), historia inmutable, Facade por módulo. **No hay** capa Repository/DAO (97 `.from()` y 42 `.rpc()` dispersos).

---
## 7. Seguridad y bloqueos de negocio

### 7.1 Estado de controles (OWASP ASVS 5.0 por capítulo + Supabase)
«DEMOSTRADO» = una prueba o compuerta falla si el control se rompe, en su alcance; **no** significa «seguro».

| Área | Estado | Evidencia / pendiente |
|---|---|---|
| Autorización entre negocios y datos privados (RLS, membresías) | DEMOSTRADO | `rls-negocio`, `rls-erp`, `delivery-correcciones`; regresión anónima en staging · pendiente barrido sistemático de RPC (AT-SEC-5) |
| RLS en tablas, definer con `search_path=''`, grants | DEMOSTRADO por compuerta | STAGING_PLAN §7 · convertir en prueba de CI (AT-SEC-1) |
| Sesiones y suspensión (sesión vigente en pre-request y Storage, baneo finito) | DEMOSTRADO | `seguridad-documentos`, `bloqueo-auth`, E2E paso 10 · MFA y política de Auth PENDIENTES (AT-SEC-2/3) |
| Integridad de precio y pedido, doble envío, márgenes | DEMOSTRADO | `checkout-servidor`, `mov-doble-envio`, `economia-delivery`, E2E 5/5 |
| Documentos de identidad (bucket privado, Edge Function auditada) | DEMOSTRADO · PARCIAL en validación de contenido | `seguridad-documentos`, `documentos-core` · magic bytes y antivirus (AT-SEC-6) |
| XSS / CSP / SRI | PARCIAL | ~100 `innerHTML`; `'unsafe-inline'`; SRI incompleto (AT-SEC-4, AT-PLT-6) |
| Inyección SQL | PARCIAL | RPC parametrizadas; revisar todo `EXECUTE` dinámico |
| CSRF | PARCIAL | Bearer, sin cookies; documentar |
| Abuso de API | PARCIAL | límites por trigger (20261202, probados en ensayo) · Cloudflare/Auth (AT-SEC-9) |
| Asistente IA | PARCIAL | la herramienta de cobro solo prepara pre-orden; resultados con procedencia (`fuentes`), vehículo indicado sin valores por defecto, `esDemo`; foto con certeza (baja ⇒ no busca y pide datos) y validación de tipo/firma/tamaño con reducción a 1600 px (lote IA-1, 2026-11-14, sin llamadas reales); falta validación en vivo, batería adversarial y límite global (AT-SEC-7) |
| Secretos, dependencias, cadena de suministro | PARCIAL | escáner del árbol y credenciales cifradas · historial Git, SCA/SBOM, CI sin remoto (AT-SEC-8, AT-PLT-3) |
| Respaldo, incidentes, continuidad | PARCIAL | respaldos de staging verificados · producción sin PITR ni RTO (AT-SEC-12), plan de brechas (AT-LEG-8) |

**No demostrado:** pentest, revisión externa, DAST/SAST, auditoría de dependencias, carga, producción, configuración del
panel de Auth, Edge Functions distintas de `documento-repartidor`, mapeo ASVS por requisito, dispositivos reales.

### 7.2 Bloqueos de negocio (dueño: T técnico · L legal · F fiscal · N negocio)
| Bloqueo | Estado | Dueño |
|---|---|---|
| Pagos y división marketplace | PENDIENTE (modelo A para piloto) | N, T, L |
| Flujo de dinero de Delivery | PENDIENTE | N, L, F |
| Reembolsos y conciliación | PARCIAL (técnico listo, sin proveedor) | T, N, F |
| Tasas y tarifas | PENDIENTE | N, F |
| CFDI, retenciones, IVA | PENDIENTE (contador) | F |
| Marco laboral de repartidores | PENDIENTE (abogado) | L |
| Privacidad, términos, ARCO | PARCIAL (técnico listo; documentos en borrador) | L, T |
| Identidad legal | PENDIENTE | N, L |
| Soporte, disputas, garantías | PARCIAL | N, L |
| Alta y verificación de negocios reales | PARCIAL (flujo probado; criterios KYC y acuerdo sin revisar) | T, N, L |
| Inventario, precios y disponibilidad | PARCIAL (falta política) | N, T |
| Costos recurrentes, dominio, infraestructura | PENDIENTE (≈ USD 55–70/mes + IA + dominio para piloto [VERIFICAR]) | N |

---
## 8. Riesgos de operación, costos y cumplimiento
| Riesgo | Severidad | Mitigación |
|---|---|---|
| Reversiones imposibles tras uso real (incidentes, reembolsos, cierres, incidentes técnicos) | Media | Corrección hacia adelante; respaldo previo a cada migración (runbook) |
| Producción en plan gratuito: pausa por inactividad, sin PITR | Alta | Plan Pro antes del piloto (AT-SEC-12) |
| Egress por catálogo completo | Media | AT-PLT-4 |
| Costo de IA sin tope global | Media | AT-SEC-7 (tope en BD activo en staging; falta producción) |
| MapTiler gratuito no comercial; Nominatim sin volumen | Media | Plan de pago antes del piloto (AT-PLT-12); respaldo OSM solo fuera de producción |
| Fotografías sin derechos | Alta | Política de §9.5 |
| Documentos legales no revisados | Alta | AT-LEG-1 |
| Dependencia de proveedores externos para bloqueos (abogado, contador, pagos) | Alta | Iniciar contactos en paralelo al lote técnico |

---
## 9. Catálogo e identidad visual

### 9.1 Estado actual
- Catálogo en `index.html:229` y `app.js:450-747`: descarga todo y filtra en el cliente; el texto busca en nombre,
  número de parte, marca de vehículo y marca de pieza (no en SKU ni descripción); selector de vehículo con 5 marcas fijas.
- Ya existe comparación de la misma pieza entre sucursales (`logistics-core.js:137`), mapa, carrito y herramientas del
  asistente.
- **Compatibilidad**: no hay tabla de fitment; es texto libre con valores por defecto `'Universal'` y `'2015-2025'` que
  afirman compatibilidad sin dato. `garage_vehiculos` existe pero no filtra el catálogo.
- Identidad visual real: `.cyber-grid` con perspectiva 3D (`styles.css:746`), orbes, degradados naranja/cian,
  `cardFadeUp`, skeleton, modales con resorte y bloques `prefers-reduced-motion`.

### 9.2 Propuesta (pendiente de aprobación: AT-CAT-1)
- **Se conserva** la rejilla 3D, orbes, degradados y transiciones; los cambios son aditivos.
- Búsqueda tipo consola con halo degradado; selector de vehículo como «chip-garage» que se ilumina con vehículo activo; la
  rejilla acelera sutilmente al elegirlo (`--grid-speed`).
- Tarjetas: foto exacta o «Sin foto», fabricante + n.º de parte, presentación, «desde $», «N tiendas» con comparador,
  existencias y distancia, agregar y ver en mapa.
- Tres estados de compatibilidad por tarjeta: **Compatible verificado** (con fuente), **Sin verificar para tu auto**
  (texto del vendedor mostrado como tal) y **No compatible** (oculto por defecto).
- Filtros: en existencia, abierta ahora, radio, precio, fabricante, condición, categoría; chips removibles; contador
  `aria-live`.
- Móvil: menos orbes, sin `backdrop-filter` pesado, animaciones en pausa fuera de vista; con `prefers-reduced-motion`
  se mantienen los degradados sin movimiento; hoja inferior para filtros.
- IA: recibe producto canónico y vehículo; solo afirma compatibilidad verificada.

### 9.3 Producto canónico y ofertas (cambio mínimo)
`productos_canonicos` (fabricante, n.º de parte normalizado, presentación, GTIN, foto con licencia y verificación) +
`productos.producto_canonico_id` **nulable** + vista `v_ofertas_catalogo` (`security_invoker`). Con FK nula todo funciona
como hoy. Fitment en `vehiculos_catalogo` + `fitment(estado ∈ verificado/declarado_vendedor/no_compatible, fuente)`.

### 9.4 Inventario de SKU para fotografía exacta — resultado honesto
- `supabase/staging/02_negocios_ficticios.sql`: 8 productos `STG-*` de «Marca Ficticia» → **0 aptos**.
- `supabase_schema.sql:464-478` (seed base): 10 productos con fabricante real (Wagner, Brembo, NGK, Denso, KYB, LTH,
  Bosch, Delphi) pero con **números de parte internos inventados** → **0 confirmados**; solo «NGK 7092» y «LTH L-47-600»
  parecen identificadores del fabricante y deben confirmarse en el catálogo oficial.
- Ese seed muestra **fotos genéricas de Unsplash como si fueran la pieza exacta**: viola la regla y se retira (AT-CAT-5).
- **No se alcanzan 10 SKU aptos con los datos actuales.** Plan (AT-CAT-3): reemplazar el inventario demo por piezas de
  marca real (p. ej. bujía NGK BKR6E en caja de 4 y pieza, la misma pieza en dos tiendas para probar el comparador,
  batería LTH L-47-600, aceite, filtro, amortiguador, sensor, rótula, banda) con el número de parte **confirmado por una
  persona** en la página oficial del fabricante antes de cargarlo. Hasta confirmar: número de parte vacío y «Sin foto».

### 9.5 Política de fotografías
- Solo fotos propias, media kits del fabricante con permiso para marketplaces o feeds de distribuidor autorizados; sin
  hotlink ni scraping. Licencia registrada por imagen (tipo, fuente, fecha, contacto); sin licencia no hay foto.
- Foto solo si el producto canónico está verificado y la foto corresponde al mismo fabricante, n.º de parte y
  presentación. Nunca una imagen genérica como pieza exacta.
- AVIF + WebP con respaldo JPEG, 1:1, tarjeta ≤ 120 KB (400 px), detalle ≤ 300 KB (800 px), `loading=lazy`,
  `width/height`. Bucket `catalogo-fotos` de solo lectura pública, escritura solo administración.
- Texto alternativo: «{Fabricante} {n.º de parte} {nombre}, {presentación}».

### 9.6 Lotes de implementación del catálogo
1. Esquema (migración aditiva con reversión) · 2. Datos (importación con columnas opcionales; inventario demo verificado)
· 3. UI (conserva identidad; criterios de AT-CAT-9) · 4. Pruebas (normalización, canónico, fitment, política de
imagen, RLS, accesibilidad, empaquetado). Ningún lote empieza sin AT-CAT-1.

---
## 10. Entrega académica FIME (plan; la producción final empieza cuando AT-QA-1 esté aprobado)

### 10.1 Documento PDF
- Portada UANL/FIME con marcadores: universidad, facultad, materia (Laboratorio de Programación Orientada a Objetos),
  grupo, docente, estudiante, matrícula, ciudad y fecha; escudos solo con uso autorizado.
- Formato: títulos Arial 14 negritas; texto Arial 12 justificado, interlineado 1.5; bibliografía APA 7.
- Secciones: introducción; objetivos; problemática; justificación; arquitectura y tecnologías (§6); **programación
  estructurada y POO realmente utilizadas** (§6.2, con archivo:línea; sin afirmar una arquitectura POO completa);
  base de datos (modelo, migraciones, RLS); roles y funciones (§5); seguridad (§7.1, incluido lo no demostrado);
  pruebas (solo resultados ejecutados ese día); capturas; conclusiones con limitaciones reales; referencias.
- Herramienta: Word/LibreOffice → PDF (skill `docx` para el formato exacto y `pdf` para revisión).

### 10.2 Capturas (objetivo de ~10, no requisito)
Catálogo con banner DEMO · comparación entre sucursales · login con validaciones · carrito y checkout con desglose ·
mapa · asesor IA con consulta real · bandeja de pedidos del negocio · importación Excel · tabla en Supabase con RLS
(sin URL ni claves) · terminal con `scripts/verificar.sh` en verde. Prohibido capturar flujos no implementados.

### 10.3 Video (≤ 5:00, sin narración, música con licencia o silencio)
0:00 título · 0:15 login · 0:45 catálogo y comparación · 1:30 ubicación y mapa · 2:00 carrito y checkout sin pago ·
2:30 asistente IA · 3:10 roles (negocio, superadmin) · 3:50 base de datos y RLS · 4:20 pruebas · 4:45 cierre con
rótulo «Piloto; Delivery y pagos reales no activados». Sin simular pedidos, pagos ni funciones inexistentes.

### 10.4 Condiciones para producir
Mismo entorno y fecha para todo; catálogo, login, checkout de prueba, IA (o «no configurado»), ERP e importación
verificados; cuentas de prueba por rol con datos DEMO; vista de BD con claves ocultas; suite ejecutada ese día; commit
congelado; revisión móvil si se muestra móvil; licencias de música revisadas.

---
## 11. Lanzamiento inicial en Monterrey (plan; nada se activa ni se publica)

### 11.1 Piloto cerrado
5–6 refaccionarias y 3–4 talleres o vulcanizadoras reales y verificados en 1–2 zonas contiguas; grúas fuera del
primer piloto; acceso con puerta; sin pagos (modelo A); Delivery fuera de v1; 6–8 semanas [por estimar].

### 11.2 Propuesta de valor y captación
- Cliente: «encuentra la pieza correcta cerca de ti y sabe cuánto cuesta en total antes de salir».
- Refaccionaria: visibilidad local, inventario por Excel, bandeja con reservas que se liberan solas, comisión solo al
  cerrar entrega.
- Taller: solicitudes por categoría y cobertura, cotización por distancia, código de cierre.
- Captación de negocios: lista de 20–30 prospectos, visita y alta asistida, carga de inventario real, acuerdo revisado
  por abogado (bloqueante), comisión en cero o diferida.
- Captación de clientes: invitación desde los propios negocios (QR en mostrador), comunidad FIME-UANL, grupos locales.
- SEO: hoy no funciona (SPA sin páginas por pieza, sin sitemap ni datos estructurados); entra al abrir al público (AT-MKT-3).
- Redes y alianzas: cuentas por crear; sin reseñas ni cifras ficticias.

### 11.3 Indicadores y criterios de ampliación
- Eventos a instrumentar (sin datos personales): visita, registro, ubicación confirmada, búsqueda, producto visto,
  comparación, carrito, checkout, pedido creado/confirmado/vencido/entregado, solicitudes de servicio, cancelaciones,
  recompra a 30/60/90 días.
- Economía unitaria: existen IVA, tarifas de envío y fórmula de Delivery; faltan ticket, comisión, CAC, soporte y costos
  de Delivery → **no se puede afirmar rentabilidad** hasta tener datos del piloto.
- Presupuesto tecnológico del piloto ≈ USD 55–70/mes + IA + dominio [VERIFICAR]; el operativo (abogado, contador, campo,
  soporte) está por estimar y probablemente es mayor.
- Ampliar solo si durante ≥ 4 semanas: 0 incidentes de seguridad abiertos; ≥ 80 % de negocios con inventario al día y
  reservas atendidas; reservas vencidas ≤ umbral; recompra medida; contribución por pedido ≥ 0 con parámetros reales;
  documentos legales vigentes; capacidad y respaldo probados; móvil probado.

---
## 12. Herramientas, skills y agentes

### 12.1 Disponibles en esta instalación de Claude Code
- **Skills útiles para AutoTech**: `supabase` y `supabase-postgres-best-practices` (migraciones, RLS), `frontend-design`
  (rediseño del catálogo conservando identidad), `anthropic-skills:docx` y `pdf` (documento FIME con formato exacto),
  `anthropic-skills:built-in-browser` (evidencia en navegador real y capturas), `dataviz` (gráficas del documento),
  `security-review` y `code-review` (revisión de lotes), `simplify`, `update-config` (permisos), `run`.
- **Conectores**: Supabase MCP (staging y producción: alto privilegio; solo el coordinador y solo staging salvo
  autorización), navegador integrado, Claude in Chrome, terminal, visualizador, tareas programadas, conector de documentos.
  `context7` y el plugin `supabase` requieren autorización (`/mcp`) y no se usaron.
- **Agentes**: `general-purpose`, `Explore` (búsquedas), `Plan`; Codex CLI según el protocolo del proyecto.
- **Usados en este ciclo**: `update-config`, `supabase-postgres-best-practices`, Supabase MCP, 8 subagentes de solo lectura
  (3 de migraciones, 5 de roadmap); no se instaló nada.
- **Duplicados o innecesarios**: Claude in Chrome duplica al navegador integrado (usar el integrado salvo sesión del
  usuario); `duende-skills` (.NET/IdentityServer) no aplica; `computer-use` y conector de documentos no hacen falta para
  el PDF con formato exigido.

### 12.2 Especialidades de agente
| Agente | Alcance | Restricción |
|---|---|---|
| Coord | integración, compuertas de staging, commits | único que modifica staging |
| Agente-SQL | migraciones con reversión y pruebas Postgres | sin acceso remoto |
| Agente-UI | frontend en worktree propio | sin tocar SQL |
| Agente-QA | Playwright, barridos de seguridad, pruebas | una suite completa a la vez |
| Agente-Docs | documento FIME, documentación | sin afirmar funciones no verificadas |

---
## 13. Próximos lotes (agrupados para minimizar llamadas, agentes y pruebas repetidas)

| Lote | Contenido | Agentes en paralelo | Pruebas | Cierre |
|---|---|---|---|---|
| **L1 · Demo FIME** | AT-QA-1 (guion + Playwright camino feliz), AT-PAY-2, AT-UI-6, AT-CAT-5 | QA (navegador) ‖ UI (textos y botón ERP) ‖ SQL (defaults y fotos genéricas del seed) | focalizadas + una completa al final | E1 parcial; capturas |
| **L2 · Catálogo** (tras AT-CAT-1) | AT-CAT-2, AT-CAT-3/4 (con piezas confirmadas por el dueño), AT-CAT-6, AT-CAT-9 | SQL (esquema) → UI (tarjetas, filtros) | catálogo + empaquetado + accesibilidad | E1 completo visualmente |
| **L3 · Operación mínima del piloto** | AT-UI-1..5, AT-UI-7, AT-UI-8, AT-UI-10 | SQL ‖ UI por pantalla (worktrees separados) | focalizadas + E2E en staging | E2 funcional |
| **L4 · Endurecimiento** | AT-SEC-1, 4–8, 10; AT-PLT-6, AT-PLT-9 | QA (barridos) ‖ UI (CSP/SRI) | completa | E2 seguridad técnica |
| **L5 · Producción del piloto** (con autorización) | AT-PLT-2, AT-SEC-2/3/12, dominio, correo | solo Coord | compuertas por migración | E2 |
| **Paralelo no técnico** | AT-LEG-1..8, AT-PAY-1/4, AT-MKT-1 | Dueño con Legal/Fiscal | — | E2/E3 |

Regla: una compuerta local completa por lote integrado (no por cambio); cambios solo de documentación no la requieren.

---
## 14. Registro de cambios del roadmap
| Versión | Fecha | Cambio |
|---|---|---|
| R-1 | 2026-11-14 | Creación: consolida PLAN_CIERRE, READINESS, PILOTO_PENDIENTES, RIESGOS y la auditoría por rol, arquitectura, seguridad, catálogo, lanzamiento y FIME. Bloque 20261130–20261202 cerrado en staging. |
| R-2 | 2026-11-14 | Lote L1 (parcial): AT-PAY-2 probado en frontend; AT-CAT-5 e AT-QA-1 avanzan a INCOMPLETO con evidencia; nuevas filas por control de cambios: CC-20261114-1 → AT-QA-2 (cuentas temporales de navegador), CC-20261114-2 → AT-CAT-10 (migración de defaults). Corregido el solapamiento del botón cerrar sobre los avisos legales en los modales de login y checkout. |

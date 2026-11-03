# AutoTech

Marketplace automotriz basado en ubicación (área metropolitana de Monterrey): refacciones con vendedor, distancia y costo de envío; directorio de talleres, vulcanizadoras y grúas; auxilio vial cotizado por distancia; ERP de inventario por Excel y un Agente IA que opera el catálogo y el carrito.

Flujo central: **necesito resolver algo de mi auto → AutoTech sabe dónde estoy (y de dónde salió esa ubicación) → muestra opciones cercanas con disponibilidad, distancia y precio total → elijo recoger, envío o envío a taller.**

## Stack

- HTML + CSS + JavaScript (módulos ES nativos, sin build). Tailwind por CDN.
- Supabase: Postgres + Auth + RLS + Edge Function `asesor-ia` (proxy a Gemini).
- Leaflet 1.9.4 + teselas raster de MapTiler.
- SheetJS para importar inventario desde Excel.
- Node ≥ 22 solo para pruebas (`node:test`, sin dependencias).

## Ejecutar

Es un sitio estático: sirve la raíz por HTTP (los módulos ES no cargan con `file://`).

```bash
python3 -m http.server 5501 --bind 127.0.0.1
```

Abre http://127.0.0.1:5501. También funciona Live Server en el puerto 5501. La geolocalización requiere contexto seguro: `localhost`/`127.0.0.1` o HTTPS.

## Configuración

| Qué | Dónde | Público |
|---|---|---|
| URL y clave `anon` de Supabase | `app.js` (`SUPABASE_URL`, `SUPABASE_ANON_KEY`) | Sí; la seguridad real es RLS |
| Clave de MapTiler | `config-publica.js` (`CONFIG_MAPAS`) | Sí; restríngela por origen en el panel de MapTiler |
| Datos comerciales (garantía, contacto, legales) | `config-publica.js` (`CONFIG_NEGOCIO`) | Sí; `null` = "pendiente", nunca se inventan |
| Clave de Gemini | Secret de Supabase `GEMINI_API_KEY` | **No.** Nunca en el repositorio ni en el navegador |

Agente IA: la Edge Function `asesor-ia` ya está desplegada (exige sesión y solo acepta los orígenes de `ORIGENES_PERMITIDOS`; por defecto `http://127.0.0.1:5501` y `http://localhost:5501`). Falta configurar la clave, nueva y nunca en el repositorio:

```bash
supabase secrets set GEMINI_API_KEY=<clave nueva>
```

```bash
supabase secrets set ORIGENES_PERMITIDOS=https://tu-dominio,http://127.0.0.1:5501
```

## Pruebas

```bash
node --test tests/
```

`tests/index.js` carga todos los `tests/*.test.mjs` (un archivo que no carga cuenta como prueba fallida). Las pruebas cubren el núcleo logístico (distancias, tarifas, ubicación, carrito multidestino), adaptadores DOM con dobles, contratos entre módulos, IDs del DOM, sintaxis de módulos e invariantes de seguridad (`tests/seguridad-regresion.test.mjs`).

`tests/checkout-servidor.test.mjs` levanta un **PostgreSQL efímero** (initdb + pg_ctl en un directorio temporal, puerto libre de 127.0.0.1), aplica `tests/sql/esquema-base.sql` y las migraciones reales, y ejecuta las RPC de checkout como `anon` / `authenticated`, incluidas compras concurrentes. Necesita los binarios de PostgreSQL (`initdb`, `pg_ctl`, `psql`): los busca en `AUTOTECH_PG_BIN`, `/usr/lib/postgresql/<versión>/bin` o el `PATH`. Sin ellos esas pruebas aparecen como **omitidas**, nunca como aprobadas.

```bash
sudo apt install postgresql
```

## Base de datos

- `supabase_schema.sql`: esquema base.
- `supabase_fase4_migration.sql`, `supabase_fase6_migration.sql`: migraciones históricas (aplicadas solo parcialmente en la base en vivo; ver auditoría).
- `supabase/migrations/20261102_endurecimiento_rls.sql`: endurecimiento RLS vigente. Idempotente; no toca filas.
- `supabase/migrations/20261103_checkout_servidor.sql`: checkout en servidor (`checkout_cotizar`, `checkout_crear_pedido`), pedidos de solo lectura para el navegador. Idempotente.
- `supabase/migrations/20261103_pg_trgm_fuera_de_public.sql`: mueve `pg_trgm` al esquema `extensions`.
- `supabase/migrations/20261103_rls_rendimiento.sql`: políticas con `(SELECT auth.uid())` e índices de claves foráneas.

Las cuatro están aplicadas en el proyecto `uiizllxjrsstefjesmny`. Las dos primeras se prueban sobre `tests/sql/esquema-base.sql` (réplica del esquema en vivo); las dos últimas solo se verificaron en vivo (advisors y lectura del catálogo), porque la réplica no incluye esas tablas. Ninguna está probada sobre `supabase_schema.sql` + las migraciones históricas: el esquema en vivo difiere de esos archivos (se aplicaron parcialmente a mano).

## Documentación

- [ARQUITECTURA_AUTOTECH.md](ARQUITECTURA_AUTOTECH.md): módulos, estado, eventos, dominio y dónde agregar funciones.
- [AUDITORIA_AUTOTECH.md](AUDITORIA_AUTOTECH.md): hallazgos, correcciones y plan priorizado.
- [PLAN_MAESTRO_AUTOTECH.md](PLAN_MAESTRO_AUTOTECH.md): historial de fases 1–6.

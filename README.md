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

Despliegue del agente IA:

```bash
supabase secrets set GEMINI_API_KEY=<clave>
supabase functions deploy asesor-ia
```

## Pruebas

```bash
node --test tests/
```

`tests/index.js` carga todos los `tests/*.test.mjs`. Las pruebas cubren el núcleo logístico (distancias, tarifas, ubicación, carrito multidestino), adaptadores DOM con dobles, contratos entre módulos, IDs del DOM, sintaxis de módulos e invariantes de seguridad (`tests/seguridad-regresion.test.mjs`).

## Base de datos

- `supabase_schema.sql`: esquema base.
- `supabase_fase4_migration.sql`, `supabase_fase6_migration.sql`: migraciones históricas (aplicadas solo parcialmente en la base en vivo; ver auditoría).
- `supabase/migrations/20261102_endurecimiento_rls.sql`: endurecimiento RLS vigente. Idempotente; no toca filas.

## Documentación

- [ARQUITECTURA_AUTOTECH.md](ARQUITECTURA_AUTOTECH.md): módulos, estado, eventos, dominio y dónde agregar funciones.
- [AUDITORIA_AUTOTECH.md](AUDITORIA_AUTOTECH.md): hallazgos, correcciones y plan priorizado.
- [PLAN_MAESTRO_AUTOTECH.md](PLAN_MAESTRO_AUTOTECH.md): historial de fases 1–6.

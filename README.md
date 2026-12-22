# AutoTech Pro

Plataforma web de autopartes: catálogo con stock en vivo, carrito con validación de inventario en tiempo real, perfiles por rol, ERP de inventario con importación masiva desde Excel, logística de pedidos multi-destino y asesor con IA.

## Qué hace

- **Catálogo en vivo** desde PostgreSQL (Supabase): búsqueda, filtros por vehículo/categoría/precio y estado de stock en tiempo real, con reintentos automáticos y datos de respaldo si la red falla.
- **Carrito persistente** (localStorage, expira a los 7 días) que valida el stock real en base de datos antes de agregar, cambiar cantidades y confirmar la compra; si el inventario cambió, ajusta cantidades y pide confirmación.
- **Perfiles por rol** con Supabase Auth: cliente, empleado, admin de refaccionaria, taller afiliado y superadmin, con sincronización automática de perfil al iniciar sesión.
- **Mi Garage y ubicaciones**: vehículos guardados del cliente y detección/gestión de ubicación para compatibilidad y entregas.
- **ERP de inventario**: importación masiva de productos desde Excel, esquema SQL con Row Level Security (RLS), índices de búsqueda (incluido `pg_trgm` para búsqueda difusa por nombre) y triggers que mantienen sincronizadas las columnas del catálogo y del ERP.
- **Logística y ecosistema**: pedidos multi-destino y red de servicios (talleres y auxilio vial) en los módulos `logistics-core.js` y `logistics-ecosystem.js`.
- **Asesor con IA**: función serverless en Supabase (`supabase/functions/asesor-ia`) que consulta Google Gemini con la clave guardada como secreto del servidor, nunca en el repositorio.

## Arquitectura

Frontend modular en JavaScript sin framework, un módulo por responsabilidad:

| Módulo | Responsabilidad |
|---|---|
| `app.js` | Catálogo, filtros y conexión a Supabase |
| `auth.js` | Autenticación y perfiles por rol |
| `cart.js` | Carrito persistente y checkout con validación de stock |
| `customer-profile.js` | Perfil del cliente, pedidos y Mi Garage |
| `inventory-excel.js` | Importación masiva de inventario desde Excel |
| `logistics-core.js` / `logistics-ecosystem.js` | Pedidos, destinos y ecosistema de servicios |
| `ui-motion.js` | Animaciones e interacción de la interfaz |
| `supabase_schema.sql` / `supabase_fase4_migration.sql` | Esquema PostgreSQL, RLS, índices y triggers |
| `supabase/functions/asesor-ia/` | Edge Function del asesor con IA (Gemini) |

## Stack

- HTML, CSS y JavaScript modular (ES modules).
- PostgreSQL vía Supabase: base de datos, Auth, RLS y Edge Functions (Deno/TypeScript).
- Google Gemini API para el asesor.
- Pruebas automatizadas con el runner nativo de Node (`tests/*.test.mjs`): carrito, contratos entre módulos, ubicación, pedidos y sintaxis.

## Cómo correrlo

```bash
python3 -m http.server 8000
```

y abre `http://localhost:8000`. Requiere un proyecto de Supabase con el esquema de `supabase_schema.sql` (y la migración de fase 4) aplicado; la configuración pública del cliente va en `config-publica.js` y los secretos (como `GEMINI_API_KEY`) se configuran en Supabase, nunca en el código.

Pruebas:

```bash
node tests/index.js
```

## Estado

Fases 1 a 4 implementadas (catálogo/carrito, perfiles y garage, ERP con Excel, logística y ecosistema) con suite de pruebas. Documentación de arquitectura y negocio en `PLAN_MAESTRO_AUTOTECH.md` y especificaciones por fase en `.kiro/specs/`.

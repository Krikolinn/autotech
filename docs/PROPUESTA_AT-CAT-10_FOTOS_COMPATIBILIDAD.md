# AT-CAT-10 · fotos de vendedor y compatibilidad

> **Estado (2026-11-15):** aplicada en STAGING como `supabase/migrations/20261204_catalogo_fotos.sql` (reversión:
> `supabase/operaciones/reversion_catalogo_fotos_20261204.sql`). Producción **no** autorizada. El diseño aplicado
> sustituye al borrador de abajo en dos puntos: bucket **privado** (las fotos pendientes nunca son públicas; el
> catálogo usa URL firmadas solo de aprobadas) y **revisión previa** con el permiso interno `revisar_catalogo`.

## Qué resuelve
| Problema actual | Cambio |
|---|---|
| `productos.marca_vehiculo` NOT NULL DEFAULT `'Universal'`; `anos_compatible`/`modelo_ano` DEFAULT `'2015-2025'`; la importación 20261116 rellena celdas vacías con esos valores | Sin defaults; `marca_vehiculo` admite vacío; la importación guarda vacío. Datos existentes sin reescribir (la UI y el asesor ya ignoran los heredados) |
| Sin fotos auténticas: todo producto muestra «Sin foto» | Bucket **privado** `catalogo-fotos` (≤ 1 MB, WebP/JPEG/PNG; lectura solo de aprobadas por URL firmada) y tabla `producto_fotos` con origen, fuente, estado y revisión |
| No hay forma de saber de dónde viene una foto | `origen` ∈ propia · fabricante_con_permiso · distribuidor_autorizado; `fuente` obligatoria salvo foto propia (§9.5) |

## Reglas de acceso (RLS)
- Leer: cualquiera, solo fotos `aprobada` (columnas mínimas); pendientes y rechazadas solo el negocio dueño y quien revisa.
- Subir/retirar: personal activo del negocio dueño del producto (`privado.puede_editar_fotos_producto`), ruta
  `{refaccionaria_id}/{producto_id}/{uuid}.ext` validada contra el producto real. Sin UPDATE en Storage.
- Cada alta y retiro, auditado.

## Interfaz (lote posterior, sin rediseño mayor)
- ERP → producto: «Agregar foto» con validación en el navegador (tipo, firma, ≤ 1 MB tras reducir a 1200 px WebP,
  reutilizando `validarImagenAsesor`/`dimensionesReducidas`), elección de origen y fuente.
- Tarjeta: foto del vendedor con rótulo «Foto del vendedor»; sin foto se mantiene el estado actual «Sin foto».
- El asesor IA recibe `tieneFotoVendedor`; nunca describe una foto ilustrativa como el producto exacto.

## Compatibilidad verificada (AT-CAT-8, después)
Tabla `compatibilidades(producto_id, marca, modelo, anio_desde, anio_hasta, motor, fuente ∈ vendedor·fabricante·verificada_autotech)`;
«Compatible» solo con `verificada_autotech` o `fabricante`; el asesor seguiría citando la fuente.

## Decisiones del dueño
1. Autorizar el ensayo en staging (respaldo + ensayo + aplicar con el orquestador).
2. Fotos del vendedor publicadas al instante con retiro por reporte, o moderación previa (`estado` inicial `pendiente`).
3. Límite de fotos por producto (propuesto: 8) y de almacenamiento por negocio.

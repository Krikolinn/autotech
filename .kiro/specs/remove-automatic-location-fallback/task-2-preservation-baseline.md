# Tarea 2 — Línea base de preservación previa al arreglo

## Estado

**PASS** sobre el código actual sin corregir.

- Propiedad: **Property 2: Preservation — [coordenadas simuladas] Orígenes explícitos y flujos independientes de ubicación**.
- Semilla determinista: `0x2a11ce`.
- Casos generados con `paraTodo`: `120`.
- Ejemplos focalizados adicionales: `2`.
- Resultado total: `3` pruebas aprobadas, `0` fallidas.
- Archivo: `tests/ubicacion-preservacion.test.mjs`.

## Comando focalizado

```text
node --test tests/ubicacion-preservacion.test.mjs
```

## Salida de línea base

```text
✔ [coordenadas simuladas] Property 2: Preservation — orígenes explícitos y flujos independientes de ubicación
✔ [coordenadas simuladas] ejemplo de borde: GPS vigente y dirección explícita conservan el punto; recoger cobra $0
✔ [coordenadas simuladas] ejemplo: MapTiler, coordenadas comerciales, sesión y concurrencia permanecen aislados
ℹ tests 3
ℹ suites 0
ℹ pass 3
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

Las duraciones se omitieron porque varían entre ejecuciones y no forman parte de la conducta preservada.

## Conducta válida fijada

Todas las entradas generadas declaran `isBugCondition: false` y toda coordenada, fixture, nombre de prueba y reporte automatizado se identifica como **`[coordenadas simuladas]`**.

1. Un GPS válido y vigente conserva exactamente su latitud, longitud, fuente `gps` y motivo nulo.
2. Cada modo explícito `dir:{id}` conserva exclusivamente la fila seleccionada, sus coordenadas, alias y fuente `direccion`.
3. El catálogo conserva identidad de producto, clave de parte, precio público, stock actual, refaccionaria y vendedor al cambiar entre orígenes explícitos válidos.
4. Recoger conserva costo de envío `$0` tanto en las ofertas como en las subórdenes y el resumen de un pedido de recogida.
5. `normalizarSucursal` y `normalizarEstablecimiento` conservan las coordenadas comerciales y la identidad de cada entidad para mapa/directorio.
6. La configuración y el diagnóstico de MapTiler permanecen iguales con independencia del origen explícito; un estado de teselas fallido no cambia ese origen.
7. La revalidación conserva una dirección de la sesión actual, refresca sus coordenadas y elimina latitud/longitud de una dirección que no pertenece a la lista de la sesión vigente, sin mutar la entrada.
8. El gestor de concurrencia mantiene vigente solo la última solicitud y `invalidar()` descarta cualquier resultado anterior.

## Conductas defectuosas excluidas deliberadamente

Esta línea base **no** afirma ni captura como preservación:

- Monterrey Centro como origen del cliente;
- una dirección activa o reciente no elegida;
- `ref` como modo válido;
- la pérdida actual de `precisionM` (el fixture GPS puede incluirla, pero Property 2 no observa su ausencia ni su valor todavía);
- distancias, envíos o ETA calculados desde un respaldo;
- borradores manuales activados sin confirmación;
- ningún otro fallback automático.

## Límites de ejecución

- No se modificó la implementación del bugfix.
- No se ejecutaron migraciones.
- No se modificaron archivos SQL.
- No se realizaron lecturas ni escrituras de red contra Supabase; la prueba usa únicamente contratos puros y datos locales simulados.
- Esta evidencia es automatizada y no constituye una `detección real` del navegador.

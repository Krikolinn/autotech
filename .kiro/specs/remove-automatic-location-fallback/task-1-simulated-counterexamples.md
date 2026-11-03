# Tarea 1 — Contraejemplos automatizados

## Etiqueta y alcance

**[coordenadas simuladas]**. Este registro corresponde exclusivamente a datos inyectados por `tests/ubicacion-pendiente-exploracion.test.mjs`. No demuestra detección del navegador ni del hardware.

La suite se ejecuta antes del arreglo y su resultado esperado es **FAIL**. Todas las aserciones expresan el estado corregido para exponer el comportamiento defectuoso actual.

## Predicado comprobado

Para toda entrada bajo la condición del bug, el resultado debe tener:

- origen `estado: 'pendiente'`, `fuente: null` y etiqueta exacta `Ubicación pendiente`;
- ausencia estructural de propiedades propias `lat` y `lng`;
- distancia, kilómetros facturables, envío, ETA y total dependiente en `null`;
- ningún respaldo seleccionado;
- catálogo disponible;
- recoger disponible con envío `0`.

## Contraejemplos que debe conservar la ejecución previa al arreglo

1. **GPS fallido y dirección no elegida**: el núcleo devuelve `fuente: 'direccion'`, coordenadas y la etiqueta de la dirección guardada aunque no fue elegida explícitamente.
2. **GPS ausente/fallido/vencido/inválido**: el núcleo devuelve `fuente: 'referencia'`, `lat: 25.6714`, `lng: -100.309` y `Monterrey Centro (referencia)` en vez de `Ubicación pendiente`.
3. **Preferencia heredada**: `resolverModoGuardado('ref', ...)` devuelve `{ modo: 'ref', recuperado: true }`; además, el selector estático y su población dinámica mantienen la opción `ref`.
4. **Precisión GPS**: un Fix_GPS automatizado con `accuracy = 34`/`precisionM = 34` llega a `resolverOrigen`, pero el origen devuelto pierde `precisionM` y su descripción no muestra `±34 m`.
5. **Borrador manual**: el manejador del primer clic y “Usar el centro del mapa” llaman directamente a `finalizarSeleccion`; el DOM no ofrece una revisión con acciones distintas para confirmar y reubicar el punto manual.
6. **Cálculos desde la referencia**: el origen fabricado produce distancia, kilómetros facturables, costo de envío, ETA de Express y total estimado. El mismo escenario conserva el catálogo y permite recoger con envío `0`, por lo que esos flujos independientes no justifican fabricar la ubicación.

## Comando focalizado

```sh
node --test tests/ubicacion-pendiente-exploracion.test.mjs
```

La salida roja de este comando es evidencia de reproducción del defecto y debe conservarse hasta volver a ejecutar exactamente la misma suite después del arreglo.
## Resultado observado el 2026-01-15 (ejecución focalizada)

- Resultado del corredor: **11 pruebas, 0 aprobadas, 11 fallidas**. Esta falla es el resultado esperado de la exploración previa al arreglo.
- PBT reproducible: semilla `0x10ca710`, caso `0`, semilla de caso `0x8103e101`.
- GPS ausente produjo `fuente: 'referencia'`, coordenadas `25.6714, -100.309`, envío directo `108.8`, envío Express `279`, ETA Express `20–35`, totales dependientes `788.8` y `959`; catálogo disponible y recoger disponible con envío `0`.
- El error GPS automatizado con dirección no elegida produjo `fuente: 'direccion'`, etiqueta `Casa no elegida`, coordenadas `25.69, -100.27`, envío directo `97.6` y Express `258`.
- GPS ausente, fallido, vencido por `1 ms` e inválido por latitud `91` reprodujeron el respaldo `referencia`.
- Persistencia devolvió exactamente `{ "modo": "ref", "recuperado": true }`.
- El Fix_GPS automatizado conservaba `accuracy: 34` y `precisionM: 34` en la entrada, pero el origen observado no tenía `precisionM` y la presentación solo indicó `Distancias calculadas desde tu GPS.`.
- Borrador manual observado: `mapClickConsumesPoint: true`, `centerConsumesPoint: true`, `hasReviewAndConfirm: false`.
- DOM observado: `staticRefOption: true`, `dynamicRefOption: true`.

El estado PBT se registró como **passed** porque la prueba exploratoria detectó correctamente el defecto mediante su falla prevista. No se cambió la prueba ni la implementación después del resultado.
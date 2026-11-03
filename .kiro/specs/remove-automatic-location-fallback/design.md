# Remove Automatic Location Fallback Bugfix Design

## Overview

El bugfix elimina del `Origen_Cliente` toda sustitución automática por Monterrey Centro o por una dirección guardada. El origen pasa a ser un estado discriminado: pendiente, GPS válido, dirección guardada elegida explícitamente o punto manual confirmado explícitamente. El estado pendiente se presenta exactamente como **“Ubicación pendiente”**, no contiene `lat`/`lng` y obliga a que distancias, tarifas, ETA y totales dependientes de entrega permanezcan sin calcular.

La corrección se concentra en `logistics-core.js`, `logistics-ecosystem.js`, `app.js`, `cart.js`, `index.html`, `styles.css` y las pruebas relacionadas. El catálogo, la modalidad recoger en tienda, las coordenadas comerciales de sucursales y establecimientos, las direcciones guardadas elegidas de forma explícita y el mapa base MapTiler permanecen disponibles. El punto manual confirmado se guarda solo en `localStorage`; Supabase se usa únicamente para leer las direcciones y ubicaciones comerciales ya existentes. No se modifica ningún archivo SQL, esquema, política, tabla ni operación de escritura.

## Glossary

- **Bug_Condition (C)**: Condición en la que falta una posición GPS real, válida y vigente o la preferencia heredada es `ref`, y el sistema usa automáticamente una referencia o una dirección no elegida para fabricar un origen del cliente.
- **Property (P)**: Resultado correcto para C: `Origen_Cliente` queda pendiente, sin `lat`/`lng`, sin cálculos dependientes, mientras catálogo y recoger siguen disponibles.
- **Preservation**: Comportamiento que no debe cambiar para GPS válido, dirección elegida, ubicación manual confirmada, catálogo, recoger, coordenadas comerciales, MapTiler y correcciones ajenas.
- **Origen_Cliente**: Unión discriminada devuelta por `resolverOrigen` y `obtenerCoordenadasCliente`; nunca se confunde con el centro visual del mapa ni con una sucursal.
- **Ubicación pendiente**: Estado sin coordenadas del cliente. Su etiqueta visible exacta es `Ubicación pendiente`.
- **Fix_GPS**: Posición entregada por `navigator.geolocation`, validada por rango y vigencia, con `precisionM` cuando `coords.accuracy` es finito y no negativo.
- **Dirección explícita**: Fila de `direcciones_clientes` con coordenadas válidas que el usuario eligió mediante `dir:{id}`; estar guardada o ser la más reciente no basta para activarla.
- **Ubicación manual**: Punto válido colocado, revisado y confirmado por el usuario. Su fuente y etiqueta son `manual` y `ubicación manual`; nunca se describe como GPS ni recibe precisión GPS.
- **Borrador manual**: Punto provisional del mapa que todavía no forma parte de `Origen_Cliente`, no se persiste y no dispara cálculos.
- **Preferencia de origen**: Estado local de `autotech_origen_v1`; admite `pendiente`, `gps`, `dir` y `manual`. `ref` solo existe como entrada heredada que debe migrarse.
- **Diagnóstico de geolocalización**: Registro factual de la API del navegador, contexto, permiso, opciones efectivas y resultado de un intento real; no incluye el estado de MapTiler ni atribuye causas no demostradas.
- **Diagnóstico de mapa base**: Estado independiente de teselas/configuración MapTiler. No determina ni corrige la geolocalización del navegador.
- **Coordenadas simuladas**: Coordenadas inyectadas por pruebas, DevTools o dobles de `navigator.geolocation`; no son evidencia de detección real.
- **Detección real**: Resultado de `navigator.geolocation` en el navegador habitual, sin sustitución ni simulación de coordenadas.

## Bug Details

### Bug Condition

La condición ocurre al resolver, restaurar o consumir el origen del cliente cuando no existe una ubicación explícita válida, pero la implementación actual produce coordenadas desde `COORDENADAS_REFERENCIA`, desde `obtenerDireccionActiva()` o desde una preferencia `ref`. También incluye el intervalo en que un punto manual solo está colocado pero no confirmado.

**Formal Specification:**
```
FUNCTION isBugCondition(input)
  INPUT: input of type LocationResolutionInput
  OUTPUT: boolean

  gpsUsable := input.gps exists
               AND coordinatesValid(input.gps.latitude, input.gps.longitude)
               AND input.gps.ageMs <= MAX_EDAD_GPS_MS

  explicitSavedAddress := input.mode is dir:{id}
                          AND selectedAddress(input.id) exists
                          AND coordinatesValid(selectedAddress(input.id))

  explicitManualPoint := input.mode = manual
                         AND input.manualPoint.confirmed = true
                         AND coordinatesValid(input.manualPoint)

  RETURN input.persistedMode = ref
         OR (
           NOT gpsUsable
           AND NOT explicitSavedAddress
           AND NOT explicitManualPoint
           AND (
             resultUsesMonterreyCenter(input)
             OR resultUsesUnselectedSavedAddress(input)
             OR resultContainsClientCoordinates(input)
             OR dependentShippingWasCalculated(input)
           )
         )
         OR (input.manualPoint.confirmed != true AND resultUsesManualPoint(input))
END FUNCTION
```

### Examples

- Con `{ modo: 'gps' }`, error real de Firefox código `2` y una dirección “Casa” válida en la cuenta, el resultado actual puede ser “Casa”; el resultado correcto es `Ubicación pendiente`, sin `lat`/`lng`, distancias ni envío.
- Con `{ modo: 'gps' }`, tiempo agotado y sin direcciones, el resultado actual usa `25.6714, -100.3090`; el correcto es pendiente y el catálogo sigue mostrando piezas.
- Con `autotech_origen_v1 = {"modo":"ref","direccionId":7}`, la restauración actual selecciona Monterrey Centro; debe reescribir únicamente esa preferencia como `pendiente`, sin activar la dirección 7.
- Con una dirección guardada `dir:7` seleccionada explícitamente y válida, sus coordenadas siguen siendo el origen. Un fallo GPS posterior no la sustituye ni la activa por accidente: solo una nueva elección explícita cambia el modo.
- Con GPS válido `(25.68, -100.31)` y `accuracy = 34`, el origen es GPS, la UI muestra `Precisión informada por el navegador: ±34 m` y “Comprobar en el mapa” enfoca ese mismo punto.
- Al tocar el mapa, el punto queda como borrador. “Cancelar”, cerrar el modal o colocar otro punto no cambia el origen. Solo “Confirmar ubicación manual” activa y persiste el punto con la etiqueta exacta `ubicación manual`.
- En estado pendiente, `recoger_tienda` conserva costo `$0` sin calcular distancia; una entrega directa o un auxilio conserva su costo, ETA y total dependiente como pendientes.

## Expected Behavior

### Expected Result Predicate

`expectedBehavior` define el predicado P que utilizará la comprobación del arreglo; la descripción normativa de la propiedad está únicamente en **Correctness Properties**.

```
FUNCTION expectedBehavior(result)
  INPUT: result of type BugfixResult
  OUTPUT: boolean

  pendingOriginIsSafe := result.origin.state = pending
                         AND result.origin.label = "Ubicación pendiente"
                         AND NOT hasOwnProperty(result.origin, "lat")
                         AND NOT hasOwnProperty(result.origin, "lng")

  dependentValuesAbsent := FOR ALL calculation IN result.locationDependentCalculations
                             calculation.distanceKm = null
                             AND calculation.billableKm = null
                             AND calculation.shippingCost = null
                             AND calculation.eta = null
                             AND calculation.dependentTotal = null

  preservedIndependentFlows := result.catalog.available = true
                               AND result.storePickup.available = true
                               AND result.storePickup.shippingCost = 0

  RETURN pendingOriginIsSafe
         AND dependentValuesAbsent
         AND preservedIndependentFlows
         AND result.didNotSelectFallback = true
END FUNCTION
```

### Preservation Requirements

**Unchanged Behaviors:**
- Un GPS real, válido y vigente continúa siendo origen y conserva la precisión informada por el navegador.
- Una dirección guardada válida continúa siendo origen únicamente cuando se seleccionó explícitamente; su fila no se altera.
- Una ubicación manual confirmada permite cálculos por sus coordenadas, pero siempre conserva fuente `manual` y etiqueta `ubicación manual`.
- El catálogo continúa cargando, filtrando y mostrando producto, stock, precio y vendedor aunque el origen esté pendiente.
- Recoger en tienda continúa disponible sin origen del cliente, con costo de envío cero y sin fabricar una distancia.
- Las coordenadas de `refaccionarias` y `establecimientos_servicio` continúan alimentando sus marcadores, identidad comercial, recogida y rutas cuyo otro extremo sí sea válido.
- El mapa base continúa usando `CONFIG_MAPAS` y su diagnóstico propio, con independencia total de la geolocalización.
- La regla de “última solicitud gana”, el aislamiento por sesión y las demás correcciones existentes continúan vigentes.

**Scope:**
Todos los flujos que no necesitan una posición del cliente deben permanecer operativos. En particular:
- navegación y consulta del catálogo;
- selección y cobro `$0` de recoger en mostrador;
- directorio y marcadores comerciales;
- lectura y selección explícita de direcciones guardadas;
- filtros, reseñas, autenticación y funciones ajenas al origen.

Supabase queda fuera de la persistencia del nuevo estado: no se agregan escrituras, migraciones ni columnas. Los `insert`/`delete` preexistentes de otros flujos no se amplían ni se usan para este bugfix.

## Hypothesized Root Cause

El defecto de aplicación puede confirmarse directamente en el código actual; la causa ambiental del fallo real de geolocalización continúa sin confirmar.

1. **Fallback explícito en el núcleo**: `resolverOrigen` en `logistics-core.js` devuelve `origenDeReferencia()` para `ref`, dirección seleccionada inválida y GPS sin dirección activa, y devuelve una dirección activa cuando falla GPS.
   - `COORDENADAS_REFERENCIA` contiene Monterrey Centro como último respaldo.
   - `tipoDeModo` acepta `ref` y trata entradas desconocidas como GPS.

2. **Selección automática de direcciones**: `obtenerDireccionActiva()` en `logistics-ecosystem.js` elige la dirección recordada o, si falta, la más reciente con coordenadas.
   - `obtenerCoordenadasCliente()` la consulta precisamente cuando no obtiene Fix_GPS.
   - `cart.js` también la usa al asignar el destino predeterminado de un ítem.

3. **Persistencia y UI heredadas**: `autotech_origen_v1` admite `ref`; `interpretarModoOrigen`, `leerEstadoOrigen`, `establecerModoOrigen`, `resolverModoGuardado`, el HTML estático y `poblarSelectorOrigen` lo restauran o presentan como válido.

4. **Pérdida de precisión**: `aFixGps()` captura `precisionM`, pero `resolverOrigen()` reconstruye el resultado GPS sin ese campo y `describirOrigen()` no lo presenta ni expone una acción de comprobación.

5. **Selección de mapa sin fase de confirmación para el origen**: el mecanismo actual resuelve una selección al primer clic o al usar el centro. Sirve para otros flujos, pero no modela un borrador revisable del origen ni una fuente `manual` persistente.

6. **Cálculos tolerantes a un origen fabricado**: catálogo, directorio, auxilio y carrito reciben un objeto con coordenadas incluso tras el fallo, por lo que Haversine y tarifas se ejecutan normalmente. Cuando falta un origen, algunas rutas internas usan `Infinity`, lo que oculta que el dato está pendiente.

7. **Diagnóstico incompleto y pruebas que fijan el defecto**: los errores se reducen a motivos generales y el mensaje incorpora el respaldo. Las pruebas de `resolverOrigen`, `describirOrigen`, selector y ejemplos esperan Monterrey Centro. Los dobles de GPS no están identificados sistemáticamente como coordenadas simuladas.

8. **Causa real todavía abierta**: código `2`, mensaje “Unknown error acquiring position” y “ubicación no disponible” solo prueban que el navegador no entregó una posición. La Web Geolocation API no expone qué proveedor interno usa el navegador. Sin evidencia adicional no debe atribuirse el fallo a MapTiler, permisos, red, configuración o proveedor.

## Correctness Properties

Property 1: Bug Condition - No Automatic Customer Location Fallback

_For any_ input where the bug condition holds (isBugCondition returns true), the fixed location flow SHALL return the exact pending state `Ubicación pendiente` without `lat` or `lng`, SHALL leave all customer-location-dependent distances, shipping costs, ETAs and totals uncomputed, SHALL never activate Monterrey Centro, an unselected saved address or an unconfirmed manual draft, and SHALL keep catalog browsing and zero-cost store pickup available.

**Validates: Requirements 2.1, 2.2, 2.3, 2.5, 2.6**

Property 2: Preservation - Explicit Locations and Location-Independent Flows

_For any_ input where the bug condition does NOT hold (isBugCondition returns false), the fixed location flow SHALL preserve valid real GPS coordinates and their reported accuracy, explicitly selected valid saved addresses, explicitly confirmed manual points labeled `ubicación manual`, commercial branch coordinates, catalog behavior, zero-cost store pickup, independent MapTiler behavior and all unrelated application behavior, without adding Supabase writes or migrations.

**Validates: Requirements 2.4, 2.7, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8**

## Fix Implementation

### Components and Data Model

**`logistics-core.js` — pure origin and calculation contracts**

Replace the reference-based shape with a discriminated union:

```text
PendingOrigin = {
  estado: 'pendiente',
  fuente: null,
  etiqueta: 'Ubicación pendiente',
  motivo: LocationReason
  // lat and lng MUST NOT exist
}

GpsOrigin = {
  estado: 'confirmada', fuente: 'gps', etiqueta: 'Ubicación GPS',
  lat: number, lng: number, precisionM: number | null, timestamp: number, motivo: null
}

SavedAddressOrigin = {
  estado: 'confirmada', fuente: 'direccion', etiqueta: string,
  direccionId: positive integer, lat: number, lng: number, precisionM: null, motivo: null
}

ManualOrigin = {
  estado: 'confirmada', fuente: 'manual', etiqueta: 'ubicación manual',
  lat: number, lng: number, precisionM: null, confirmadoEn: number, motivo: null
}
```

- `resolverOrigen({ modo, gps, direccionSeleccionada, puntoManual, ahora })` accepts only `pendiente`, `gps`, `dir`/`dir:{id}` and `manual`. It returns `PendingOrigin` when the requested source is absent, invalid, expired or unconfirmed. It never receives `direccionActiva` and never returns `referencia`.
- Remove `COORDENADAS_REFERENCIA`, `origenDeReferencia` and `ref` from the public customer-origin contract. A regional viewport, if needed, is not an `Origen_Cliente` and must use a separately named map-only value.
- `describirOrigen` returns title exactly `Ubicación pendiente` for pending; GPS detail includes formatted `precisionM` when available; manual detail includes exact label `ubicación manual` and never “GPS”.
- `resolverOfertaEnCascada` represents unknown distance as `null`, not as a public `Infinity`. For delivery strategies with pending origin, `distanciaKm`, `kmFacturable`, `costoEnvio`, ETA and `totalEstimado` are `null`. The catalog retains one deterministic in-stock offer per part without claiming proximity or cheapest delivered total. For `recoger`, it uses price/stock, keeps distance `null`, shipping `0` and `totalEstimado = precio`.
- `resolverDestinoPredeterminado` receives the explicitly resolved origin instead of `direccionActiva`. It returns pickup when requested, a matching explicit destination snapshot for GPS/direction/manual, or `{ tipo: 'pendiente', etiqueta: 'Ubicación pendiente' }`. It never searches for a recent address.
- `agruparEnSubOrdenes` and `calcularResumenPedido` propagate pending delivery: no distance, fare, shipping subtotal, tax or grand total may imply that pending shipping costs zero. Pickup-only orders remain fully calculable.

**`logistics-ecosystem.js` — browser adapter, persistence, map and diagnostics**

- Preserve `obtenerCoordenadasCliente` as the integration export to limit caller churn, but update its return contract to the union above.
- Remove the call to `obtenerDireccionActiva()` from GPS failure. Keep address reads solely for explicit `dir:{id}` validation; no “most recent” selection remains in the origin path.
- Preserve `precisionM` from `aFixGps` through the final GPS origin. Reject negative/non-finite accuracy as unavailable without invalidating otherwise valid coordinates.
- Add a manual-origin draft separate from `origenMapa` and the general `seleccionPendiente` used by business/destination flows. Map click or “Usar el centro del mapa” only places/replaces the draft marker. The review panel displays source `ubicación manual`, coordinates and Confirm/Relocate/Cancel actions. Only `confirmarUbicacionManual()` validates, persists and emits the origin change.
- Closing/canceling the map discards the manual draft and leaves the previously active origin unchanged. A stale GPS callback cannot overwrite a later pending, address or manual selection because the existing latest-request token is retained.
- Add `comprobarOrigenEnMapa()`: for GPS, direction or manual origins it opens the existing map, centers the exact origin, shows a source-specific marker/popup and, for GPS accuracy, an optional Leaflet circle of radius `precisionM`. It never reclassifies manual as GPS. Pending opens the directory but shows no client marker.
- Initialize the map from valid commercial marker bounds; if none exist, use a neutral world viewport. Never use the viewport center as a customer origin or auto-confirmed manual point.
- Keep `agregarMapaBase` and `estadoMapaBase` independent. A MapTiler failure must not alter `Origen_Cliente`; a geolocation failure must not alter `CONFIG_MAPAS` or tile diagnostics.

**`app.js` — selector and catalog presentation**

- Remove the static/dynamic `ref` option. Populate the selector with `pending`, `gps`, valid `dir:{id}` entries and `manual` only when a confirmed manual preference exists. Add “Colocar punto manual” and context-sensitive “Comprobar en el mapa” controls.
- `actualizarUbicacionOrigenTexto` renders exactly `Ubicación pendiente` without a synthetic “Origen:” value that could obscure the state. GPS shows precision; manual shows `ubicación manual`; directions keep their explicit alias.
- During an explicit GPS request, use a progress state but clear all prior location-dependent catalog output for the newly selected GPS mode. Success commits GPS; failure commits pending. The latest-request guard continues to reject late results.
- Product cards keep product, stock, seller and pickup actions. In pending delivery modes they show “Distancia y envío pendientes: define una ubicación” and no numeric distance, approximation, fare or ETA.

**`cart.js` — delivery gating and explicit destinations**

- Remove automatic `obtenerDireccionActiva()` use during cart restoration and add-to-cart.
- New delivery items snapshot only the active explicit GPS, saved address or manual origin; otherwise their destination is pending. Existing explicit address and pickup destinations remain unchanged. Existing GPS destinations remain GPS and block without a real fix; they are not silently converted to manual or address.
- Add the confirmed manual destination to item choices when active. Pending delivery blocks payment and displays `Ubicación pendiente`; it never displays `$0` shipping. Pickup remains selectable and payable at `$0` without client coordinates.

**`index.html` and `styles.css` — accessible controls**

- Delete all `value="ref"` markup and Monterrey-reference copy from the customer selector.
- Add IDs and accessible live regions for GPS precision, “Comprobar en el mapa”, “Colocar punto manual”, manual draft review/confirmation and geolocation diagnostics.
- The manual review region must state that the point is manual before confirmation and must expose distinct Confirm, Relocate and Cancel buttons. The confirm button stays disabled until both coordinates pass `coordenadaValida`.
- Preserve the existing map, directory, GPS buttons and pickup controls; styles only add states for pending, GPS accuracy and manual draft/confirmed markers.

### State Flows

| Trigger | Previous active origin | Intermediate state | Committed result |
|---|---|---|---|
| Initial load, no preference | none | no permission prompt | pending |
| Restore legacy `ref` | any | migrate storage once | pending |
| Restore `gps` | none | reuse valid Fix_GPS or query only under existing granted-permission rule | GPS valid or pending |
| Click “Usar mi GPS” | any | GPS selected/request in progress; no old fallback calculations | GPS valid with precision or pending with factual reason |
| Select `dir:{id}` | any | read that exact row | address if valid; otherwise pending |
| Saved selected address is deleted/session ends | address | invalidate exact id | pending, never another address |
| Start manual placement | any | active origin unchanged; draft absent | unchanged |
| Place/relocate manual point | any | valid draft visible for review | unchanged |
| Confirm manual point | any | validate draft | manual confirmed and persisted |
| Cancel/close manual flow | any | discard draft | previous origin unchanged |
| GPS fix expires | GPS | reevaluate selected GPS mode | new valid fix or pending |
| Select recoger | any/pending | none | pickup cost `0`; no client distance required |

### Contracts and Events

- `establecerModoOrigen(valor)` accepts `pendiente`, `gps`, `dir:{id}` and confirmed `manual`; it rejects `ref`. Choosing `manual` without a stored confirmed point is invalid and leaves the prior state intact.
- `obtenerModoOrigen()` returns one of those supported selector values. It never returns `ref` after initialization.
- `autotech:origen` remains the single recalculation event. Its `detail` becomes `{ motivo, estado, fuente }`, where `motivo` is `modo`, `gps`, `manual_confirmada`, `pendiente`, `sesion` or `direcciones`; coordinates are deliberately omitted from the event and consumers re-read the origin.
- `autotech:direcciones` and `autotech:sesion` keep their current roles. They may invalidate the exact active `dir:{id}`, but may not select another address.
- Map selection for existing business/grúa flows keeps its current promise contract. The new customer manual draft uses separate callbacks/state so its mandatory confirmation does not change those flows.
- All consumers must branch on `origen.estado === 'confirmada'` and validate coordinates before Haversine, route, fare or shipping calculations; object truthiness is insufficient.

### Preference Persistence and Migration

Continue using `autotech_origen_v1` to avoid a broad storage migration, with normalized payloads:

```text
{ modo: 'pendiente' }
{ modo: 'gps' }
{ modo: 'dir', direccionId: 7 }
{ modo: 'manual', manual: { lat, lng, confirmadoEn } }
```

On the first read:

1. If and only if `guardado.modo === 'ref'`, write `{ modo: 'pendiente' }` and return `{ modo: 'pendiente', migrado: true, motivo: 'ref_retirada' }`. Do not retain its `direccionId` as an active fallback.
2. Preserve valid `gps`, `pendiente`, `dir` and confirmed `manual` preferences. Validate `dir` against the current user before use; validate manual coordinates locally.
3. If a valid `dir` is no longer available, commit pending. Do not choose the most recent address.
4. Treat malformed/unknown storage defensively as pending, but do not describe this sanitation as the `ref` migration and do not rewrite unrelated storage keys.
5. Persist a manual point only after explicit confirmation. Switching away from manual replaces the active preference payload, so stale manual coordinates cannot act as fallback.
6. Never persist a Fix_GPS or GPS precision across reloads. Browser permission/privacy settings are never read beyond exposed APIs and are never changed.

### Error Handling and Verifiable Diagnostics

`obtenerPosicionGps` continues to return data rather than throw for expected geolocation outcomes. A failure commits pending and shows an actionable but non-causal message: permission denied, timeout, unavailable, unsupported API, insecure context or invalid coordinates. Error code/message are retained as observations; code `2` remains “posición no disponible”, not proof of provider, network or MapTiler failure.

Each real attempt creates a `DiagnosticoGeolocalizacion` snapshot:

```text
{
  evidencia: 'detección real',
  intentoId, iniciadoEn, terminadoEn,
  origenPagina, contextoSeguro,
  apiGeolocalizacionDisponible,
  permisoAntes, permisoDespues,
  opcionesEfectivas: { enableHighAccuracy, timeout, maximumAge },
  conectividadObservada: { navigatorOnLine, alcance: 'indicador del navegador; no prueba el proveedor' },
  proveedor: { estado: 'no expuesto por la Web Geolocation API' },
  resultado: 'exito' | 'error' | 'sin_respuesta' | 'excepcion',
  error: { code, message } | null,
  coordenadasValidas: boolean,
  precisionM: number | null,
  causa: 'pendiente'
}
```

- The snapshot does not log exact coordinates, query external geolocation providers, expose the MapTiler key or send diagnostics to Supabase.
- Permission values are observations from `navigator.permissions` when available; `no_disponible` is reported when the browser does not expose them. The application never changes privacy settings.
- `navigator.onLine` is labeled as a limited observation, not a diagnosis. The internal geolocation provider is reported as not exposed; any provider/configuration check that requires browser UI remains a named manual verification.
- Successful valid GPS may set `causa: null`; failed attempts keep `causa: 'pendiente'` until external evidence confirms one. The UI/report separates this object from `estadoMapaBase`/`DiagnosticoMapaBase`.
- Manual and simulated coordinates never create a snapshot labeled `detección real`. Automated test adapters use `evidencia: 'coordenadas simuladas'` in test names and reports.
- Manual-map errors (Leaflet absent, invalid click, modal closed) discard the draft and preserve the prior active origin. MapTiler tile failure alone does not cancel a valid draft if Leaflet interaction remains available.

### Supabase Boundary

The bugfix may execute only existing `select` reads required for `direcciones_clientes`, `refaccionarias` and `establecimientos_servicio`. Manual points and preference migration remain in `localStorage`. Do not edit `supabase_schema.sql`, `supabase_fase4_migration.sql` or any migration; do not add tables/columns/RPCs; do not add or broaden `insert`, `update`, `upsert` or `delete` behavior. Existing writes for profile, orders, reviews or business registration are outside this change and must remain untouched.

## Testing Strategy

### Validation Approach

Use two phases. First run focused exploratory tests against the unfixed implementation to capture counterexamples and confirm the application root cause. Then implement and run fix checking plus preservation checking. Automated coordinates are always labeled **“coordenadas simuladas”**; only an unsimulated run in the user’s normal browser is labeled **“detección real”**.

### Exploratory Bug Condition Checking

**Goal**: Demonstrate the current fallback before changing it and distinguish that code defect from the still-unconfirmed environmental GPS failure.

**Test Plan**: Add focused tests around pure origin resolution, persisted mode restoration and dependent calculations. Use deterministic fake positions/errors only under the simulated label. Record the existing Firefox/Chromium observations separately as real detection evidence.

**Test Cases**:
1. **Simulated GPS error plus saved address**: `resolverOrigen` returns that unselected address instead of pending (fails on unfixed code).
2. **Simulated GPS error without address**: `resolverOrigen` returns Monterrey Centro with coordinates (fails on unfixed code).
3. **Legacy preference `ref`**: selector/persistence restores `ref` instead of pending (fails on unfixed code).
4. **GPS accuracy propagation**: fake valid position with `accuracy = 34` loses precision before presentation (fails on unfixed code).
5. **Manual confirmation boundary**: first map click resolves selection immediately and no customer-origin review/confirm state exists (fails on unfixed code).
6. **Pending calculations**: delivery offers receive a reference and produce distance/fare instead of null fields (fails on unfixed code).

**Expected Counterexamples**:
- `fuente: 'direccion'` or `fuente: 'referencia'` after a failed GPS request with no explicit location selection.
- `lat`/`lng`, `kmFacturable` and `costoEnvio` present under C(X).
- `ref` accepted by parser, storage resolver and DOM.
- GPS Fix contains `precisionM`, while final origin/UI does not.

### Fix Checking

**Goal**: Verify every buggy input becomes safely pending without disabling catalog or pickup.

**Pseudocode:**
```
FOR ALL input WHERE isBugCondition(input) DO
  result := resolveAndCalculate_fixed(input)
  ASSERT expectedBehavior(result)
END FOR
```

Generate combinations of geolocation outcomes, stale/invalid coordinates, permissions, stored modes, address lists, manual drafts, strategies and commercial branches. Assert structural absence of `lat`/`lng` in pending origin, null dependent fields, exact pending copy and zero-cost pickup.

### Preservation Checking

**Goal**: Verify all explicit valid sources and location-independent flows retain their behavior.

**Pseudocode:**
```
FOR ALL input WHERE NOT isBugCondition(input) DO
  originalIndependent := observeLocationIndependentBehavior_original(input)
  fixed := resolveAndCalculate_fixed(input)

  ASSERT fixed.explicitCoordinates = input.explicitCoordinates
  ASSERT fixed.locationIndependentBehavior = originalIndependent
  ASSERT fixed.neverChangesSourceProvenance
END FOR
```

**Testing Approach**: Property-based tests use the existing deterministic `paraTodo`/generator style. Compare product identities, stock, prices, sellers, pickup cost and commercial marker coordinates before/after. For changed location semantics, compare against the new invariant rather than snapshotting the defective fallback.

**Test Cases**:
1. **Valid GPS preservation**: coordinates and finite accuracy propagate; map verification uses the same point.
2. **Explicit address preservation**: every valid `dir:{id}` resolves only that row; session/deletion invalidation becomes pending.
3. **Manual provenance**: confirmed points preserve coordinates and source `manual`; drafts/cancel do not mutate the active origin.
4. **Catalog preservation**: all part keys and non-location product data remain available under pending.
5. **Pickup preservation**: any origin state yields shipping `0`, no required client coordinates and a payable pickup-only summary.
6. **Commercial coordinate preservation**: branch/establishment normalization and markers are unchanged and never become customer origin.
7. **Map independence**: all four combinations of geolocation success/failure and MapTiler success/failure preserve separate states.
8. **Supabase boundary**: diff/static check finds no SQL change or added write operation in bugfix files.

### Unit Tests

- Update `tests/core-motor.test.mjs`: replace the fallback priority property and reference examples with pending/GPS/address/manual union cases; assert no public `Infinity` for pending calculations.
- Update `tests/core-correcciones.test.mjs`: exact pending description, GPS precision, manual labeling, `ref -> pendiente`, valid preference preservation and stale-request rejection.
- Update `tests/core-pedidos.test.mjs`: pending default destination, explicit source snapshots, blocked delivery totals and unchanged pickup `$0` behavior.
- Update `tests/core-ecosistema.test.mjs`: rename arbitrary geographic fixtures so they are clearly **coordenadas simuladas**, without treating Monterrey Centro as customer origin; retain commercial coordinate math tests where relevant.
- Add pure diagnostic tests for every geolocation error code, unavailable Permissions API, insecure context, limited connectivity observation and provider `no expuesto`; assert cause remains pending and MapTiler fields never enter the GPS diagnostic.
- Retain `tests/dom-ids.test.mjs`, `tests/contratos-modulos.test.mjs` and syntax tests to validate new IDs/exports and the removal of the `ref` option.

### Property-Based Tests

- Generate failed, expired and invalid simulated GPS inputs with arbitrary saved addresses and assert Property 1: pending has no own `lat`/`lng`, no delivery-dependent values, no implicit address/reference and catalog/pickup remain available.
- Generate valid real-shaped GPS fixes, explicitly selected addresses and confirmed manual points and assert Property 2: exact coordinates/provenance are preserved; only GPS carries `precisionM`.
- Generate persisted payloads and assert only `modo: 'ref'` takes the dedicated migration path; valid supported preferences survive and malformed values sanitize to pending without touching other keys.
- Generate manual event sequences (`start`, `place`, `relocate`, `confirm`, `cancel`, `close`, concurrent GPS completion) and assert no draft becomes active before confirm and latest explicit action wins.
- Generate branches/products under pending and pickup strategies and assert no distance-derived ordering claim, fare or ETA exists while product availability and pickup remain deterministic.

Every automated property name/report prefix must include `[coordenadas simuladas]`; these tests validate logic, not hardware/provider detection.

### Integration Tests

- Browser test with a stubbed successful Geolocation API, labeled **coordenadas simuladas**: click GPS, show precision, open map at identical coordinates and verify the source marker.
- Browser tests with stubbed code 1, 2, 3, no callback and invalid coordinates, labeled **coordenadas simuladas**: exact pending UI, no fallback, diagnostic observations and no dependent numbers.
- Manual-origin UI test: open map, place and relocate draft, verify no origin event before confirmation, confirm, reload local preference, verify `ubicación manual`, then switch mode and ensure no fallback.
- Selector migration test: seed only `autotech_origen_v1` with `ref`, reload, assert pending and absence of the option; separately seed GPS, valid address and manual preferences and assert preservation.
- Full catalog/cart test: pending catalog remains navigable; delivery stays unquoted and checkout blocked; switching an item to pickup produces `$0` and allows the pickup-only flow.
- Map isolation test: commercial markers remain with pending origin; simulate tile failure while GPS succeeds and GPS failure while tiles succeed.
- Run the complete finite suite with `node --test tests/*.test.mjs` after focused tests.

A separate manual acceptance record, labeled **detección real**, must be executed without DevTools geolocation override in the user’s habitual Firefox/Chromium environment. Record browser/version, OS, page origin, secure-context value, permission observations, effective request options, raw success or error code/message, `navigator.onLine` as a limited signal, displayed precision/map match on success, and provider as `no expuesto` unless independently verified. For failure, report `causa: pendiente` and list concrete browser-side checks still required; do not alter privacy settings automatically and do not present MapTiler status as geolocation evidence.

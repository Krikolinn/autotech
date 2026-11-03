# Implementation Plan

- [x] 1. Escribir y ejecutar la prueba exploratoria de la condición del bug
  - **Property 1: Bug Condition** - [coordenadas simuladas] Sin respaldo automático de ubicación del cliente
  - **CRITICAL**: Esta prueba de propiedades debe escribirse y ejecutarse ANTES de implementar la corrección; debe FALLAR sobre el código actual y no se debe cambiar la prueba ni el código para hacerla pasar en esta etapa.
  - Añadir casos focalizados a las pruebas de núcleo, persistencia y DOM que reproduzcan `isBugCondition(input)`: preferencia heredada `ref`; GPS ausente, fallido, vencido o inválido sin dirección elegida ni punto manual confirmado; y borrador manual todavía no confirmado que llegue a utilizarse como origen.
  - Etiquetar los nombres, fixtures y reportes automatizados con `[coordenadas simuladas]`; nunca presentar dobles de `navigator.geolocation`, DevTools ni coordenadas inyectadas como una detección real.
  - Acotar los casos deterministas para demostrar los respaldos actuales: error GPS simulado con una dirección válida no elegida devuelve esa dirección; error GPS simulado sin direcciones devuelve Monterrey Centro; `modo: 'ref'` restaura la referencia; un Fix_GPS simulado con `accuracy = 34` pierde la precisión; el primer punto manual puede consumirse sin revisión/confirmación; y la referencia permite calcular distancia y envío.
  - Afirmar el predicado `expectedBehavior(result)`: origen con `estado: 'pendiente'` y etiqueta exacta `Ubicación pendiente`, sin propiedades propias `lat` ni `lng`; distancia, kilómetros facturables, envío, ETA y total dependiente en `null`; ningún respaldo elegido; catálogo disponible; y recoger disponible con envío `0`.
  - Ejecutar las pruebas focalizadas sobre el código sin corregir, conservar los contraejemplos (`fuente: 'direccion'`/`'referencia'`, coordenadas o importes presentes, `ref` aceptado, precisión perdida y borrador activado) y marcar la falla como el resultado esperado que confirma el defecto.
  - Registrar por separado las observaciones ya existentes de Firefox código 2 y Chromium “ubicación no disponible” bajo la etiqueta `detección real`; no mezclarlas con los contraejemplos simulados ni atribuirles todavía una causa.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7_

- [x] 2. Escribir y ejecutar las pruebas de preservación antes de corregir
  - **Property 2: Preservation** - [coordenadas simuladas] Orígenes explícitos y flujos independientes de ubicación
  - **IMPORTANT**: Seguir la metodología de observación primero y ejecutar estas pruebas sobre el código sin corregir; deben PASAR para fijar la línea base que se conservará.
  - Observar y documentar con entradas donde `isBugCondition(input) = false`: coordenadas GPS válidas que sí conserva hoy el núcleo, selección explícita de cada `dir:{id}`, identidad/precio/stock/vendedor del catálogo, recoger con envío `$0`, coordenadas comerciales de sucursales/establecimientos, mapa base MapTiler, aislamiento de sesión y regla de última solicitud.
  - Generar entradas con el estilo determinista existente `paraTodo` y comparar la conducta observada de esos campos; no congelar como preservación ni Monterrey Centro, ni la dirección más reciente no elegida, ni la pérdida de precisión, ni ningún otro respaldo defectuoso.
  - Verificar que las pruebas de preservación pasan en el código sin corregir y guardar la salida como línea base; toda coordenada automatizada y su reporte deben conservar la etiqueta `[coordenadas simuladas]`.
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.8_

- [x] 3. Corregir el respaldo automático de ubicación del cliente

  - [x] 3.1 Introducir el contrato discriminado del origen del cliente en el núcleo
    - Definir en `logistics-core.js` los estados pendiente, GPS válido, dirección elegida y punto manual confirmado; el pendiente debe exponer exactamente `estado: 'pendiente'`, `fuente: null` y `etiqueta: 'Ubicación pendiente'`, sin propiedades `lat` ni `lng`.
    - Hacer que `resolverOrigen` acepte solo `pendiente`, `gps`, `dir`/`dir:{id}` y `manual`, y que una fuente solicitada ausente, inválida, vencida o no confirmada produzca pendiente.
    - Retirar del contrato público `COORDENADAS_REFERENCIA`, `origenDeReferencia`, `referencia` y `ref`; si se necesita un viewport regional, separarlo nominalmente y evitar que pueda convertirse en `Origen_Cliente`.
    - Actualizar las pruebas unitarias de `tests/core-motor.test.mjs` para comprobar cada variante, la ausencia estructural de `lat`/`lng` en pendiente, el rechazo de `ref`, los rangos geográficos y que ninguna dirección no elegida se active.
    - _Bug_Condition: `isBugCondition(input)` es verdadero si se restaura `ref`, se fabrican coordenadas sin GPS vigente/dirección elegida/manual confirmado, o se consume un borrador manual._
    - _Expected_Behavior: `expectedBehavior(result)` exige pendiente seguro y ningún respaldo automático._
    - _Preservation: GPS válido y dirección válida seleccionada explícitamente conservan coordenadas y procedencia._
    - _Requirements: 2.1, 2.3, 3.1, 3.2, 3.5_

  - [x] 3.2 Propagar el estado pendiente por ofertas, envío, ETA y totales
    - Adaptar `resolverOfertaEnCascada`, `resolverDestinoPredeterminado`, `agruparEnSubOrdenes` y `calcularResumenPedido` para usar `null` en distancia, kilómetros facturables, costo de envío, ETA, impuestos y totales que dependan de una entrega todavía no cotizable; no exponer `Infinity` ni interpretar envío pendiente como `$0`.
    - Mantener una oferta determinista en stock para navegar el catálogo sin afirmar cercanía ni menor total entregado, y conservar recoger con distancia `null`, envío `0` y total calculable desde el precio.
    - Añadir pruebas unitarias y de propiedades en `tests/core-motor.test.mjs` y `tests/core-pedidos.test.mjs` para entrega directa, auxilio, pedidos mixtos y pedidos solo de recogida, comprobando cada campo pendiente junto al comportamiento de catálogo/recoger preservado.
    - _Bug_Condition: sin origen explícito válido, los cálculos actuales usan coordenadas fabricadas o valores sentinela públicos._
    - _Expected_Behavior: `expectedBehavior(result)` deja todos los valores dependientes sin calcular y conserva catálogo y recoger a `$0`._
    - _Preservation: producto, stock, precio, vendedor y pedidos exclusivamente de recogida mantienen su comportamiento calculable._
    - _Requirements: 2.2, 3.3, 3.4, 3.5_

  - [x] 3.3 Eliminar la selección automática de direcciones del adaptador de navegador
    - Actualizar `obtenerCoordenadasCliente` en `logistics-ecosystem.js` para devolver el nuevo contrato y eliminar la llamada a `obtenerDireccionActiva()` tras un fallo GPS.
    - Leer `direcciones_clientes` únicamente para validar el `dir:{id}` elegido por el usuario; si falta, pertenece a otra sesión o no tiene coordenadas válidas, pasar a pendiente sin buscar la recordada ni la más reciente.
    - Añadir pruebas unitarias en `tests/core-correcciones.test.mjs` con cero, una y varias direcciones para demostrar que un fallo GPS nunca activa una dirección no elegida y que la dirección exacta elegida sí se preserva.
    - _Bug_Condition: GPS no utilizable sin otra ubicación explícita, con una dirección activa o reciente disponible como respaldo implícito._
    - _Expected_Behavior: el adaptador confirma pendiente sin `lat`/`lng` y sin seleccionar otra fila._
    - _Preservation: `dir:{id}` válido continúa resolviendo exclusivamente la fila seleccionada y Supabase solo la lee._
    - _Requirements: 2.1, 2.3, 3.2, 3.7_

  - [x] 3.4 Retirar `ref` del selector y migrar exclusivamente su preferencia guardada
    - Eliminar `value="ref"`, “Monterrey Centro (referencia)” y cualquier copia equivalente de `index.html`, `app.js` y la población dinámica del selector.
    - Normalizar `autotech_origen_v1` a `pendiente`, `gps`, `dir` o `manual`; si y solo si `guardado.modo === 'ref'`, reescribir `{ modo: 'pendiente' }`, ignorar su `direccionId` heredado y registrar `ref_retirada`.
    - Preservar preferencias válidas de GPS, pendiente, dirección y manual confirmado; sanear entradas desconocidas a pendiente sin llamarlo migración de `ref` y sin modificar otras claves de `localStorage`.
    - Actualizar pruebas de migración y DOM en `tests/core-correcciones.test.mjs` y `tests/dom-ids.test.mjs`: matriz de payloads guardados, ausencia total de la opción/copia `ref`, selección pendiente tras migrar y conservación de los demás modos.
    - _Bug_Condition: una preferencia `ref` o el selector heredado pueden restaurar Monterrey Centro como origen del cliente._
    - _Expected_Behavior: solo `ref` usa la migración dedicada a pendiente y el selector ya no ofrece la referencia._
    - _Preservation: las demás preferencias válidas y claves locales no relacionadas permanecen iguales._
    - _Requirements: 2.3, 3.2, 3.6_

  - [x] 3.5 Mostrar la precisión GPS y permitir comprobar el origen en el mapa
    - Conservar `precisionM` desde `aFixGps` hasta el origen GPS; aceptar `null` para precisión ausente o negativa/no finita sin invalidar coordenadas geográficas válidas.
    - Mostrar `Precisión informada por el navegador: ±N m` cuando exista y añadir el control accesible “Comprobar en el mapa” para centrar exactamente el origen y representar opcionalmente el radio de precisión.
    - Para dirección y manual, comprobar el mismo punto con marcador de procedencia; para pendiente, no crear marcador del cliente. Mantener los marcadores comerciales y el mapa base independientes del origen.
    - Añadir pruebas unitarias, DOM e integración con GPS simulado `accuracy = 34`, etiquetadas `[coordenadas simuladas]`, que comparen las coordenadas mostradas con las del mapa, la precisión visible y la ausencia de reclasificación de manual como GPS.
    - _Bug_Condition: un Fix_GPS válido pierde su precisión antes de la presentación y no ofrece comprobación clara en mapa._
    - _Expected_Behavior: precisión visible y marcador de comprobación en las coordenadas exactas del origen._
    - _Preservation: coordenadas GPS, direcciones explícitas, marcadores comerciales y configuración MapTiler no cambian de procedencia._
    - _Requirements: 2.4, 3.1, 3.5, 3.8_

  - [x] 3.6 Implementar el flujo manual de borrador, revisión y confirmación
    - Separar el borrador manual del origen activo y de la selección de mapa usada por negocios/grúa; colocar o recolocar un punto solo debe actualizar un marcador provisional y un panel de revisión.
    - Añadir controles accesibles distintos para “Confirmar ubicación manual”, “Reubicar” y “Cancelar”; mantener Confirmar deshabilitado hasta validar ambas coordenadas y descartar el borrador al cancelar o cerrar.
    - Solo la confirmación debe persistir y emitir el cambio de origen con `fuente: 'manual'` y etiqueta exacta `ubicación manual`; iniciar, colocar, recolocar, cancelar o cerrar no debe reemplazar el origen previo ni disparar cálculos.
    - Añadir pruebas unitarias/de propiedades para secuencias `start/place/relocate/confirm/cancel/close` y pruebas DOM/integración para revisión, recarga, cambio de modo y ausencia de evento antes de confirmar; etiquetar las coordenadas automatizadas `[coordenadas simuladas]`.
    - _Bug_Condition: un punto manual sin `confirmed = true` se usa como origen o no existe una fase explícita para revisarlo._
    - _Expected_Behavior: únicamente un punto válido confirmado se activa y queda identificado como `ubicación manual`._
    - _Preservation: cancelar/cerrar conserva el origen anterior y los contratos existentes de selección de mapa para otros flujos._
    - _Requirements: 2.5, 3.6_

  - [x] 3.7 Registrar un diagnóstico factual por cada intento real de geolocalización
    - Crear por intento un snapshot con etiqueta `detección real`, identificador y tiempos, origen de página, contexto seguro, disponibilidad de API, permiso antes/después, opciones efectivas, observación limitada de `navigator.onLine`, proveedor `no expuesto por la Web Geolocation API`, resultado, error, validez, precisión y causa.
    - Mantener `causa: 'pendiente'` en fallos sin evidencia concluyente; no registrar coordenadas exactas, no consultar proveedores externos, no modificar preferencias de privacidad y no enviar diagnósticos a Supabase.
    - Mantener el diagnóstico de geolocalización separado de `estadoMapaBase`/MapTiler: la clave de MapTiler solo configura el mapa base y no debe aparecer como proveedor, causa ni solución del GPS.
    - Añadir pruebas unitarias para códigos 1/2/3, API no disponible, contexto inseguro, excepción, falta de callback, Permissions API no disponible, conectividad observada y éxito válido; comprobar que los intentos simulados se etiquetan `[coordenadas simuladas]`, nunca `detección real`.
    - _Bug_Condition: los errores reales se reducen a indisponibilidad y se ocultan detrás del respaldo sin evidencia suficiente para una causa._
    - _Expected_Behavior: cada intento real ofrece observaciones separadas y no causales, sin cambios automáticos de privacidad._
    - _Preservation: MapTiler y sus diagnósticos permanecen independientes; ningún dato sensible ni coordenada se añade al registro._
    - _Requirements: 2.6, 2.7, 3.8_

  - [x] 3.8 Adaptar el carrito a destinos explícitos y entrega pendiente
    - Eliminar de restauración y alta de artículos cualquier uso automático de `obtenerDireccionActiva()`; crear snapshots solo desde GPS válido actual, dirección elegida o ubicación manual confirmada.
    - Representar los demás destinos de entrega como `Ubicación pendiente`, bloquear su pago y propagar distancia, envío, ETA, impuestos y total dependiente sin calcular; nunca mostrar el envío pendiente como `$0`.
    - Conservar destinos explícitos ya guardados, mantener GPS como GPS sin convertirlo y permitir cambiar artículos a recoger, con envío `$0` y flujo pagable sin coordenadas del cliente.
    - Añadir pruebas unitarias en `tests/core-pedidos.test.mjs` y una prueba de integración catálogo/carrito para restauración, alta, cambio de modalidad, pedidos mixtos, bloqueo de entrega y finalización de pedidos solo de recogida.
    - _Bug_Condition: el carrito fabrica un destino desde una dirección activa o calcula una entrega sin origen explícito._
    - _Expected_Behavior: las entregas pendientes no producen importes dependientes ni permiten pagar; recoger conserva costo cero._
    - _Preservation: snapshots explícitos y el flujo de recogida existente mantienen identidad y procedencia._
    - _Requirements: 2.2, 3.2, 3.3, 3.4_

  - [ ] 3.9 Ajustar eventos, sesión, direcciones y concurrencia
    - Mantener `autotech:origen` como único evento de recálculo con `detail: { motivo, estado, fuente }` y sin coordenadas; hacer que consumidores vuelvan a leer y validen `origen.estado === 'confirmada'` antes de calcular.
    - Conservar los roles de `autotech:sesion` y `autotech:direcciones`: si desaparece la dirección exacta activa o termina la sesión, invalidarla a pendiente sin seleccionar otra.
    - Retener el token de “última solicitud gana” para impedir que un callback GPS tardío reemplace una elección posterior de pendiente, dirección o manual confirmado.
    - Añadir pruebas de propiedades con secuencias de eventos y callbacks fuera de orden, más pruebas unitarias de cambio de sesión/eliminación de direcciones, número de eventos, detalle sin coordenadas e invalidación exacta.
    - _Bug_Condition: una actualización tardía o de direcciones/sesión puede reactivar un origen implícito o sobrescribir la última elección._
    - _Expected_Behavior: la última solicitud explícita gana y toda invalidación termina en pendiente sin respaldo._
    - _Preservation: aislamiento por sesión, eventos públicos y selección explícita de direcciones conservan su función._
    - _Requirements: 2.1, 2.3, 3.2, 3.6_

  - [ ] 3.10 Completar las pruebas DOM y de integración automatizadas
    - Crear o actualizar pruebas de navegador/DOM con Geolocation API stub, todas etiquetadas `[coordenadas simuladas]`: éxito con precisión y comprobación de mapa; errores 1/2/3; sin callback; coordenadas inválidas; y UI exacta de pendiente sin cifras dependientes.
    - Cubrir el flujo manual completo, migración aislada de `ref`, preservación de GPS/dirección/manual válidos, catálogo pendiente, carrito bloqueado, recoger a `$0`, eventos y recarga de la preferencia local.
    - Probar las cuatro combinaciones de éxito/fallo de geolocalización y éxito/fallo de MapTiler, y comprobar que los marcadores comerciales permanecen disponibles y que ninguno se convierte en origen del cliente.
    - Actualizar `tests/dom-ids.test.mjs`, `tests/contratos-modulos.test.mjs` y la prueba de integración correspondiente para validar nuevos IDs/exportaciones y ausencia de `ref`/Monterrey Centro en el selector.
    - _Bug_Condition: las pruebas antiguas fijan el respaldo o confunden coordenadas inyectadas con detección real._
    - _Expected_Behavior: la integración automatizada comprueba pendiente, precisión, manual y cálculos sin afirmar detección de hardware._
    - _Preservation: DOM, contratos de módulos, catálogo, recoger, marcadores y mapa base siguen operativos._
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 3.3, 3.4, 3.5, 3.8_

  - [ ] 3.11 Verificar que la prueba exploratoria ahora pasa
    - **Property 1: Expected Behavior** - [coordenadas simuladas] Sin respaldo automático de ubicación del cliente
    - **IMPORTANT**: Volver a ejecutar la MISMA prueba creada en la tarea 1; no escribir otra ni reemplazar los contraejemplos documentados.
    - Comprobar que todas las entradas bajo `isBugCondition(input)` satisfacen `expectedBehavior(result)`: pendiente exacto sin propiedades `lat`/`lng`, valores dependientes `null`, sin Monterrey Centro/dirección no elegida/borrador, catálogo disponible y recoger a `$0`.
    - **EXPECTED OUTCOME**: La prueba PASA y los contraejemplos registrados en la implementación sin corregir han desaparecido.
    - _Requirements: 2.1, 2.2, 2.3, 2.5, 2.6_

  - [ ] 3.12 Verificar que las pruebas de preservación siguen pasando
    - **Property 2: Preservation** - [coordenadas simuladas] Orígenes explícitos y flujos independientes de ubicación
    - **IMPORTANT**: Volver a ejecutar las MISMAS pruebas de línea base de la tarea 2; no sustituirlas por snapshots del comportamiento corregido.
    - Verificar además con las pruebas focalizadas de las tareas 3.5–3.10 que GPS conserva coordenadas y precisión, una dirección requiere elección explícita, manual conserva fuente, catálogo/recoger/coordenadas comerciales/MapTiler permanecen y no hay regresiones de sesión ni última solicitud.
    - **EXPECTED OUTCOME**: Las pruebas de preservación y sus extensiones PASAN después de la corrección.
    - _Requirements: 2.4, 2.7, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.8_

  - [ ] 3.13 Comprobar manualmente la detección real en Firefox y Chromium
    - Ejecutar en ambos navegadores, sin override de geolocalización, mocks ni DevTools, y etiquetar cada registro como `detección real`, nunca como `[coordenadas simuladas]`.
    - Registrar navegador/versión, sistema, origen de página, contexto seguro, permiso observado, opciones efectivas, resultado crudo o código/mensaje, `navigator.onLine` como señal limitada, proveedor `no expuesto` y separación del estado MapTiler.
    - En éxito, comprobar precisión visible y coincidencia del punto en el mapa; en fallo, comprobar `Ubicación pendiente` sin `lat`/`lng`, sin fallback ni importes dependientes, y flujo manual disponible.
    - Mantener `causa: 'pendiente'` salvo evidencia externa concluyente, no cambiar privacidad automáticamente y enumerar las comprobaciones concretas pendientes en la interfaz/configuración habitual de cada navegador.
    - _Bug_Condition: la prueba real falla o se comunica como si un resultado simulado probara detección del navegador._
    - _Expected_Behavior: la evidencia real queda distinguida, es factual y permite validar la UI sin inferir proveedor ni causa._
    - _Preservation: la ejecución manual no altera privacidad, MapTiler, Supabase ni datos ajenos._
    - _Requirements: 2.4, 2.6, 2.7_

  - [ ] 3.14 Verificar el límite de Supabase y el alcance del cambio
    - Confirmar mediante revisión estática/diff que solo se reutilizan lecturas `select` existentes de `direcciones_clientes`, `refaccionarias` y `establecimientos_servicio` y que manual/preferencias permanecen en `localStorage`.
    - Comprobar que no cambian `supabase_schema.sql`, `supabase_fase4_migration.sql` ni otros archivos de migración, y que no se agregan tablas, columnas, RPC, políticas ni operaciones `insert`, `update`, `upsert` o `delete` para este bugfix.
    - Ejecutar las pruebas de contratos y una búsqueda estática focalizada; registrar cualquier escritura preexistente fuera del alcance como sin cambios, no ampliarla ni eliminarla.
    - _Bug_Condition: el arreglo de origen amplía persistencia o escritura remota fuera del problema descrito._
    - _Expected_Behavior: el nuevo estado y la migración local funcionan sin mutaciones de Supabase._
    - _Preservation: Supabase continúa en solo lectura para este bugfix y el resto de flujos queda fuera del alcance._
    - _Requirements: 3.6, 3.7_

- [x] 4. Checkpoint final - Ejecutar la suite completa y resumir la validación
  - Ejecutar primero las pruebas focalizadas modificadas y después `node --test tests/*.test.mjs`; confirmar que pasan pruebas unitarias, de propiedades, DOM, integración, contratos y regresión.
  - Ejecutar los chequeos de sintaxis existentes y `node --check` sobre cada archivo JavaScript modificado; corregir cualquier falla antes de cerrar el checkpoint.
  - Revisar el diff para confirmar ausencia de `ref`/Monterrey Centro como origen del cliente, ausencia de cambios SQL o escrituras Supabase nuevas y ausencia de cambios ajenos al alcance.
  - Preparar el resumen breve final solicitado: cambios realizados; pruebas automatizadas marcadas `[coordenadas simuladas]`; comprobaciones Firefox/Chromium marcadas `detección real`; causa confirmada o `diagnóstico pendiente`; comprobaciones concretas restantes del navegador habitual; y estado de la suite/sintaxis.
  - Asegurar que todas las pruebas pasan y preguntar al usuario si surge alguna duda antes de dar por terminado el bugfix.
  - _Requirements: 1.8, 2.8, 3.6, 3.7_

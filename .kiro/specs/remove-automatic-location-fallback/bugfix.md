# Bugfix Requirements Document

## Introduction

Este documento define la eliminación del respaldo automático de ubicación del cliente en AutoTech Pro. La evidencia disponible muestra que una prueba real en Firefox sobre Kali devolvió el código 2, “Unknown error acquiring position”, al invocar `navigator.geolocation.getCurrentPosition` con `timeout: 30000`, `enableHighAccuracy: false` y `maximumAge: 0`; Chromium, desde `http://127.0.0.1:5501/index.html`, también informó que la ubicación no estaba disponible al pulsar “Usar mi GPS”. Estas observaciones confirman que no se obtuvo una posición real, pero no confirman por sí solas la causa. Los éxitos anteriores con coordenadas simuladas no constituyen evidencia de detección real.

A efectos de estos requisitos, una posición del cliente es válida únicamente cuando contiene latitud y longitud finitas dentro de sus rangos geográficos y procede de una detección real aceptada o de una ubicación que el usuario seleccionó o confirmó explícitamente. Las coordenadas comerciales de sucursales no son una posición del cliente.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN la geolocalización real no devuelve una posición válida, expira, carece de permiso o no está disponible THEN el sistema puede sustituirla automáticamente por una dirección activa o por Monterrey Centro y conservar valores de latitud y longitud como si existiera un origen del cliente.

1.2 WHEN el sistema aplica Monterrey Centro como respaldo del cliente THEN el sistema calcula y presenta distancias y costos de envío estimados en vez de mantener pendientes las operaciones que requieren la ubicación del cliente.

1.3 WHEN se muestra o restaura el selector de origen THEN el sistema ofrece “Monterrey Centro (referencia)” y considera válida una preferencia guardada con el modo `ref`.

1.4 WHEN se obtiene una posición real válida que incluye la precisión informada por el navegador THEN el sistema conserva ese dato durante la captura, pero no lo muestra al usuario ni ofrece una comprobación clara de esa posición en el mapa como parte del resultado de detección.

1.5 WHEN no puede obtenerse una posición real válida THEN el sistema no ofrece, como origen alternativo del cliente, un flujo explícito completo para colocar un punto, revisarlo y confirmarlo con la identificación “ubicación manual”.

1.6 WHEN se ejecutan o comunican las pruebas actuales relacionadas con el origen THEN algunas pruebas todavía exigen el respaldo de Monterrey Centro y las ejecuciones con coordenadas simuladas pueden no quedar diferenciadas con claridad de una detección real del navegador.

1.7 WHEN Firefox devuelve el código 2 con “Unknown error acquiring position” o Chromium informa ubicación no disponible THEN el sistema reduce el resultado a una indisponibilidad general y aplica el respaldo, mientras la evidencia disponible no distingue una causa entre proveedor de geolocalización, permisos, conectividad o configuración efectiva del navegador.

1.8 WHEN se revisa el resultado actual de la corrección y sus comprobaciones THEN no existe un resumen que separe de forma concisa los cambios, las pruebas reales y simuladas, la causa confirmada o todavía pendiente y las verificaciones concretas requeridas en el navegador habitual.

### Expected Behavior (Correct)

2.1 WHEN la geolocalización real no devuelve una posición válida, expira, carece de permiso o no está disponible y el usuario no ha seleccionado o confirmado explícitamente otra ubicación válida THEN el sistema SHALL mostrar exactamente “Ubicación pendiente”, mantener ausentes los valores de latitud y longitud del cliente y no sustituirlos por Monterrey Centro, una dirección activa ni ninguna otra ubicación automática.

2.2 WHEN el cliente permanece con “Ubicación pendiente” THEN el sistema SHALL mantener pendientes, sin distancias ni costos inventados o estimados, todos los cálculos y envíos que requieran la ubicación del cliente.

2.3 WHEN se muestra o restaura el selector de origen THEN el sistema SHALL omitir “Monterrey Centro (referencia)”, migrar únicamente la preferencia guardada con modo `ref` a un estado sin ubicación automática y conservar sin cambios las demás preferencias válidas.

2.4 WHEN se obtiene una posición real válida que incluye la precisión informada por el navegador THEN el sistema SHALL mostrar esa precisión y permitir al usuario comprobar la posición correspondiente en el mapa.

2.5 WHEN no puede obtenerse una posición real válida THEN el sistema SHALL permitir que el usuario coloque, revise y confirme explícitamente un punto manual válido y SHALL identificar el origen confirmado como “ubicación manual”, sin presentarlo como GPS ni activarlo antes de la confirmación.

2.6 WHEN se actualizan o comunican las pruebas relacionadas con el origen THEN el sistema SHALL reemplazar las expectativas ligadas al respaldo antiguo por expectativas de ubicación pendiente, cubrir la ubicación manual y etiquetar inequívocamente cada resultado como “detección real” o “coordenadas simuladas”, según corresponda.

2.7 WHEN se diagnostica un fallo de detección real en un navegador THEN el sistema SHALL registrar o comunicar separadamente el proveedor de geolocalización, los permisos, la conectividad y la configuración efectiva de ese navegador; SHALL mantener la causa como pendiente mientras no exista evidencia concluyente; SHALL NOT cambiar automáticamente preferencias de privacidad; y SHALL tratar la clave de MapTiler únicamente como credencial del mapa base, no como proveedor ni solución de geolocalización.

2.8 WHEN se informa la implementación terminada de este bugfix THEN el sistema SHALL proporcionar un resumen breve de cambios y pruebas, distinguir detección real de coordenadas simuladas, indicar la causa confirmada o el diagnóstico pendiente y enumerar cualquier comprobación concreta necesaria en el navegador habitual del usuario.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN el navegador entrega una posición real válida THEN el sistema SHALL CONTINUE TO usar sus coordenadas como origen del cliente para los cálculos que dependen de ubicación.

3.2 WHEN el usuario selecciona explícitamente una dirección guardada que contiene coordenadas válidas THEN el sistema SHALL CONTINUE TO usar esa dirección seleccionada como origen, sin convertirla en respaldo automático de un intento GPS fallido.

3.3 WHEN no existe una posición válida del cliente THEN el sistema SHALL CONTINUE TO mantener disponible la consulta y navegación del catálogo.

3.4 WHEN el usuario elige recoger en tienda THEN el sistema SHALL CONTINUE TO mantener disponible esa modalidad sin exigir una posición del cliente y sin cobrar envío.

3.5 WHEN se cargan o muestran las sucursales THEN el sistema SHALL CONTINUE TO conservar y usar sus coordenadas comerciales registradas para identificar negocios y mostrarlos en el mapa, sin tratarlas como coordenadas del cliente.

3.6 WHEN se aplica este bugfix THEN el sistema SHALL CONTINUE TO conservar todas las demás correcciones actuales de AutoTech Pro y limitar los cambios al origen del cliente, sus estados dependientes, el diagnóstico y las pruebas directamente ligadas al respaldo eliminado.

3.7 WHEN se verifica o implementa este bugfix THEN el sistema SHALL CONTINUE TO mantener Supabase en modo de solo lectura y no ejecutar ni preparar migraciones de base de datos.

3.8 WHEN el mapa base está disponible mediante MapTiler THEN el sistema SHALL CONTINUE TO mostrarlo con su configuración comercial vigente de manera independiente de la obtención de la posición del cliente.

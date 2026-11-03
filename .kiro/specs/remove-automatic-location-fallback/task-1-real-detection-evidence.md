# Tarea 1 — Evidencia aportada de detección real

## Clasificación

**detección real**. Estas observaciones fueron aportadas previamente por el usuario y se registran separadas de toda prueba automatizada. En esta tarea no se repitieron ni se sustituyeron por coordenadas inyectadas.

## Firefox

- Entorno aportado: Firefox sobre Kali.
- Operación observada: `navigator.geolocation.getCurrentPosition`.
- Opciones informadas: `timeout: 30000`, `enableHighAccuracy: false`, `maximumAge: 0`.
- Resultado informado: error código `2`, mensaje `Unknown error acquiring position`.
- Hecho que sí demuestra: el navegador no entregó una posición válida en ese intento.
- Causa: **pendiente**. El código y el mensaje no distinguen por sí solos entre proveedor interno, permisos, conectividad o configuración efectiva del navegador.

## Chromium

- Origen de página aportado: `http://127.0.0.1:5501/index.html`.
- Acción observada: pulsar “Usar mi GPS”.
- Resultado informado: ubicación no disponible.
- Hecho que sí demuestra: el navegador no entregó una posición válida en ese intento.
- Causa: **pendiente**. No se atribuye a proveedor, permisos, conectividad, configuración ni MapTiler sin evidencia adicional.

## Límite de la evidencia

MapTiler configura el mapa base y no constituye un proveedor ni una solución de geolocalización del navegador. No se cambió ninguna preferencia de privacidad, no se consultó un proveedor externo y no se envió este registro a Supabase.

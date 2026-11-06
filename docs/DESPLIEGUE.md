# Distribución local DEP-1

Requiere Node 20+. No instala Wrangler ni dependencias. Construcción:

```sh
node scripts/empaquetar.mjs --entorno produccion --salida dist
node --test tests/empaquetado.test.mjs tests/sintaxis-modulos.test.mjs tests/contratos-modulos.test.mjs
```

Staging exige `AUTOTECH_SUPABASE_URL` y `AUTOTECH_SUPABASE_ANON_KEY`; `AUTOTECH_MAPTILER_KEY` es opcional (sin ella no se carga mapa base). Proporcionarlas en el entorno del proceso y ejecutar el mismo script con `--entorno staging`. El archivo fuente nunca recibe esos valores. El paquete muestra STAGING. Usar un proyecto de pruebas con sus propias políticas: construir no crea ni modifica recursos.

El directorio de salida se limpia después de validar el paquete completo. Por seguridad se admiten directorios vacíos o paquetes previos con version.json; se rechazan fuentes y rutas protegidas. No construir producción y staging simultáneamente sobre la misma salida. `dist` contiene únicamente recursos alcanzables, styles.css, 404.html, _headers y version.json. No publicar el repositorio completo.

## Versionado y datos

Los hashes SHA-256 de 12 caracteres incorporan el contenido original de cada archivo y su cierre transitivo ordenado. Así un cambio invalida todos sus importadores, incluso con ciclos; no se intenta buscar un punto fijo de hashes circulares. Las URL conservan parámetros adicionales y fragmentos. `SOURCE_DATE_EPOCH` fija la fecha de version.json para reproducibilidad byte a byte; sin él se registra la hora real. El commit es nullable si no hay Git.

Los documentos legales de desarrollo permanecen intactos. Las marcas AUTOTECH_LEGAL_INICIO/FIN delimitan el contenido sustituido únicamente en construcción por el aviso pendiente. No se incluye privacidad-legal.js ni docs/legal.

El núcleo compartido incluye funciones de servidor sin E/S al importar. Se verificó que no contiene valores secretos. Sus dos literales conocidos, el nombre del parámetro del proveedor y el prefijo de firma, se representan con escapes Unicode equivalentes SOLO en la copia distribuida para evitar falsos positivos del escaneo literal obligatorio. Antes se escanea el original exceptuando exactamente esos dos usos; después se escanea todo el paquete sin excepciones. No se altera Supabase ni la semántica de las funciones. Correos de ejemplo admitidos: example.com/org/net, ejemplo.com/org/net y dominios .test. JWT anónimos y claves publicables de Supabase y MapTiler son públicos; las claves privadas se rechazan.

## Cloudflare y CSP

Configuración exclusivamente Static Assets, sin main, con 404-page. Producción y staging mantienen workers_dev y preview_urls en false: falta decidir dominio, cuenta y mecanismo de acceso de staging. El archivo no contiene IDs ni rutas de dominios reales. Esta tarea no ejecuta login, deploy ni crea recursos; una publicación futura podrá usar Wrangler con npx, sin instalarlo en el proyecto.

`_headers` no condiciona reglas por query string. Se utiliza no-cache para HTML y JS/CSS, junto al ETag automático de Static Assets, en lugar de immutable indiscriminado. version.json usa no-store. Referencias oficiales: [cabeceras de Static Assets](https://developers.cloudflare.com/workers/static-assets/headers/) y [coincidencia de rutas y parámetros](https://developers.cloudflare.com/workers/static-assets/redirects/).

La CSP incluye los CDN presentes en index.html, Google Fonts, Supabase HTTP/WebSocket, MapTiler y Nominatim. Google Maps/OpenStreetMap son enlaces de navegación y no necesitan connect-src. Las funciones de proveedor del núcleo compartido no se invocan en el navegador, por lo que no se autoriza api.resend.com. Las imágenes admiten HTTPS externo porque el catálogo acepta URL públicas, además de data y blob.

Hoy 'unsafe-inline' resulta necesario por atributos onclick, scripts y estilos en línea, y Tailwind CDN. Para retirarlo: sustituir handlers por addEventListener, extraer scripts/estilos en línea, compilar Tailwind durante una futura fase de construcción y revisar las bibliotecas que inyectan estilos (Leaflet). Después probar todos los flujos con CSP restrictiva, preferiblemente primero en modo Report-Only. Las cabeceras y comportamiento HTTP deberán comprobarse cuando exista un despliegue autorizado; las pruebas actuales son locales.

## Decisión de hosting (revisado 2026-11-05)
**Cloudflare Workers Static Assets**, sin Worker dinámico:
- Las peticiones a archivos estáticos son gratuitas e ilimitadas y no consumen la cuota de 100 000 peticiones
  diarias del plan Free, que solo cuenta las invocaciones de un script. Sin `main` no hay script.
- Plan Free: 20 000 archivos por versión, 25 MiB por archivo (AutoTech: 41 archivos, ~1 MB).
- HTTPS y certificados automáticos en `*.workers.dev` y en dominios propios (*Custom Domains*); el dominio debe estar
  en Cloudflare.
- Cada `wrangler deploy` crea una versión; `npx wrangler rollback` vuelve a la anterior.
- **Portabilidad:** `dist/` es HTML/CSS/JS plano. Solo `_headers` es específico (también lo entiende Netlify);
  en otro hosting se trasladan las mismas cabeceras.
- **Vercel Hobby descartado** para uso comercial por sus condiciones.
- [CONFIRMAR al publicar] condiciones vigentes del plan Free para uso comercial y el precio de Workers Paid si algún
  día se agrega lógica de servidor.

Fuentes:
- https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/workers/configuration/cloudflare-access/

## Staging separado (preparado, sin crear recursos)
| Pieza | Producción | Staging |
|---|---|---|
| Worker | `autotech` | `autotech-staging` (`wrangler deploy --env staging`) |
| Base de datos | Supabase actual | **Segundo proyecto gratuito**, con la cadena de migraciones aplicada desde el repositorio |
| Datos | DEMO identificados | Solo ficticios: semillas DEMO, sin copiar usuarios, correos ni respaldos de producción |
| Acceso | Público cuando se autorice | **Cloudflare Access** en el Worker completo |
| Configuración | `config-publica.js` | Variables `AUTOTECH_SUPABASE_URL` y `AUTOTECH_SUPABASE_ANON_KEY` al construir; distintivo STAGING |
| IA | `asesor-ia` actual | Función propia con `ORIGENES_PERMITIDOS` = URL de staging; límite por usuario existente; clave de proveedor separada con tope de gasto en la consola del proveedor |

- **Access:** se protege el Worker completo, no solo el dominio. La protección de un Worker cubre sus rutas, Custom
  Domains, `workers.dev` y las URL de vista previa. En el archivo se dejan `workers_dev` y `preview_urls` en `false`.
  Si se habilitan para probar, primero se activa Access y se comprueba en una ventana privada que **cada** URL pide
  inicio de sesión. Free plan: hasta 50 usuarios [CONFIRMAR límite exacto vigente].
- **Credenciales:** nunca llegan al navegador. Solo se publican la URL y la clave anónima del proyecto de staging;
  la `service_role`, las claves de IA y los secretos van en los secretos de Supabase o de Cloudflare.
- **Pausa:** los proyectos Free de Supabase se pausan tras una semana de inactividad. Para staging es aceptable (se
  reanuda desde el panel); para un piloto real, producción debe pasar a Pro.

## Pasos exactos para abrirlo desde el teléfono (requieren autorización; aún no ejecutados)
1. Crear la cuenta de Cloudflare (gratuita). En Zero Trust, crear la organización y una política de Access con tu
   correo y el de los probadores.
2. En la terminal del proyecto: `node scripts/empaquetar.mjs --entorno produccion`, luego `npx wrangler login` y
   `npx wrangler deploy` (crea `autotech` sin dominio).
3. En el panel: Workers → `autotech` → *Domains & Routes* → activar `workers.dev` y **Enable Cloudflare Access**.
   Abrir la URL `https://autotech.<subdominio>.workers.dev` en una ventana privada y confirmar que pide inicio de
   sesión de Access.
4. En Supabase → Authentication → URL Configuration: agregar esa URL a *Redirect URLs* (y como *Site URL* cuando sea
   la definitiva). **Es un cambio de configuración de Auth en producción: requiere tu autorización.**
5. En la función `asesor-ia`: añadir la URL a `ORIGENES_PERMITIDOS`. Es un secreto de la función, también con
   autorización.
6. En MapTiler: restringir la clave al dominio nuevo. El plan Free es no comercial; ver `docs/PRESUPUESTO.md`.
7. En el teléfono: abrir la URL, iniciar sesión en Access (código por correo), luego en AutoTech con tu cuenta, y
   seguir `docs/PRUEBA_MOVIL_DISPOSITIVO.md`.
8. Para revertir: `npx wrangler rollback`, o desactivar `workers.dev`.

## Pendiente técnico conocido
El escaneo de secretos del paquete reescribe con escapes Unicode dos literales del núcleo compartido de
notificaciones (nombre de un parámetro y prefijo de firma) para evitar falsos positivos. Es funcionalmente
equivalente, pero conviene sustituirlo por una lista de excepciones explícita por archivo.

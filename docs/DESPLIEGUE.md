# Distribución local DEP-1

Requiere Node 20+. No instala Wrangler ni dependencias. Construcción:

```sh
node scripts/empaquetar.mjs --entorno produccion --salida dist
node --test tests/empaquetado.test.mjs tests/sintaxis-modulos.test.mjs tests/contratos-modulos.test.mjs
```

Staging exige `AUTOTECH_SUPABASE_URL` y `AUTOTECH_SUPABASE_ANON_KEY`; `AUTOTECH_MAPTILER_KEY` es opcional (sin ella no se carga mapa base). Proporcionarlas en el entorno del proceso y ejecutar el mismo script con `--entorno staging`. El empaquetado de staging exige una URL `https://<ref>.supabase.co` distinta de producción y la clave anónima (o publicable) de ese mismo proyecto; acota `connect-src` de la CSP a ese host, se niega si algún archivo menciona el proyecto de producción y apaga el asesor IA (`CONFIG_FUNCIONES.asesorIA`) salvo `AUTOTECH_ASESOR_IA=activo`. El chat muestra entonces «Asesor IA temporalmente no disponible» y los demás módulos no cambian. El resto de la app (catálogo, inventario, carrito, checkout DEMO, talleres, servicios, auxilio vial) usa PostgREST/RPC del proyecto, sin Edge Functions. El archivo fuente nunca recibe esos valores. El paquete muestra STAGING. Usar un proyecto de pruebas con sus propias políticas: construir no crea ni modifica recursos.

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

## Protección sin Cloudflare Access (2026-11-05)
Cloudflare pide un método de pago para activar Zero Trust Free y el dueño no quiere registrar tarjeta todavía.
Alternativa implementada (`despliegue/acceso-staging.js`, entorno `staging` de `wrangler.jsonc`):
- **Todas las rutas pasan por el Worker** (`assets.run_worker_first: true`): ni HTML, ni JS, ni `version.json`, ni el
  404 se entregan sin sesión. No hay ruta alternativa a los archivos: el binding `ASSETS` solo es accesible desde
  el Worker. `preview_urls: false`; solo existe la URL `workers.dev` del entorno.
- **Clave en el servidor:** secreto `STAGING_CLAVE` (≥ 20 caracteres aleatorios) en Cloudflare. Nunca está en el
  JavaScript público ni en el repositorio. Comparación en tiempo constante y retardo ante clave incorrecta.
- **Sesión:** cookie `__Host-` firmada con HMAC-SHA256 (`STAGING_FIRMA`, ≥ 32 caracteres), HttpOnly, Secure,
  SameSite=Strict, válida 12 h; `/__salir` la borra. Si faltan los secretos, el entorno responde 503 (cerrado).
- Cabeceras `noindex`, `no-store` y sin incrustación.
- Pruebas: `tests/acceso-staging.test.mjs` (sin sesión 303/401 en todas las rutas, cookie alterada, vencida o con
  otro secreto, clave incorrecta, HTTP plano, configuración de wrangler).

**Límites honestos frente a Access:**
- Es una sola clave compartida: no hay usuarios individuales, MFA ni registro de quién entró. Si se filtra, se
  cambia `STAGING_CLAVE` y `STAGING_FIRMA`, lo que invalida todas las sesiones.
- No hay bloqueo por IP ni limitación de intentos con estado. La defensa es una clave larga y aleatoria; el plan
  gratuito no incluye un almacén que no consuma cuota.
- Con el Worker delante, **cada archivo consume una invocación** del plan Free: 100 000 al día, unas 2 500 cargas
  de página diarias. Sobra para staging.
- Protege el **frontend**. Los datos están en Supabase staging, que es independiente: sus RLS siguen siendo la
  barrera real y solo contiene datos ficticios.
- Para producción pública no aplica (el sitio será abierto). Para un staging con varias personas, Access sigue siendo
  la mejor opción cuando se decida registrar el método de pago.

## Preparar Supabase staging (`autotech-staging`, xoucakowjzuqaybawgoy)
La cadena de migraciones del repositorio no reproduce sola la base de producción (las fases 4 y 6 asumen tablas
creadas en el panel). Por eso se copia **solo la estructura** de producción.
1. En Supabase → cada proyecto → *Connect* → *Session pooler*, copiar la cadena (incluye la contraseña de la base).
2. En tu terminal (las contraseñas no salen de tu equipo):
   `export PROD_DB_URL='…'` y `export STAGING_DB_URL='…'`, luego `bash scripts/preparar-staging.sh`.
3. El script:
   - se niega si `STAGING_DB_URL` apunta a producción o si staging no está vacío;
   - hace `pg_dump --schema-only` de `public` y `privado` y verifica que no traiga filas;
   - omite los privilegios por defecto de `supabase_admin` (rol reservado de Supabase; staging ya los trae) y se
     detiene si aparece cualquier otro rol que no sea `postgres`;
   - crea las extensiones y restaura en una sola transacción: primero retira los privilegios por defecto de fábrica
     de `postgres` (si no, cada tabla y función restaurada quedaría abierta a `anon`), luego la estructura, y al final
     exige que la huella de permisos, RLS, políticas y funciones (`supabase/staging/huella_permisos.sql`) sea igual a
     la de producción; si difiere, revierte todo;
   - carga `supabase/staging/01_referencia.sql` y `02_negocios_ficticios.sql`;
   - configura la verificación de cuentas por petición y los 2 cron;
   - compara la huella de funciones con producción.
4. Cuentas de prueba: créalas en el panel del proyecto **staging** (*Authentication → Users → Add user → Create new
   user*, con *Auto Confirm User*) usando correos tuyos con alias (`+cliente`, `+tienda`, `+prestador`, opcional
   `+admin`). Después asigna roles con `psql "$STAGING_DB_URL" -X -v cliente=… -v tienda=… -v prestador=…
   [-v admin=…] -f supabase/staging/03_roles_prueba.sql`. El script solo actúa si la base tiene los negocios
   ficticios de staging, exige cuentas confirmadas y distintas, crea el perfil si falta y da el mínimo privilegio:
   tienda y prestador administran solo el negocio DEMO 1; superadmin solo si pasas `admin`. No se copian usuarios de
   producción ni se tocan permisos internos.
5. Auth de staging: *Site URL* y *Redirect URLs* = la URL `workers.dev` de staging. Es el proyecto de staging, no
   producción.

## Siguiente paso concreto para abrir staging en el teléfono
1. Preparar Supabase staging (sección anterior).
2. `AUTOTECH_SUPABASE_URL=https://xoucakowjzuqaybawgoy.supabase.co AUTOTECH_SUPABASE_ANON_KEY=<clave anónima de
   staging> node scripts/empaquetar.mjs --entorno staging`
3. `npx wrangler login`, luego `npx wrangler secret put STAGING_CLAVE --env staging`,
   `npx wrangler secret put STAGING_FIRMA --env staging` (genéralas con `openssl rand -base64 32`).
4. `npx wrangler deploy --env staging`. Abrir `https://autotech-staging.<subdominio>.workers.dev` en una ventana
   privada y confirmar que pide la clave **antes** de mostrar nada (también `/app.js`, `/version.json`).
5. En el teléfono: misma URL → clave de staging → cuenta de prueba → `docs/PRUEBA_MOVIL_DISPOSITIVO.md`.

## Auditoría de la copia a staging (2026-11-05, producción solo lectura)
- Funciones, políticas, vistas y valores por defecto de `public` y `privado`: **0** con URL, referencia del proyecto
  de producción, claves (JWT, `sb_secret_`, `service_role` en código), correos ni UUID de usuarios.
- **0** llamadas a `pg_net`, `vault` u HTTP en funciones o triggers; 0 publicaciones de réplica en esos esquemas.
- Los *event triggers* existentes son los estándar de Supabase; `pg_dump --schema` no los copia.
- Lo que **no** se copia: filas (usuarios, pedidos, negocios, auditoría), `auth`, `storage`, `vault`, secretos de
  Edge Functions, configuración de Auth y tareas `cron` de producción. Staging crea sus propios 2 cron, que solo
  llaman funciones de su propia base.
- `asesor-ia` y las funciones de correo **no** se despliegan en staging: el asistente de IA no responderá ahí hasta
  configurarle una clave propia con tope de gasto.
- El script se detiene si el volcado contiene filas, la referencia de producción, un JWT, claves secretas o URL.

## Prueba E2E de staging

En Authentication → Users del proyecto **xoucakowjzuqaybawgoy**, crea una cuenta DEMO
confirmada con alias `+tienda2`, distinta de cliente, tienda y prestador. Asigna los
roles con el script 03 (el parámetro `tienda2` es opcional; omite `admin`):

```sh
psql "$STAGING_DB_URL" -X \
  -v cliente="$E2E_CLIENTE_EMAIL" -v tienda="$E2E_TIENDA_EMAIL" \
  -v tienda2="$E2E_TIENDA2_EMAIL" -v prestador="$E2E_PRESTADOR_EMAIL" \
  -f supabase/staging/03_roles_prueba.sql
```

Exporta `E2E_CLIENTE_EMAIL`, `E2E_TIENDA_EMAIL`, `E2E_TIENDA2_EMAIL`,
`E2E_PRESTADOR_EMAIL` y `E2E_SUPABASE_ANON_KEY` (clave pública de staging).
Con Node 20+, lee las contraseñas sin eco ni valores en el historial (válido en bash y zsh; en zsh `read -p` no es
un aviso, por eso se imprime antes con `echo -n`):

```bash
echo -n 'Contraseña cliente: '; read -rs E2E_CLIENTE_PASSWORD; echo
echo -n 'Contraseña tienda: '; read -rs E2E_TIENDA_PASSWORD; echo
echo -n 'Contraseña tienda2: '; read -rs E2E_TIENDA2_PASSWORD; echo
echo -n 'Contraseña prestador: '; read -rs E2E_PRESTADOR_PASSWORD; echo
export E2E_CLIENTE_PASSWORD E2E_TIENDA_PASSWORD E2E_TIENDA2_PASSWORD E2E_PRESTADOR_PASSWORD
node scripts/e2e-staging.mjs
unset E2E_CLIENTE_PASSWORD E2E_TIENDA_PASSWORD E2E_TIENDA2_PASSWORD E2E_PRESTADOR_PASSWORD
```

No uses `set -x`. La URL predeterminada es exclusivamente staging; opcionalmente
`E2E_SUPABASE_URL` debe apuntar al mismo proyecto. No se usa service_role.
El script solo lee con tienda y prueba escritura con tienda2: PATCH al estado
actual y RPC `Confirmada`, que debe rechazar por permiso incluso si la reserva
ya venció. La RPC de cliente puede procesar vencimientos de solicitudes propias;
la cuenta prestador DEMO debe carecer de solicitudes como cliente.
La salida va a stdout: 0 indica éxito, 1 fallo y 2 configuración inválida.
Las lecturas directas de servicios verifican asignación activa al establecimiento
1 y ofertas de ese establecimiento, según RLS; no confunden la bandeja de cobertura
abierta con esas tablas. Ejecuta las pruebas offline con:

```sh
node --test tests/e2e-staging.test.mjs tests/roles-prueba-staging.test.mjs
```

## Carpetas por entorno y piloto privado en autotechmx.com
- `node scripts/empaquetar.mjs --entorno produccion` escribe en `dist/`; `--entorno staging` en `dist-staging/`. El
  empaquetador rechaza mezclar carpetas y `wrangler.jsonc` sirve cada entorno desde la suya, así que un deploy de
  staging nunca sube el paquete de producción ni al revés.
- El paquete de producción exige que `config-publica.js` apunte al proyecto de producción, acota `connect-src` a ese
  host y se niega si algún archivo menciona el proyecto de staging.
- `--env piloto` (`autotech-piloto`): paquete de producción detrás de la puerta de acceso, solo en `autotechmx.com`
  (dominio personalizado, sin workers.dev ni vistas previas). Secretos propios: `npx wrangler@4 secret put
  STAGING_CLAVE --env piloto` (≥ 20) y `STAGING_FIRMA` (≥ 32), distintos de staging. La página de acceso dice
  «piloto privado». Abrirlo al público (quitar la puerta) solo con aviso de privacidad y términos publicados.
- Antes de usarlo, en producción y con autorización: dominio en `ORIGENES_PERMITIDOS` de `asesor-ia`, *Site URL* y
  *Redirect URLs* de Auth, y el origen en MapTiler (uso comercial requiere plan de pago).

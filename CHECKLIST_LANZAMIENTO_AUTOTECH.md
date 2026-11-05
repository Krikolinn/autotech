# Checklist de lanzamiento — AutoTech (México)

Auditoría del 2026-11-03 sobre el código de la rama `auditoria-endurecimiento` y la base en vivo `uiizllxjrsstefjesmny`.

**Esto no es asesoría legal.** Las referencias normativas son puntos para que un abogado los confirme (ley vigente, artículos y autoridad competente). Ningún dato legal o comercial de este documento se inventó: lo que depende del negocio aparece como **PENDIENTE DE DEFINIR**.

Clasificación:
- 🔴 **BLOQUEANTE PARA LANZAMIENTO**: no abrir al público sin resolverlo.
- 🟠 **IMPORTANTE ANTES DE COBRAR**: puede haber pedidos sin pago, pero no cobro en línea.
- 🟡 **RECOMENDADO**
- ⚪ **PUEDE ESPERAR**

Quién lo destraba:
- 🛠️ trabajo técnico, se puede hacer ya;
- 📋 decisión comercial o datos legales del propietario;
- ⚖️ requiere revisión legal.

---

## 1. Resumen ejecutivo

AutoTech **no está lista para abrir al público**. Lo técnico de seguridad y checkout está sólido, pero faltan cuatro cosas:

1. **Identidad legal del proveedor.** No hay razón social, domicilio, RFC ni canal de contacto, y no está definido el papel de AutoTech (vendedor, intermediario o ambos).
2. **Aviso de privacidad y términos.** No existen, y la app ya recaba cuenta, ubicación GPS, direcciones, vehículos y chats.
3. **Datos de prueba presentados como reales.** Los 10 negocios del directorio, sus calificaciones, las 3 reseñas y todas las fotos de producto son ficticios.
4. **Precio y condiciones comerciales.** El precio del catálogo no incluye IVA. Las tarifas de envío y los tiempos "Express" están en el código sin validación del negocio, y no hay política de cancelación, devolución, garantía ni facturación.

---

## 2. Hallazgos

### 2.1 Identidad del proveedor y modelo de negocio

| # | Hallazgo | Clase | Quién |
|---|---|---|---|
| ID-1 | No hay razón social, domicilio, RFC, teléfono ni correo de AutoTech; `CONFIG_NEGOCIO.contacto` está en `null` y la página lo dice honestamente. **PENDIENTE DE DEFINIR.** (Ref.: LFPC art. 76 Bis, datos del proveedor en comercio electrónico.) | 🔴 | 📋⚖️ |
| ID-2 | **Papel de AutoTech PENDIENTE DE DEFINIR.** La refaccionaria #1 se llama "AutoTech Central Monterrey" (¿AutoTech vende?), y las demás son terceros (¿AutoTech intermedia?). De esto depende quién responde por la pieza, quién factura, quién da la garantía y quién es responsable del tratamiento de datos. | 🔴 | 📋⚖️ |
| ID-3 | El pie de página dice "© 2025 AutoTech Pro". Nombre comercial (¿AutoTech o AutoTech Pro?) y titular de la marca **PENDIENTES DE DEFINIR**, y el año está desactualizado. | 🟡 | 📋 |
| ID-4 | No hay contrato ni condiciones para los negocios que se registran (formulario "Registrar mi negocio"): responsabilidades, comisiones, verificación y baja. **PENDIENTE DE DEFINIR.** | 🔴 para abrir el registro de negocios | 📋⚖️ |

### 2.2 Datos de prueba presentados como reales

| # | Hallazgo | Clase | Quién |
|---|---|---|---|
| DP-1 | Las 3 refaccionarias y los 7 talleres, grúas y servicios son datos semilla con razones sociales y RFC inventados (p. ej. `AUT260101XYZ`), teléfonos tipo `8115550101` que podrían ser de personas reales, y aparecen como `verificado = true`. Hay que **reemplazarlos por negocios reales con su consentimiento o retirarlos** antes de publicar. **Mitigado 2026-11-03: modo DEMO (§7). Nombres «DEMO ·», sin RFC, razón social, teléfonos ni domicilios reales, sin «verificado»; solo visibles con `modo_demo` encendido.** | 🟢 mitigado en demo; 🔴 para producción | 📋 (+🛠️ para la limpieza) |
| DP-2 | Calificaciones fabricadas: p. ej. "4.92 ★ (87 reseñas)" sale de los contadores semilla `resenas_base_total` y `resenas_base_suma`, pero solo existen 3 reseñas en total. Hay que poner los contadores en 0 y calcular solo con reseñas reales. **Hecho: contadores sembrados en 0; ahora «Sin reseñas» o «⭐ 5.00 (1 reseña) · DEMO».** | ✅ | 🛠️ tras la decisión de DP-1 |
| DP-3 | Las 3 reseñas son testimonios inventados, sin usuario ("Carlos M. (Nissan Versa)", "llegaron … en 20 min"). Retirarlas. **Hecho: marcadas `es_demo` y etiquetadas «Reseña ficticia de demostración»; ocultas con el modo apagado.** | 🟢 mitigado en demo | 🛠️ con tu visto bueno |
| DP-4 | Las 13 fotos de producto son imágenes de Unsplash que no muestran la pieza real, y el respaldo `IMAGEN_RESPALDO_PRODUCTO` también es una foto de stock. Una foto que no es la pieza induce a error. Usar fotos reales o un marcador "Sin foto". **Hecho: `imagen_url` de stock eliminada y marcador local «Sin foto» en catálogo, carrito y ERP.** | ✅ (falta subir fotos reales 📋) | 📋 (fotos) + 🛠️ (marcador) |
| DP-5 | Los productos, precios y stock actuales son de prueba. El inventario real lo carga el negocio. | 🔴 | 📋 |
| DP-6 | La plantilla Excel del ERP trae ejemplos con `example.com`. Es aceptable: es una plantilla. | ⚪ | — |

### 2.3 Privacidad y datos personales

| # | Hallazgo | Clase | Quién |
|---|---|---|---|
| PR-1 | **No existe aviso de privacidad** (`urlPrivacidad: null`). La app recaba nombre, correo, teléfono (perfil), ubicación GPS precisa, direcciones, vehículos y placas, conversaciones con el agente IA, pedidos y reseñas. (Ref.: LFPDPPP vigente — ley publicada en 2025 —: aviso integral y simplificado, finalidades primarias y secundarias, transferencias, medios ARCO. Confirmar con abogado la ley y la autoridad competente.) | 🔴 | 📋⚖️ |
| PR-2 | **Derechos ARCO**: no hay medio ni procedimiento (Acceso, Rectificación, Cancelación, Oposición) ni responsable designado. Canal y plazos **PENDIENTES DE DEFINIR**. | 🔴 | 📋⚖️ (+🛠️ formulario) |
| PR-3 | **No se puede eliminar la cuenta** desde la app. Se puede atender como solicitud ARCO por un canal, pero hoy no existe ninguno. | 🔴 que exista un canal · 🟡 que sea autoservicio | 📋 / 🛠️ |
| PR-4 | **Retención de datos sin definir**: los pedidos con coordenadas GPS exactas (`sub_ordenes_envio.destino_gps_*`) y `mensajes_chat` (chat anterior) se guardan indefinidamente. El agente IA actual no guarda conversaciones, pero Google las procesa según sus términos (revisar con abogado). Plazos **PENDIENTES DE DEFINIR** (los fiscales y contables podrían exigir conservar comprobantes; confirmar plazo con contador). | 🟠 | 📋⚖️ + 🛠️ (purga programada) |
| PR-5 | **Transferencias a terceros sin aviso.** Ver la tabla del §3: Supabase (EE. UU.), proveedores de IA — Groq (principal) y Google Gemini (respaldo opcional) — (mensajes e imágenes del chat), OpenStreetMap Nominatim (coordenadas GPS exactas, solo al pulsar «Usar mi GPS» en Mis ubicaciones; ver §3.1) y CDN/Google Fonts/MapTiler (IP del visitante). Hay que declararlas en el aviso. | 🔴 | ⚖️ |
| PR-6 | **Nominatim** recibe las coordenadas exactas del usuario y su política de uso no es para producción comercial con tráfico (límite de 1 petición/s, identificación obligatoria). Sustituir por un geocodificador contratado o por geocodificación desde el servidor. | 🟠 | 🛠️📋 (proveedor) |
| PR-7 | El **agente IA** envía texto y fotos a Google. El chat no avisa que es un sistema automatizado de un tercero ni qué no debe compartirse. Agregar aviso en el chat. **Hecho: aviso visible en el chat (proveedor externo, Google Gemini; no compartir contraseñas ni datos bancarios).** | ✅ (texto final ⚖️) | 🛠️ (texto final 📋) |
| PR-8 | En el **registro** ahora se indica dónde está el aviso, o que no está publicado (hecho hoy). Falta decidir el mecanismo de consentimiento: tácito o expreso, y uno aparte para finalidades secundarias como mercadotecnia. | 🔴 | ⚖️ + 🛠️ |
| PR-9 | `profiles.email` y `telefono` se replican desde Auth; el teléfono no se usa en ningún flujo visible. **Minimizar**: no recabar datos que no se usan. | 🟡 | 🛠️ |
| PR-10 | En el navegador, el carrito guarda destinos con coordenadas GPS durante 7 días en `localStorage`. Al cerrar sesión se quitan las direcciones guardadas, pero no las coordenadas GPS. Decidir si se borran también. | 🟡 | 🛠️ |

### 2.4 Cookies, almacenamiento y seguimiento

| # | Hallazgo | Clase | Quién |
|---|---|---|---|
| CK-1 | **No hay cookies propias, analytics ni píxeles** (verificado: no hay `document.cookie`, gtag, GTM, Meta ni Hotjar). Todo lo almacenado es necesario para el funcionamiento (ver §3). Con esto **no hace falta un banner de consentimiento hoy**; sí hay que describirlo en el aviso. | 🟡 | ⚖️ |
| CK-2 | Si en el futuro se agregan analytics o mercadotecnia, se requiere consentimiento opcional previo y un mecanismo para retirarlo. | ⚪ | 🛠️📋 |
| CK-3 | Las fuentes, iconos, Tailwind, Leaflet, SheetJS y supabase-js vienen de CDN de terceros que ven la IP de cada visitante. Autoalojarlos reduce terceros y riesgo de cadena de suministro; Tailwind por CDN además no es apto para producción. | 🟡 | 🛠️ |

### 2.5 Términos, precio, impuestos y envío

| # | Hallazgo | Clase | Quién |
|---|---|---|---|
| TC-1 | **No existen términos y condiciones** (`urlTerminos: null`). | 🔴 | 📋⚖️ |
| TC-2 | **El precio del catálogo no es el precio final**: la tarjeta muestra $450 y el checkout suma 16 % de IVA. (Ref.: LFPC art. 7 Bis, exhibir el precio total con impuestos.) Hoy la etiqueta dice "Precio MXN + IVA" (hecho hoy), pero es un parche. **Decisión PENDIENTE**: ¿los precios cargados en la base son netos o ya incluyen IVA? Después, mostrar el total. **Hecho: catálogo, filtros, carrito, checkout, cotizaciones y agente muestran precio final con IVA; el desglose fiscal va aparte y dice «sin IVA».** | ✅ (falta confirmar 📋 que la base guarda precios netos) | 📋 → 🛠️ |
| TC-3 | **Las tarifas de envío están en el código sin validación del negocio** (`TARIFAS` en `logistics-core.js` y `privado.tarifa_envio_centavos` en SQL: express $150 + $15/km con mínimo $200; directo $80 incluye 5 km + $8/km). Montos **PENDIENTES DE CONFIRMAR** por el propietario. | 🔴 | 📋 |
| TC-4 | **Promesas de tiempo sin operación que las respalde**: "Llegada estimada 20–35 min" (Express) y la etiqueta "Auxilio Vial Express". ¿Quién entrega y con qué cobertura? **PENDIENTE DE DEFINIR**. Mientras tanto conviene ocultar el ETA. ("Envío express 24h" en el checkout ya se retiró hoy.) **Hecho: ETA eliminado en código y SQL de tarifas; las tarjetas dicen «tiempo de entrega por confirmar»; «Llegada Más Rápida» → «Refaccionaria más cercana»; el agente tiene instrucción de no prometer tiempos.** | ✅ (operación real 📋 pendiente) | 📋 (+🛠️ ocultar) |
| TC-5 | Las tarifas de grúas y servicios móviles vienen de `establecimientos_servicio` (datos semilla). Cada proveedor real debe fijar y aceptar sus tarifas. | 🔴 | 📋 |
| TC-6 | IVA del 16 % fijo. ¿Zona fronteriza norte (8 %)? ¿Hay productos exentos o servicios con otra tasa? **PENDIENTE DE DEFINIR** con el contador. | 🟠 | 📋⚖️ |
| TC-7 | La distancia es en línea recta (Haversine) y la ruta real puede ser mayor. Ya se avisa en el mapa; los términos deben explicar cómo se calcula el envío. | 🟡 | 📋 |

### 2.6 Compra, cancelación, devolución, garantía y comprobantes

| # | Hallazgo | Clase | Quién |
|---|---|---|---|
| CO-1 | **Pago**: no hay cobro en línea; el pedido queda "Pendiente". El checkout ahora lo dice explícitamente (hecho hoy; antes mostraba un ícono de tarjeta). Forma y momento de pago (en mostrador, contra entrega, en línea) **PENDIENTES DE DEFINIR**. | 🔴 | 📋 |
| CO-2 | **Qué pasa después de confirmar**: no hay confirmación del vendedor, notificación por correo ni seguimiento. El pedido se queda en "Pendiente" para siempre. Definir el flujo de estados y quién lo mueve. | 🔴 | 📋 + 🛠️ |
| CO-3 | **Cancelación**: el cliente no puede cancelar; no hay política. **PENDIENTE DE DEFINIR** (plazos, quién cancela, reembolso). La parte técnica, una RPC `checkout_cancelar` que devuelva el stock, es directa una vez definida la política. | 🔴 | 📋⚖️ + 🛠️ |
| CO-4 | **Devoluciones y derecho de revocación**: no hay política. (Ref. a verificar: LFPC art. 56 sobre revocación en ventas fuera del establecimiento y su aplicación al comercio electrónico.) **PENDIENTE DE DEFINIR.** | 🔴 | 📋⚖️ |
| CO-5 | **Garantía**: `politicaGarantia: null`; la página lo dice honestamente. ¿La da AutoTech, cada refaccionaria o el fabricante? **PENDIENTE DE DEFINIR** (depende de ID-2). | 🔴 | 📋⚖️ |
| CO-6 | **Comprobante**: después de comprar solo hay un aviso breve y una línea en el historial (folio, total, destinos). No hay detalle de partidas, precio unitario, IVA, vendedor de cada sub-orden, fecha y hora, ni descarga o envío por correo. **Hecho: «Ver comprobante» en Mi Cuenta → Pedidos (folio, fecha, estado, entrega, pago, vendedor por sub-orden, partidas y envío con IVA, desglose fiscal, total, aviso «no es factura ni CFDI», imprimir/PDF).** | ✅ | 🛠️ |
| CO-7 | **Facturación (CFDI)**: no existe. ¿Quién emite: AutoTech o cada refaccionaria? ¿Qué PAC? Datos fiscales del cliente. **PENDIENTE DE DEFINIR.** | 🟠 | 📋⚖️ + 🛠️ |
| CO-8 | **Evidencia de compra**: el servidor ya guarda el pedido con montos recalculados, partidas, movimientos de inventario y clave de idempotencia (hecho). Falta guardar la versión de términos y aviso aceptada en cada pedido. | 🟠 | 🛠️ (cuando existan TC-1 y PR-1) |
| CO-9 | Las cantidades se ajustan cuando el stock no alcanza y los cambios de precio se detectan antes de confirmar (hecho y probado E2E). | ✅ | — |

### 2.7 Reseñas y contenido

| # | Hallazgo | Clase | Quién |
|---|---|---|---|
| RS-1 | Cualquier usuario con sesión puede reseñar cualquier negocio **sin haberle comprado**. Decidir si se exige compra verificada; técnicamente, una RPC que valide un pedido entregado. | 🟠 | 📋 + 🛠️ |
| RS-2 | No hay moderación, reporte ni respuesta del negocio; tampoco hay reglas de publicación. **PENDIENTE DE DEFINIR.** | 🟡 | 📋 + 🛠️ |
| RS-3 | Ver DP-2 y DP-3 (calificaciones y reseñas fabricadas). | 🔴 | — |
| RS-4 | Las imágenes de producto se aceptan por URL libre desde el ERP: no hay control de licencia ni de hotlinking. Conviene subirlas a Supabase Storage con la declaración de derechos del vendedor. | 🟡 | 🛠️📋 |

### 2.8 Cuenta, sesión y roles

| # | Hallazgo | Clase | Quién |
|---|---|---|---|
| AC-1 | **No hay recuperación de contraseña.** Quien la olvida pierde el acceso y su historial. Requiere `resetPasswordForEmail`, una pantalla para la nueva contraseña y la URL de redirección configurada en Supabase Auth. **Hecho: «¿Olvidaste tu contraseña?» → enlace por correo → diálogo de nueva contraseña (mín. 8, confirmación) → `updateUser` + cierre de otras sesiones; enlaces vencidos explicados. Requiere `http://127.0.0.1:5501/**` y el dominio de producción en Auth → URL Configuration → Redirect URLs.** | ✅ (configurar 📋 Redirect URLs) | 🛠️ (+ configurar el panel) |
| AC-2 | Contraseña mínima de 6 caracteres (solo validada en el cliente) y "Leaked password protection" desactivada. Subir a 8 o más en Supabase Auth y activar la protección. | 🟠 | 📋 (panel) |
| AC-3 | Confirmación de correo: el registro pide revisar el correo; confirmar que está obligatoria en el panel y personalizar el remitente y la plantilla (hoy sale de Supabase). | 🟡 | 📋 |
| AC-4 | Sesiones: logout limpio, cierre por `SIGNED_OUT`, descarte de sesiones inválidas y rol leído del servidor (hecho y probado). | ✅ | — |
| AC-5 | **Roles del marketplace**: `empleado` puede editar productos y costos de **todas** las refaccionarias (el personal no está ligado a una). Si habrá vendedores terceros, hace falta separarlos por refaccionaria en RLS antes de darles acceso. | 🔴 antes de dar acceso a vendedores | 🛠️ + 📋 |
| AC-6 | No hay 2FA para cuentas con rol de personal. | 🟡 | 🛠️ |
| AC-7 | No hay bitácora de acciones administrativas; los ajustes de stock del ERP no generan `movimientos_inventario`. | 🟠 | 🛠️ |

### 2.9 Pagos futuros e información financiera

| # | Hallazgo | Clase | Quién |
|---|---|---|---|
| PG-1 | Al integrar el cobro: usar una pasarela con checkout alojado o tokenización. **Nunca** capturar ni guardar números de tarjeta en AutoTech (alcance PCI DSS). | 🟠 | 🛠️📋 (pasarela) |
| PG-2 | La confirmación de pago debe llegar **del servidor** (webhook firmado → Edge Function → `estado`/`metodo_pago`); el navegador nunca marca un pedido como pagado. Ya existe la columna `stripe_payment_intent_id` (única). | 🟠 | 🛠️ |
| PG-3 | Reembolsos, contracargos y conciliación con cada vendedor (si es marketplace): **PENDIENTE DE DEFINIR**. | 🟠 | 📋⚖️ |
| PG-4 | `productos_costos` (márgenes) solo los ve el personal (RLS verificado). | ✅ | — |

### 2.10 Accesibilidad

| # | Hallazgo | Clase | Quién |
|---|---|---|---|
| A11Y-1 | 43 campos de formulario sin etiqueta accesible (login, registro, checkout, búsqueda, Garage, ERP…). **Corregido hoy** (0 pendientes, medido en el navegador). | ✅ | — |
| A11Y-2 | 6 modales sin `role="dialog"`, `aria-modal` ni nombre. **Corregido hoy.** | ✅ | — |
| A11Y-3 | Opciones de entrega del checkout como `div` con `onclick` (no alcanzables con teclado). **Corregido**: ahora son botones con `aria-pressed`. | ✅ | — |
| A11Y-4 | Contraste: gris `zinc-600` a 2.6:1 y `zinc-500` a 4.1:1 en textos de 9–11 px. **Corregido**: 5.8:1 y 7.1:1. | ✅ | — |
| A11Y-5 | Botones de cierre "✕" sin nombre, botón de enviar del chat sin nombre, sin enlace "Saltar al catálogo". **Corregido.** | ✅ | — |
| A11Y-6 | `lang="es"` correcto; las 10 imágenes visibles tienen `alt`, pero es el nombre del producto aunque la foto no sea la pieza (ver DP-4). | 🟡 | 📋 |
| A11Y-7 | Pendiente de revisar a mano: orden de foco y regreso de foco en cada modal, el mapa Leaflet con teclado, avisos dinámicos (`aria-live`) en carrito y checkout, zoom al 200 %, y una prueba con NVDA/VoiceOver. | 🟡 | 🛠️ |
| A11Y-8 | Gran parte de la interfaz usa texto de 9–11 px. | 🟡 | 🛠️ |

### 2.11 Seguridad (estado)

| # | Hallazgo | Clase | Quién |
|---|---|---|---|
| SE-1 | La clave de Gemini estuvo servida por Live Server (nunca entró a git). **Rotarla** y cargar la nueva solo como secret. | 🔴 | 📋 |
| SE-2 | RLS endurecido, checkout en servidor, Edge Function con orígenes permitidos y advisors de seguridad limpios salvo los intencionales (hecho y verificado). | ✅ | — |
| SE-3 | Faltan cabeceras de seguridad del hosting: CSP, HSTS, X-Content-Type-Options y frame-ancestors. Hosting de producción **PENDIENTE DE DEFINIR**. | 🟠 | 🛠️📋 |
| SE-4 | Sin límite de frecuencia propio en el registro, el agente IA ni las RPC (solo los de Supabase). | 🟡 | 🛠️ |
| SE-5 | `ORIGENES_PERMITIDOS` del agente IA debe incluir el dominio de producción. | 🔴 al publicar | 📋 |

---

## 3. Inventario de datos personales y terceros (insumo para el aviso de privacidad)

Derivado del código; no es el aviso.

| Dato | Dónde se guarda | Para qué | Terceros que lo reciben |
|---|---|---|---|
| Correo, contraseña (hash) | Supabase Auth | Cuenta e inicio de sesión | Supabase (encargado; región us-west-2) |
| Nombre, correo, teléfono, rol | `profiles` | Perfil y autorización | Supabase |
| Ubicación GPS precisa | Navegador (memoria y `localStorage`, 7 días en el carrito); `sub_ordenes_envio.destino_gps_*` al comprar | Distancias, envío, auxilio vial | Supabase; **Nominatim** solo al pulsar «Usar mi GPS» en Mi Cuenta → Mis ubicaciones; Google Maps solo al pulsar «Ver en mapa» (ver §3.1) |
| Direcciones guardadas | `direcciones_clientes` | Destinos de entrega | Supabase |
| Vehículos y placas | `garage_vehiculos` | Compatibilidad de piezas | Supabase |
| Pedidos, partidas y destinos | `pedidos`, `sub_ordenes_envio`, `pedido_items`, `movimientos_inventario` | Compra, entrega e inventario | Supabase; vendedores (por definir qué ven) |
| Mensajes con el agente IA (texto y fotos) | Solo en memoria del navegador durante la sesión: el agente actual no los guarda. `mensajes_chat` (4 filas) es del chat anterior, que solo escribe si el agente no carga; `conversaciones_agente_ia` existe pero no se usa | Asesoría automatizada | **Groq** (principal) y **Google Gemini** (respaldo opcional) vía la Edge Function `asesor-ia`; Supabase (chat anterior) |
| Reseñas (nombre visible y comentario) | `resenas_ecosistema` | Reputación | Públicas para cualquier visitante |
| Dirección IP y agente de usuario | Registros de los proveedores | Entrega de la página y seguridad | Supabase, cdnjs (Cloudflare), jsDelivr, unpkg, cdn.tailwindcss.com, cdn.sheetjs.com, Google Fonts, MapTiler |
| Preferencias de origen, estrategia y taller | `localStorage` (`autotech_origen_v1`, `autotech_estrategia_v1`, `autotech_preferencia_recoger_v1`, `autotech_taller_destino_v1`) | Recordar elecciones | Ninguno |
| Carrito | `localStorage` (`autotech_cart_v1`, `autotech_cart_servicios_v1`, `autotech_cart_timestamp`) | Carrito entre visitas (7 días) | Ninguno |
| Sesión | `localStorage` (`sb-…-auth-token`), `sessionStorage` (`autotech:aviso-sesion`) | Mantener la sesión | Ninguno |

No hay cookies propias, analytics ni píxeles de publicidad.

### 3.1 Proveedores cartográficos (verificado con solicitudes reales, 2026-11-03)

| Proveedor | Cuándo | Solicitud | ¿Coordenadas exactas? | IP | Para qué |
|---|---|---|---|---|---|
| **MapTiler** (`api.maptiler.com`) | Al abrir el mapa del ecosistema | `/maps/dataviz-dark/{z}/{x}/{y}.png?key=…` (se observaron 6 teselas z=11 + prueba `0/0/0` + logo) | **No**: solo la cuadrícula de teselas. Si el mapa se centra en tu GPS (zoom ≥ 16) las teselas revelan la zona con ~1 km de precisión | Sí, y el origen del sitio (`Referer` estricto) | Dibujar el mapa base |
| **OpenStreetMap Nominatim** (`nominatim.openstreetmap.org/reverse`) | Solo al pulsar **«Usar mi GPS» en Mi Cuenta → Mis ubicaciones** (no al guardar ni al navegar) | `?format=json&lat={lat}&lon={lng}` con la precisión completa del GPS | **Sí** | Sí, y el origen del sitio | Autollenar la dirección escrita |
| **Google Maps** (`google.com/maps?q=lat,lng`) | Solo si se pulsa «Ver en mapa» en una ubicación guardada (abre pestaña nueva) | Coordenadas de esa ubicación en la URL | **Sí** (de la ubicación guardada) | Sí | Ver la ubicación en Google Maps |
| CDN y Google Fonts | Al cargar la página | Archivos estáticos | No | Sí | Estilos, tipografía, librerías |

Notas: el encabezado `User-Agent` que el código intenta enviar a Nominatim lo ignora el navegador (es un encabezado prohibido). El catálogo y el carrito **no** llaman a ningún geocodificador; las distancias se calculan en el navegador y en el servidor con Haversine.

---

## 4. Qué se puede hacer ya (técnico, sin decisiones de negocio)

Hecho (2026-11-03, bloques 3 y 4, sin commit):
- Accesibilidad: 43 etiquetas, 6 diálogos, botones de cierre, botón de enviar del chat, opciones de entrega como botones, contraste AA y enlace "Saltar al catálogo".
- Checkout: se retiró la promesa "Envío express 24h", se cambió el ícono de tarjeta, se quitaron los campos Ciudad y CP que se descartaban, y se agregó el aviso de que no hay cobro en línea.
- Catálogo: la etiqueta dice "Precio MXN + IVA".
- Registro: muestra dónde está el aviso de privacidad, o que falta.
- ERP: la imagen de respaldo es local (`via.placeholder.com` ya no existe).
- `docs/legal/`: estructuras de aviso de privacidad y términos con todo en PENDIENTE DE DEFINIR (no publicadas ni enlazadas).
- Recuperación de contraseña (AC-1), comprobante de pedido (CO-6), precio final con IVA (TC-2), sin ETA (TC-4), «Sin foto» (DP-4), aviso del agente IA (PR-7) y modo DEMO (§7).

Siguiente trabajo técnico, sin esperar decisiones:
1. **CK-3** Autoalojar fuentes y librerías y compilar Tailwind.
2. **AC-7** Registrar en `movimientos_inventario` los ajustes de stock del ERP.
3. **PR-10** Borrar del carrito las coordenadas GPS al cerrar sesión.
4. **A11Y-7** Revisión manual de foco en modales y mapa.

Requieren primero una decisión, pero la parte técnica es directa:
- **DP-1 a DP-3** Limpieza de datos semilla (negocios, calificaciones, reseñas): necesito tu visto bueno.
- **CO-3** RPC de cancelación con devolución de stock: necesita la política.
- **RS-1** Reseñas solo con compra verificada: necesita la decisión.
- **AC-5** RLS por refaccionaria: necesita el modelo de vendedores.
- **PR-3** Eliminación de cuenta en autoservicio: necesita la política de retención de PR-4.

## 5. Qué necesita tu decisión o datos legales

1. Razón social, RFC, domicilio, teléfono y correo de atención (ID-1).
2. Papel de AutoTech: vendedor, intermediario o ambos; y quién responde por la pieza, la garantía y la factura (ID-2, CO-5, CO-7).
3. Nombre comercial y titular de la marca (ID-3).
4. Destino de los datos semilla: ¿alguno de los 10 negocios es real y dio su consentimiento? (DP-1).
5. Si los precios en la base son netos o incluyen IVA; tasa por zona (TC-2, TC-6).
6. Tarifas de envío y si existe un servicio Express con tiempos garantizados (TC-3, TC-4).
7. Forma y momento de pago, y pasarela (CO-1, PG-1).
8. Flujo del pedido después de confirmar y quién lo mueve (CO-2).
9. Políticas de cancelación, devolución y garantía (CO-3 a CO-5).
10. Responsable de datos personales, medio ARCO, plazos de conservación y consentimiento para mercadotecnia (PR-1 a PR-4, PR-8).
11. Proveedor de geocodificación (PR-6) y aceptación de los proveedores de IA del chat (Groq y, opcionalmente, Google Gemini) (PR-5, PR-7).
12. Reglas de reseñas: compra verificada y moderación (RS-1, RS-2).
13. Contrato y condiciones para negocios, y si se cobrará comisión (ID-4).
14. Dominio y hosting de producción (SE-3, SE-5).

## 6. Orden sugerido

1. Decisiones 1, 2, 4, 5 y 6 → con eso se escriben el aviso y los términos (con abogado) y se limpia el directorio.
2. Trabajo técnico del §4 (AC-1, CO-6, DP-4, TC-4, PR-7) en paralelo.
3. Publicar aviso y términos → llenar `CONFIG_NEGOCIO` → la UI los enlaza sola (registro, pie de página, sección legal).
4. Políticas de compra (CO-1 a CO-5) → cancelación técnica y comprobante final.
5. Antes de cobrar: pasarela, webhook firmado, CFDI y retención.

## 7. Modo demostración

- Interruptor: `public.configuracion_publica` (`clave = 'modo_demo'`), solo editable desde el SQL Editor. Esquema: `supabase/migrations/20261103_modo_demo.sql` (arranca en `false`). Datos de este proyecto: `supabase/datos/20261103_marcar_datos_demo.sql` (lo enciende).
- **Encendido** (este proyecto): banner permanente «MODO DEMOSTRACIÓN», aviso en checkout y comprobante; los datos `es_demo` se ven y se pueden comprar; los pedidos quedan `es_demo = true`.
- **Apagado** (producción): RLS oculta productos, sucursales, establecimientos y reseñas `es_demo`, y `checkout_*` los rechaza (`producto_no_disponible` / `destino_invalido` / `servicio_no_disponible`). Probado en `tests/modo-demo.test.mjs`.
- Datos demo vigentes: 3 refaccionarias, 7 establecimientos, 13 productos y 3 reseñas, todos con prefijo «DEMO ·» y sin RFC, razón social, teléfonos, correos ni domicilios reales; coordenadas conservadas para calcular distancias.
- Antes de lanzar: `UPDATE public.configuracion_publica SET valor = 'false', actualizado_en = now() WHERE clave = 'modo_demo';` y, cuando haya negocios reales, borrar las filas `es_demo` (decisión 📋).

## 8. Nuevos pendientes detectados

| # | Hallazgo | Clase | Quién |
|---|---|---|---|
| NV-1 | Los correos de Auth (recuperación, confirmación) salen de `noreply@mail.app.supabase.io` con límite de envíos del SMTP compartido. Configurar SMTP propio y plantillas en español con la identidad de AutoTech. | 🔴 | 📋 + 🛠️ |
| NV-2 | Copias de marketing sin respaldo en el héroe: «Sistema de inventario en tiempo real», «Precios directos de almacén», «+10 Refaccionarias y Talleres en Vivo» (con modo demo cuenta negocios ficticios). Revisar con datos reales. | 🟠 | 📋 |
| NV-4 | Groq es un nuevo encargado (EE. UU.) que recibe texto y fotos del chat; declararlo en el aviso y revisar sus términos de retención de datos. Qwen 3.8 está en **preview** en Groq (puede retirarse con poco aviso). | 🔴 para activar el agente | ⚖️📋 |
| NV-5 | Capacidad del agente IA: la cuenta de Groq tiene 8k tokens/min, 1k solicitudes/día y 200k tokens/día por modelo, compartidos por todos los usuarios. Medido: un pedido de 3 piezas usa ~24k tokens (~3 min de cuota). Hace falta subir el plan o cuota de Groq, o añadir otro proveedor, antes de abrir el agente al público. | 🔴 para activar el agente | 💰 |
| NV-3 | Por redondeo al centavo, la suma de varias líneas con IVA puede diferir en centavos del total del servidor (el total cobrado es siempre el del servidor). | ⚪ | — |

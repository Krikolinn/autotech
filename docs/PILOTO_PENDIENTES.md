# Pendientes del piloto AutoTech 1.0

Lista de preparación. Cada bloque requiere autorización explícita del dueño antes de ejecutarse. Ninguno se ha iniciado.

## 1. Correos reales de notificación
Ya existe (local, probado): despachador `enviar-notificaciones`, webhook firmado `webhook-correo`, outbox con
antigüedad máxima (360 min), tope diario (90) y revalidación al reclamar.

Necesita del dueño:
- Dominio propio (ver bloque 4).
- Cuenta de Resend. El plan gratuito, sujeto a sus límites vigentes, alcanza para el piloto.
- Verificar SPF, DKIM y DMARC.

Pasos técnicos, cada uno autorizado:
1. Secretos en Supabase.
2. Desplegar las 2 funciones.
3. Registrar el webhook.
4. Tercer cron (cada 1–5 min).
5. Encender el canal de correo.
6. Prueba con cuentas DEMO.

Riesgo: entregabilidad sin dominio propio. No usar el SMTP de Supabase Auth.

## 2. Panel de capacidades y cobertura del prestador
Hoy la cobertura, las categorías y la disponibilidad existen en BD (20261110–11), pero la edición por el propio
negocio es limitada.

Alcance mínimo:
- Categorías que atiende y radio de cobertura sobre un mapa.
- Horario y disponibilidad.
- Vista previa de «en qué solicitudes aparecerías».
- Validaciones de servidor.
- Auditoría.
- Actividades reguladas (grúa) solo con aprobación.

Tamaño: 1 migración + UI + pruebas.

## 3. Correcciones móviles (P0/P1)
Revisión a 360–414 px de:
- catálogo, carrito y checkout;
- mapa de destino;
- solicitud SRV y contacto;
- ERP de pedidos;
- campana.

También:
- objetivos táctiles de 44 px;
- teclado que no tape campos;
- diálogos nativos (`confirm`/`prompt`) reemplazados por modales propios, porque algunos navegadores móviles los bloquean.

Prueba en un navegador real además del panel.

## 4. Dominio y publicación HTTPS
Decisiones del dueño:
- dominio (compra);
- hosting estático, por ejemplo Netlify, Cloudflare Pages o Vercel, en plan gratuito.

Técnicas:
- HTTPS obligatorio;
- URL del sitio y redirecciones en Supabase Auth;
- CSP y cabeceras;
- versionado de assets (pendiente);
- `SITE_URL` en las plantillas de correo.

Sin publicar hasta tener aviso de privacidad y términos.

## 5. Aviso de privacidad, acuerdos y comisiones
Documentos que requieren revisión legal (no los redacta el equipo técnico como definitivos):
- Aviso de privacidad integral. Base técnica en `docs/PRIVACIDAD_CONTACTO_SERVICIO.md` y en los flujos de ubicación,
  pedidos y alta comercial.
- Términos y condiciones de uso para clientes.
- Contrato o acuerdo con negocios: comisiones, responsabilidades, cancelaciones, reembolsos, reclamaciones.

Comisiones vigentes en BD (20261106): confirmar los porcentajes con el dueño antes de cobrar.

## 6. Obligaciones fiscales antes de cobrar
Para revisión con contador. No es asesoría fiscal:
- Régimen del operador de la plataforma.
- Obligaciones de plataformas digitales de intermediación (retenciones de ISR/IVA a vendedores y prestadores
  personas físicas; informes al SAT).
- Emisión de CFDI por comisión.
- Pasarela de pago y conciliación (la tabla de datos fiscales existe desde 20261108).

Nada se cobra hoy: los pedidos nacen sin método de pago.

## Orden sugerido
1. Aviso de privacidad, términos y revisión fiscal: en paralelo y externos.
2. Correcciones móviles.
3. Panel de cobertura.
4. Dominio y HTTPS.
5. Correo real.
6. Piloto con negocios reales verificados (no DEMO).

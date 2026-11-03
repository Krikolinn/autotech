# Aviso de privacidad — ESTRUCTURA (no publicar)

> **BORRADOR TÉCNICO.** Solo indica qué secciones debe tener el aviso y de dónde salen los datos técnicos. No contiene texto legal ni datos del responsable. Lo redacta y valida un abogado con la ley vigente (LFPDPPP publicada en 2025; confirmar artículos y autoridad).
>
> Cuando esté publicado: subirlo como página, poner su URL en `CONFIG_NEGOCIO.urlPrivacidad` (`config-publica.js`) y la app lo enlazará en el registro, el pie de página y la sección legal.

## 1. Identidad y domicilio del responsable
- Razón social: **PENDIENTE DE DEFINIR**
- Domicilio: **PENDIENTE DE DEFINIR**
- Contacto del responsable o departamento de datos personales: **PENDIENTE DE DEFINIR**

## 2. Datos personales que se recaban
Ver `CHECKLIST_LANZAMIENTO_AUTOTECH.md` §3 (inventario derivado del código): cuenta, perfil, ubicación GPS, direcciones, vehículos y placas, pedidos, reseñas, mensajes al agente IA, IP y agente de usuario.
- ¿Datos sensibles? **PENDIENTE DE CONFIRMAR** (en principio, no).
- ¿Datos patrimoniales o financieros? Hoy no (no hay cobro). Cambia al integrar pagos.

## 3. Finalidades
- Primarias (necesarias para el servicio): **PENDIENTE DE DEFINIR** — p. ej. cuenta, cálculo de envío, pedidos, entrega.
- Secundarias (mercadotecnia, estadística, etc.): **PENDIENTE DE DEFINIR** y mecanismo para negarse.

## 4. Transferencias y remisiones
Proveedores identificados en el código (§3 del checklist): Supabase, Groq y Google (Gemini, opcional) para el agente IA, OpenStreetMap Nominatim, MapTiler y CDN (Cloudflare/cdnjs, jsDelivr, unpkg, Tailwind, SheetJS, Google Fonts).
- Vendedores, talleres y grúas que reciben datos del pedido: **PENDIENTE DE DEFINIR** (depende del papel de AutoTech).
- Transferencias internacionales: **PENDIENTE DE VALIDAR**.

## 5. Derechos ARCO y revocación del consentimiento
- Medio para solicitarlos: **PENDIENTE DE DEFINIR**
- Plazos de respuesta e información que debe acompañar la solicitud: **PENDIENTE DE DEFINIR**

## 6. Limitación del uso o divulgación
**PENDIENTE DE DEFINIR**

## 7. Tecnologías de rastreo
Hoy no hay cookies propias, analytics ni píxeles; solo almacenamiento local necesario (claves listadas en el §3 del checklist). Redacción: **PENDIENTE**.

## 8. Conservación de los datos
Plazos por tipo de dato: **PENDIENTE DE DEFINIR** (ver PR-4).

## 9. Cambios al aviso
Medio para notificarlos: **PENDIENTE DE DEFINIR**

## 10. Fecha de última actualización
**PENDIENTE**

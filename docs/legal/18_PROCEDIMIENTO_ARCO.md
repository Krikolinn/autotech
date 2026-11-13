# 18 — Procedimiento de derechos ARCO (resumen para revisión)

> Implementación técnica completa en `docs/PRIVACIDAD_OPERATIVA.md` (migración 20261122). Plazos legales según
> `02_MARCO_LEGAL.md` §1 (LFPDPPP 2025): respuesta en 20 días hábiles y efectividad en 15, ampliables una vez.
> **[CONFIRMAR CON ABOGADO]** responsable designado, canal oficial y medios de identificación.

1. **Solicitud:** el titular la presenta desde «Privacidad y mis datos» (`arco_crear_solicitud`): acceso,
   rectificación, cancelación, oposición o revocación. Ampliación de plazo con motivo (`arco_ampliar_plazo`).
2. **Atención:** la atiende una persona con permiso `atender_arco`. Cada evento queda en `historial_solicitud_arco`.
3. **Acceso:** la exportación (`mis_datos_personales`) incluye desde 20261128 los datos de Delivery del titular:
   - perfil;
   - vehículos;
   - metadatos de documentos, sin rutas;
   - vínculos;
   - entregas con su ubicación;
   - liquidaciones;
   - accesos administrativos a sus documentos, sin identificar a quien accedió.
4. **Cancelación:**
   - primero se bloquean los datos durante el plazo de prescripción (`16_CONSERVACION_ELIMINACION_DATOS.md`) y
     después se suprimen;
   - liquidaciones y condiciones económicas se conservan bloqueadas por obligación fiscal [CONFIRMAR plazo].
5. **Revocación del consentimiento de ubicación del repartidor:** clave `consentimiento_ubicacion_repartidor`
   (20261128).
   - **[PENDIENTE]** Al revocarlo, deja de poder aceptar entregas, porque la ubicación durante la entrega es
     necesaria para el servicio.
   - El abogado debe definir si esa ubicación es consentimiento o relación jurídica (LFPDPPP art. 9, fr. IV).

**Brecha conocida:** la anonimización de 20261122 todavía no cubre las tablas de Delivery (teléfono, nombre público,
coordenadas). Se implementa cuando estén definidos los plazos de conservación.

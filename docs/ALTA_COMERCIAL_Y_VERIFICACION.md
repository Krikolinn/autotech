# Alta comercial y verificación de negocios — AutoTech 1.0

Estado: diseño aprobado para implementación local (migraciones 20261114 y 20261115, pendientes de autorización para
producción). Este documento no es un aviso legal ni afirma requisitos regulatorios concretos.

## Principios
1. Todo usuario nuevo es **cliente** (`profiles.rol = 'cliente'`) y conserva siempre la capacidad de comprar y pedir
   auxilio, aunque después gestione negocios.
2. **Declarar no es estar verificado.** Las actividades que el solicitante marca son una declaración; solo el
   superadmin, tras comprobarlas, convierte una parte (o todas) en negocios, membresías y capacidades.
3. **Ningún privilegio sale del frontend.** El cliente solo llama RPC `SECURITY DEFINER` que validan en el servidor;
   las tablas nuevas no aceptan escrituras directas y la RLS limita la lectura al solicitante y al superadmin.
4. **Nada ficticio presentado como real.** Los negocios DEMO siguen marcados; una solicitud real nunca crea un negocio
   DEMO ni uno visible antes de aprobarse.
5. **Sin documentación personal sensible** (identificaciones, CURP, comprobantes) hasta tener aviso de privacidad y
   controles de resguardo. La documentación se revisa fuera de la plataforma y solo se registra su resultado.

## Flujo de la solicitud
```
borrador ──enviar──▶ enviada ──tomar──▶ en_revision ──aprobar──▶ aprobada ⇄ suspendida
    ▲                   │                     │                      │            │
    └─────retirar───────┘                     └──rechazar──▶ rechazada └─revocar─▶ revocada (final)
```
- Un propietario puede tener varias solicitudes (una por establecimiento) y cada una varias actividades.
- Límite anti-abuso: 5 solicitudes abiertas por usuario.
- Cada transición queda en `historial_alta_comercial` y las decisiones del superadmin en `auditoria_administrativa`.
  El solicitante ve su historial sin el identificador del revisor.

## Actividades (configurables por el superadmin)
| Actividad | Se convierte en | Capacidades verificadas | Regulada |
|---|---|---|---|
| Refacciones | refaccionaria + membresía admin | — | no |
| Taller mecánico | establecimiento `taller_mecanico` | diagnóstico presencial | no |
| Vulcanizadora | establecimiento `vulcanizadora` | cambio de llanta | no |
| Grúas | establecimiento `grua` | grúa, traslado a taller | **sí** |
| Mecánica móvil | establecimiento `taller_mecanico` a domicilio | mecánica móvil menor, batería | no |
| Autoeléctrico | establecimiento `electrico_automotriz` | batería | no |
| Entrega de refacciones | se declara; aún no hay módulo que activar | — | por definir |
| Otro | se declara; revisión manual | — | por definir |

## Verificación (panel del superadmin)
Al tomar una solicitud se crea una lista de comprobación; cada aspecto queda `pendiente`, `verificado`, `no_aplica` o
`rechazado`, con nota breve (sin datos sensibles), autor y fecha.

| Aspecto | Qué se comprueba | Necesario para aprobar |
|---|---|---|
| Identidad | Que el solicitante es quien dice (videollamada o visita; no se guarda la identificación) | siempre |
| Relación con el negocio | Propietario, representante legal o encargado autorizado | siempre |
| Ubicación | Que el punto del mapa corresponde al establecimiento | siempre |
| Actividades | Que realmente ofrece lo que declara | siempre |
| Cobertura | Radio de servicio razonable para sus medios | si aprueba servicios |
| Documentación | Lo aplicable a su giro, revisado fuera de la plataforma | verificado o no aplica |
| Permisos especiales | Permisos, seguros y autorizaciones de grúas u otras actividades reguladas según su jurisdicción | si aprueba una regulada |

La aprobación exige que todo lo necesario esté verificado; el servidor lo comprueba (no la interfaz). El revisor no
puede aprobar su propia solicitud. Aprobar crea exclusivamente lo aprobado; suspender desactiva negocio, visibilidad y
membresías sin borrar nada; revocar es definitivo.

## Inventario, servicios y calidad (fase 4)
Ya existe:
- La refaccionaria debe **confirmar cada reserva** dentro de su plazo; sin respuesta la reserva vence sola
  («Sin respuesta del negocio») y el stock se libera. El rechazo exige motivo.
- El prestador declara disponibilidad con vigencia máxima (`disponibilidad_horas_max`) y su cobertura.
- Código de entrega / cierre de 6 dígitos con intentos limitados; el negocio informa si cobró.

Medidas propuestas (proporcionadas, sin garantizar productos ni reparaciones):
1. **Indicadores por negocio** calculados del historial existente: tasa de rechazo por faltante, reservas vencidas sin
   respuesta, cancelaciones del cliente, servicios sin completar. Umbrales revisados por el superadmin, nunca
   sanciones automáticas.
2. **Incidencias** (`incidencias_operacion`, pendiente): queja del cliente ligada a un pedido o servicio (faltante,
   calidad, trato, cobro distinto), respuesta del negocio y resolución del superadmin, con historial. Sin texto
   público hasta moderarse.
3. **Verificación posterior**: revisión periódica o por incidencias (re-verificar ubicación, capacidades, permisos);
   `admin_verificar_capacidad` ya permite retirar una capacidad concreta sin suspender todo el negocio.
4. **Inventario confiable**: la reserva confirma existencia física; los rechazos por faltante alimentan el indicador 1.
   Para importaciones masivas se recomienda una RPC atómica (hoy la importación desde Excel escribe fila por fila desde
   el navegador).
5. **Lenguaje honesto**: AutoTech informa que los negocios fueron verificados en los aspectos listados y en la fecha
   indicada; no garantiza piezas, precios ni reparaciones, que son responsabilidad de cada negocio.

## Pendiente antes de producción
- Autorización específica para aplicar 20261114 y 20261115.
- Aviso de privacidad y términos para negocios (redacción profesional).
- Procedimiento operativo de verificación (quién, cómo y con qué evidencia fuera de la plataforma).
- Requisitos por jurisdicción para grúas y otras actividades reguladas, definidos con asesoría.

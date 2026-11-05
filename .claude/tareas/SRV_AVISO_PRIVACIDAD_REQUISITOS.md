# Auxilio vial — requisitos del aviso de privacidad para compartir ubicación (⚖️ revisión profesional obligatoria)

Estado: lista de requisitos técnicos y de contenido para que un profesional redacte el aviso. NO es un texto legal y no
sustituye asesoría. No se inventan datos de AutoTech (razón social, domicilio, RFC, contacto del responsable): quedan como
campos pendientes del usuario. Marco a confirmar por el profesional: ley mexicana de protección de datos personales en
posesión de particulares vigente y sus lineamientos.

## Qué datos trata el flujo (inventario real del código)
| Dato | Dónde | Quién lo ve | Conservación actual |
|---|---|---|---|
| Ubicación precisa (lat/lng) | `solicitudes_servicio` | Cliente; superadmin; el prestador asignado y su personal SOLO mientras la solicitud está aceptada / en camino / en servicio | Precisa hasta 30 días después del cierre (provisional, `retencion_ubicacion_dias`); después se redondea a ~1 km |
| Referencia de ubicación (texto libre) | `solicitudes_servicio` | Igual que la ubicación | Se borra a los 30 días del cierre |
| Distancia aproximada (redondeada a 1 km desde el centro de cobertura) | RPC de bandeja | Prestadores elegibles antes de aceptar | No se almacena |
| Descripción del problema | `solicitudes_servicio` | Prestadores elegibles (antes de aceptar) y asignado | Sin plazo definido (📋) |
| Banderas de seguridad (vía rápida, peligro) | `solicitudes_servicio` | Prestadores elegibles | Sin plazo definido (📋) |
| Identidad del cliente (cuenta) | `cliente_id` | Nunca se envía al prestador por la bandeja | Ligada a la cuenta |
| Historial de estados (actor, motivo) | `historial_solicitud_servicio` | Cliente, asignado, superadmin | Sin coordenadas; conservación como auditoría |
| Código de cierre | `codigos_cierre_servicio` | Solo el cliente (RPC); nunca por tabla | Queda marcado como usado |

## Contenido mínimo que el aviso debe cubrir (para el redactor)
1. Identidad y domicilio del responsable — **pendiente del usuario** (no inventar).
2. Datos que se recaban (tabla anterior) y que la ubicación se obtiene por GPS del dispositivo o por un punto elegido en el mapa,
   solo cuando el cliente envía una solicitud (no hay rastreo continuo).
3. Finalidades primarias: conectar al cliente con un prestador independiente que él elige; permitir que el prestador asignado
   llegue al lugar; registrar el cierre y la comisión. Finalidades secundarias: ninguna implementada (si se agregan, requieren
   mecanismo de negativa).
4. Transferencia/remisión al prestador: la ubicación precisa se comparte SOLO con el prestador cuya oferta el cliente acepta
   (y su personal autorizado), durante el servicio. Los prestadores son negocios independientes, no empleados de AutoTech.
5. Plazos de conservación y minimización (30 días provisional → ~1 km; referencia eliminada).
6. Medios para ejercer derechos de acceso, rectificación, cancelación y oposición, y para revocar el consentimiento —
   **pendiente**: canal y responsable (no inventar correo ni teléfono).
7. Cambios al aviso y cómo se informan.
8. Uso de servicios de terceros: el enlace de ubicación que ve el prestador asignado abre la app de mapas de SU dispositivo
   (`geo:`) — AutoTech no envía las coordenadas a terceros desde la página; el prestador decide qué app usa.
9. Menores de edad / datos de terceros: el formulario pide no incluir datos personales en la descripción.

## Requisitos técnicos ya implementados / por implementar
- ✅ Consentimiento explícito previo (casilla «Autorizo compartir mi ubicación precisa solo con el prestador cuya oferta yo
  acepte») y confirmación adicional al aceptar una oferta.
- ✅ Permisos en el servidor (RLS + RPC): antes de aceptar, el prestador no recibe coordenadas, referencia ni identidad.
- ✅ Acceso del prestador limitado a estados activos; minimización programada (pg_cron) a los 30 días.
- ✅ Sin coordenadas en mensajes de error, historial ni auditoría; las coordenadas viajan en el cuerpo POST (no en la URL).
- 📋 Enlazar el aviso simplificado junto a la casilla de consentimiento (requiere el texto aprobado).
- 📋 Definir conservación de descripción y banderas; procedimiento de supresión a solicitud del titular.
- 📋 Confirmar con el profesional si la ubicación en una emergencia requiere tratamiento adicional.

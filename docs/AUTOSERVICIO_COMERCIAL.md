# Autoservicio comercial con verificación progresiva — AutoTech 1.0

Objetivo: que AutoTech crezca a cientos o miles de negocios sin que el superadmin apruebe cada operación. El
superadmin define políticas, administra operadores internos y resuelve excepciones; el resto lo hacen el negocio
(autoservicio), el motor de reglas (decisiones repetibles) y los revisores internos (casos dudosos).

## Estado de partida (producción, 20261115)
- Cualquier usuario crea solicitudes con varias actividades (borrador → enviada).
- **Dependencias innecesarias del superadmin hoy:** tomar cada solicitud, marcar cada verificación, aprobar, suspender,
  asignar y revocar personal (`admin_asignar_personal*`), verificar capacidades, configurar actividades. Todo pasa por
  `privado.es_superadmin()`.
- La aprobación crea negocios `es_demo = false`: una solicitud de prueba no puede aprobarse sin crear un negocio público
  real (limitación que AUTO-1 corrige).

## Capas de evidencia (nunca se mezclan)
| Nivel | Significado | Ejemplo | Puede aprobar por sí solo |
|---|---|---|---|
| Formato | El dato tiene forma válida | RFC con estructura válida, teléfono de 10 dígitos | Nunca |
| Declaración | El usuario afirma algo | «Soy propietario», «tengo permiso de grúa» | Nunca |
| Verificación independiente | Una fuente confiable lo confirma | Correo confirmado por Supabase Auth; código SMS; consulta a padrón oficial | Solo si la regla lo permite expresamente |
| Aprobación comercial | AutoTech autoriza operar | Decisión del motor o de un revisor | — |

La salida de un modelo de IA nunca cuenta como verificación independiente.

## Motor de reglas (AUTO-3)
- Tabla `reglas_verificacion` versionada (clave, versión, actividad/jurisdicción a la que aplica, condición declarativa
  en jsonb, resultado `autoaprobar | revisar | bloquear`, prioridad, activa). Las condiciones se evalúan en SQL contra
  hechos calculados (`hechos_solicitud`): correo verificado, teléfono verificado, campos completos, duplicados,
  formato RFC, coherencia de ubicación, requisitos de la actividad, historial de suspensiones/reclamaciones.
- Cada evaluación queda en `decisiones_verificacion` (solicitud, regla y versión, hechos usados, resultado, fecha,
  ejecutor «sistema» o usuario). Inmutable.
- Resultado combinado: cualquier `bloquear` gana; si no, cualquier `revisar`; solo si todas las reglas aplicables dicen
  `autoaprobar` **y** la política global lo permite, se autoaprueba.
- Interruptor global `politica_autoaprobacion` en configuración, **apagado**, y por actividad. Las actividades
  reguladas (grúa, servicio en carretera) tienen autoaprobación prohibida por diseño (restricción, no solo dato).

## Bandeja de excepciones y roles internos (AUTO-3)
- Roles internos por permiso, no por `profiles.rol`: `operadores_internos(usuario_id, permiso, otorgado_por, vigente)`
  con permisos `revisar_negocios`, `revisar_prestadores`, `soporte_pedidos`, `disputas`, `supervisor_operaciones`.
  Solo el superadmin los otorga; nadie se los otorga a sí mismo.
- Las RPC de revisión aceptan superadmin **o** el permiso correspondiente. Aprobaciones de riesgo alto (actividad
  regulada, señales de riesgo) exigen **doble aprobación** de dos personas distintas, ninguna el solicitante.
- Bandeja: solicitudes con resultado `revisar`, ordenadas por antigüedad y riesgo, con las decisiones del motor.

## Autoservicio del negocio aprobado (AUTO-2)
- Invitaciones: el admin del negocio invita por correo con rol `empleado` o `admin` del negocio; token aleatorio de un
  solo uso, guardado como hash, vencimiento (p. ej. 7 días), aceptación solo por la cuenta cuyo correo verificado
  coincide. Revocar y listar personal del propio negocio, con auditoría. Nada de esto toca roles globales ni negocios
  ajenos. El superadmin ya no interviene en altas de empleados.
- Sucursales: hoy cada refaccionaria es una ubicación; varias sucursales = varios negocios del mismo propietario,
  cada uno con su solicitud. Un modelo de grupo empresarial queda para después.

## Preparación privada (AUTO-1)
- Un negocio aprobado nace **sin publicar** hasta que el propio negocio confirme que tiene horario y catálogo listos
  (o el motor lo decida); mientras tanto el dueño prepara catálogo, horario, capacidades y cobertura sin aparecer en
  búsquedas ni recibir pedidos.
- DEMO de extremo a extremo: `solicitudes_alta_comercial.es_demo` (solo superadmin/operador puede marcarla); la
  aprobación hereda `es_demo` en refaccionaria/establecimiento; suspensión y revocación lo conservan; un negocio DEMO
  nunca aparece como verificado real.

## Qué se automatiza sin servicios de pago
Correo verificado (Supabase Auth), campos obligatorios y consistencia, formato de RFC/CURP/teléfono, duplicados
(mismo usuario/nombre/ubicación cercana/teléfono), coherencia de coordenadas con la zona piloto, requisitos por
actividad, historial interno de suspensiones y reclamaciones, límites de frecuencia.

## Qué requiere proveedores externos (no integrados)
Verificación de teléfono por SMS/WhatsApp, validación de RFC contra el padrón del SAT / constancia de situación fiscal,
verificación de identidad con documento y prueba de vida, comprobación de permisos de grúa ante la autoridad
correspondiente, comprobante de domicilio. Hasta integrarlos, esos aspectos quedan en revisión humana.

## Qué debe seguir siendo humano
Actividades reguladas; casos con señales de riesgo o datos contradictorios; reactivaciones tras suspensión;
otorgar permisos internos; cambiar reglas del motor y encender la autoaprobación; disputas y fraude.

## Etapas
1. EXCEL-1 (inventario atómico) — 20261116.
2. AUTO-1 DEMO de extremo a extremo + publicación diferida — 20261117.
3. AUTO-2 invitaciones de empleados — 20261118.
4. AUTO-3 motor de reglas, operadores internos, doble aprobación y bandeja — 20261119.
Todas locales hasta autorización específica; la autoaprobación queda apagada.

# 10 — Matriz de datos personales (para revisión jurídica)

> Fundamentos con referencia a la LFPDPPP 2025 (arts. 7–9, 35–36), **sujetos a confirmación del abogado**.
> «Contrato» = necesario para la relación jurídica con el titular (art. 9, fr. IV; art. 36, fr. IV y VII).
> Conservación «[PD]» = [PENDIENTE DE DEFINIR con fundamento legal o fiscal].

## A. Titulares y figuras
| Titular | Quién es | AutoTech actúa como | Otros actores |
|---|---|---|---|
| Cliente | Persona que compra o pide auxilio | Responsable | Refaccionaria y prestador: posibles responsables independientes al recibir los datos [CONFIRMAR] |
| Propietario o representante de negocio | Quien solicita el alta | Responsable | — |
| Empleado de negocio | Personal invitado por el negocio | Responsable de la cuenta [CONFIRMAR: ¿encargado del negocio para la gestión de su personal?] | El negocio, empleador y responsable de su relación laboral |
| Prestador persona física | Mecánico o grúa individual | Responsable | — |
| Personal interno de AutoTech | Superadmin y operadores | Responsable (relación laboral o de servicios) | — |

**Encargados de AutoTech** [CONFIRMAR contratos y cláusulas de remisión]:
- Supabase (EE. UU.): base de datos, autenticación y funciones.
- MapTiler y OSM Nominatim: mapas y geocodificación inversa.
- Groq y Google: asistente de IA.
- Resend (EE. UU.): correo, pendiente de activar.
- CDN de bibliotecas y fuentes: IP del visitante.

## B. Matriz
| Dato | Titular | Finalidad | Quién lo consulta | Se comparte con tercero | Fundamento / consentimiento | Conservación | Eliminación / anonimización | Respaldos |
|---|---|---|---|---|---|---|---|---|
| Correo, nombre, teléfono de perfil | Todos | Cuenta, avisos, contacto | Titular; superadmin (búsqueda por correo para administrar) | No | Contrato | Mientras la cuenta exista + bloqueo [PD] | Manual por solicitud (no hay botón) | Copias del proveedor hasta expirar |
| Contraseña | Todos | Autenticación | Nadie (hash del proveedor de autenticación) | No | Contrato | Mientras la cuenta exista | Al eliminar la cuenta | Ídem |
| Direcciones guardadas con coordenadas | Cliente | Entregas, origen de auxilio | Titular | Solo el destino del pedido, con la refaccionaria | Contrato | Hasta que el titular las borre | Botón eliminar (I) | Ídem |
| Vehículos (marca, modelo, año, **placas**) | Cliente | Compatibilidad de piezas | Titular | No | Contrato / tácito [CONFIRMAR: ¿son necesarias las placas?] | Hasta que las borre | Botón eliminar (I) | Ídem |
| Pedidos (productos, importes, modalidad, destino, GPS de destino) | Cliente | Cumplir el pedido, aclaraciones, comisiones | Titular; personal de la refaccionaria; superadmin | Refaccionaria | Contrato | [PD] (propuesta: plazo fiscal y de prescripción) | No hay minimización del destino [PENDIENTE técnico] | Ídem |
| Código de entrega | Cliente | Confirmar la entrega | Titular; el negocio lo captura | Refaccionaria (al recibirlo) | Contrato | Con el pedido | — | Ídem |
| **Ubicación precisa de auxilio** | Cliente | Prestar el servicio | Titular; prestador asignado (tras aceptar); superadmin (supervisión) [CONFIRMAR alcance] | Prestador asignado | Contrato + aviso explícito al aceptar; emergencia (art. 9, fr. V) [CONFIRMAR] | Precisa hasta **30 días** después del cierre | Redondeo a ~1 km y borrado de la referencia (I, cron) | Precisa en respaldos hasta expirar |
| Descripción del problema (texto libre) | Cliente | Ofertas | Prestadores elegibles; asignado | Prestadores elegibles | Contrato | [PD] | No se minimiza [PENDIENTE técnico]; riesgo de datos sensibles escritos por el usuario | Ídem |
| **Teléfono compartido** | Cliente | Coordinar el servicio | Personal activo del prestador asignado | Prestador asignado | **Consentimiento expreso por servicio**, revocable | Hasta retirarlo o cerrar el servicio | Borrado en el servidor (I) | Hasta expirar el respaldo |
| Registro de consultas del teléfono | Cliente / personal | Auditoría | Uso interno ante disputas | No | Interés en defensa de derechos [CONFIRMAR] | [PD] | — | Ídem |
| Mensajes rápidos | Cliente / prestador | Coordinación | Ambas partes | No | Contrato | [PD] | — | Ídem |
| Reseñas (nombre mostrado, comentario) | Cliente | Reputación de negocios | Público | Público | Tácito al publicar [CONFIRMAR] | Hasta retiro | Manual | Ídem |
| Conversaciones con el asistente de IA, fotos, NIV | Cliente | Sugerir piezas | Proveedor de IA externo durante el procesamiento | Groq / Google (encargados) [CONFIRMAR sus términos de retención y entrenamiento] | Tácito al usar la función opcional [CONFIRMAR] | AutoTech no las almacena; la función solo registra métricas sin contenido (proveedor, latencia, resultado). El historial vive en la pestaña del navegador | — | — |
| Chat heredado (`mensajes_chat`: mensaje del cliente y respuesta) | Cliente | Respaldo del asistente si su módulo no carga | Titular | No | Tácito al usar [CONFIRMAR] | **Se guardaba sin plazo** (4 filas en producción); el diseño 20261122 deja de guardarlo | Exportación y supresión al anonimizar; purga histórica requiere autorización | Ídem |
| Tablas heredadas sin uso actual (`historial_busquedas`, `productos_vistos`, `carritos`, `conversaciones_agente_ia`) | Cliente | Ninguna activa (0 filas) | — | No | — | — | Incluidas en exportación y anonimización; proponer su eliminación del esquema | — |
| Solicitud de alta (relación, teléfono, dirección, coordenadas, cobertura) | Propietario | Verificar y publicar el negocio | Solicitante; operadores con permiso de revisión | No (la ficha pública solo muestra datos comerciales) | Contrato | [PD] | — | Ídem |
| Notas de verificación | Propietario | Decisión de alta | Operadores | No | Contrato | [PD] | Regla interna: sin datos sensibles ni documentos | Ídem |
| **Documentación de verificación** | Propietario | Permisos, identidad | — | — | — | **No se almacena** (no existe carga) | — | — |
| Datos fiscales y **CLABE** | Negocio (persona física: dato personal) | Liquidación de comisiones, CFDI | Administradores del negocio; superadmin | SAT o autoridades si se requiere | **Expreso** para financieros (art. 7) [CONFIRMAR] | Plazo fiscal [CONFIRMAR CON CONTADOR] | — | Ídem |
| Membresía y rol de empleado | Empleado | Control de acceso | Admins del negocio; superadmin | No | Contrato | Mientras sea miembro + auditoría [PD] | Revocación (I); el registro se conserva | Ídem |
| Invitaciones (correo invitado, hash de token) | Futuro empleado | Incorporar personal | Admins del negocio | No | Interés del invitado / contrato del negocio [CONFIRMAR] | Hasta aceptar, revocar o vencer [PD] | — | Ídem |
| Auditoría administrativa | Personal interno / negocios | Seguridad y rendición de cuentas | Superadmin | No | Obligación de seguridad (art. 18) | [PD] | No se borra (decisión del dueño) | Ídem |
| IP, navegador, registros técnicos | Todos | Seguridad | Proveedores de infraestructura | Encargados | Seguridad | Según el proveedor [CONFIRMAR] | — | — |

## C. Puntos de atención
1. **Ubicación precisa:** la ley no la lista como sensible, pero su mal uso conlleva riesgo; se trata con
   minimización a 30 días. El destino GPS de pedidos **no** se minimiza todavía.
2. **Teléfono privado:** solo DEMO hoy; activar en operación real requiere el aviso aprobado y una migración nueva.
3. **Documentos de verificación:** no se almacenan. Si se decide guardarlos (permisos de grúa, identificación), se
   requiere diseño de almacenamiento cifrado, acceso restringido y plazos [PENDIENTE DE DEFINIR].
4. **Respaldos:** las copias del proveedor no se editan. Un dato borrado puede persistir hasta su expiración.
   [CONFIRMAR plazo de retención de respaldos del plan contratado.]
5. **Solicitudes ARCO:** hoy se atenderían manualmente por un superadmin. Se requiere:
   - un procedimiento interno (registro de la solicitud, verificación de identidad, plazos de 20 y 15 días hábiles);
   - un script de exportación y cancelación por usuario [PENDIENTE técnico].
6. **Personal interno:** el superadmin puede ver datos operativos amplios. Se recomienda:
   - un acuerdo de confidencialidad (art. 20);
   - mínimo privilegio, con operadores con permisos específicos (ya existe).

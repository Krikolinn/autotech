# Privacidad operativa: ARCO, ciclo de vida de cuentas y versiones legales (diseño 20261122)

Diseño técnico, no criterio jurídico. Los puntos marcados [CONFIRMAR CON ABOGADO] dependen de la revisión de
`docs/legal/`. Todo es local hasta que el dueño autorice la migración.

## 1. Dependencias reales (producción, 2026-11-05)
Borrar una fila de `auth.users` **no es viable**:
- **CASCADE** eliminaría `profiles`, direcciones, garage, carritos, historial de búsquedas, productos vistos,
  conversaciones, `mensajes_chat`, **membresías de personal**, **solicitudes de alta comercial** y notificaciones.
- **SET NULL** dejaría huérfanos `pedidos.user_id` (se pierde la relación para reclamaciones),
  `movimientos_inventario`, reseñas, auditoría y la propiedad de negocios.
- **NO ACTION** impide el borrado si existen solicitudes SRV, ofertas, historiales, comisiones, operadores o
  mensajes de servicio.

Decisión: **nunca se borra `auth.users`**. El ciclo de vida se resuelve con bloqueo de acceso y anonimización
selectiva, conservando la integridad referencial.

## 2. Estados de cuenta (`cuentas_estado`)
`activa` → `desactivada` (reversible por el titular vía soporte) → `cancelacion_solicitada` → `bloqueada`
(conservación jurídica) → `anonimizada`.
- **Desactivación** (el titular, autenticación reciente): `auth.users.banned_until='infinity'`, revocación de
  `auth.sessions` / `auth.refresh_tokens`. No borra nada. Reactivación: solicitud verificada.
- **Solicitud de cancelación** = solicitud ARCO de tipo cancelación. Antes de crearla se muestran los
  **impedimentos** (no se crea si los hay):
  - pedidos propios en Pendiente / Confirmada / Lista para recoger / En ruta;
  - servicio SRV activo (abierta, con ofertas, aceptada, en camino, en servicio);
  - ser el **único administrador activo** de un negocio con personal activo o con pedidos o servicios abiertos;
    debe transferir la administración (invitar otro admin) o pedir la baja del negocio;
  - comisiones devengadas sin conciliar de un negocio que administra solo [CONFIRMAR CON CONTADOR].
- **Ejecución** (operador `atender_arco`, solicitud procedente e identidad verificada): `privado.anonimizar_cuenta`:
  - **Suprime:** direcciones, garage (placas), carritos e ítems, historial de búsquedas, productos vistos,
    `mensajes_chat`, conversaciones del agente, notificaciones, teléfono compartido residual, consentimientos
    opcionales activos (se marcan retirados).
  - **Anonimiza:** `profiles` (nombre, teléfono, correo → nulos o sintéticos), `auth.users` (correo sintético
    `anonimizado+<id>@invalid.autotech.local`, metadatos vacíos, baneo permanente), `auth.identities.identity_data`
    (sin correo ni nombre), reseñas (autor «Usuario eliminado»).
  - **Minimiza y conserva** (relación comercial, reclamaciones, fiscal, integridad):
    - `pedidos` y `sub_ordenes_envio`: importes, estados, fechas, negocio y códigos usados se conservan; la dirección
      y el texto de destino se eliminan y el GPS se redondea a 2 decimales;
    - `solicitudes_servicio`: descripción → «[eliminada por solicitud del titular]», referencia nula, coordenadas
      redondeadas;
    - historiales, comisiones, movimientos de inventario y auditoría se conservan con el id seudónimo.
  - **Membresías:** `activo=false`, la fila se conserva como evidencia.
  - `cuentas_estado.estado='anonimizada'`, con el plazo de bloqueo registrado [CONFIRMAR CON ABOGADO: periodo de
    prescripción aplicable].
  - Todo en una transacción, idempotente y auditado sin datos personales.

## 3. Solicitudes ARCO (`solicitudes_arco`)
- **Tipos:** acceso, rectificación, cancelación, oposición, revocación.
- **Estados:** recibida, requiere_informacion, en_atencion, procedente, improcedente, atendida,
  cancelada_por_titular.
- **Plazos** en días hábiles (lunes a viernes, sin días inhábiles cargados [PENDIENTE: calendario oficial]):
  - respuesta: 20 días desde la recepción;
  - efectividad: 15 días desde la respuesta procedente;
  - ampliación única de cada plazo por un periodo igual, con motivo (art. 31).
- **Identidad:**
  - la solicitud nace de una sesión con correo confirmado y **autenticación reciente** (≤ 15 min según
    `auth.jwt()->'amr'`);
  - el operador registra el método de verificación adicional (`cuenta_autenticada`, `documento_presentado`,
    `representante_acreditado`);
  - **no se suben ni guardan documentos de identidad** en AutoTech [CONFIRMAR CON ABOGADO si la sesión basta para
    acceso y cuándo exigir documento, art. 28 fr. II].
- **Antifraude:**
  - solo sobre la propia cuenta (titular = `auth.uid()`);
  - máximo 2 abiertas por tipo y 5 nuevas por día;
  - sin datos de terceros en la respuesta;
  - cancelación y desactivación exigen autenticación reciente.
- **Improcedencia:** solo las 5 causas del art. 33, con texto fundado obligatorio. Puede ser parcial.
  La decisión es humana; nada se rechaza automáticamente.
- **Acceso inmediato:** `mis_datos_personales()` exporta en JSON los datos propios sin datos de terceros (por
  ejemplo, no se incluyen identidades del personal de negocios). Una solicitud formal de acceso puede atenderse con
  esa exportación.
- **Rectificación:** el titular corrige en la app la mayoría de sus datos; la solicitud cubre el resto y el operador
  documenta lo hecho. El operador no edita datos arbitrarios.
- **Oposición y revocación:** para consentimientos opcionales, la revocación es inmediata y directa (sin operador).
  La oposición a finalidades necesarias la evalúa un operador.
- **Operadores:** nuevo permiso interno `atender_arco`, otorgado y revocado con el mecanismo existente.
  - **Bandeja:** folio, tipo, estado, plazos y correo del titular. No da acceso a sus datos.
  - **Exportar para el titular:** solo con solicitud de acceso en atención y verificada; cada exportación se audita.
  - **Ejecutar la cancelación:** solo con la solicitud procedente.
  - **Resolver:** solo con motivo.
  - El superadmin no es necesario para operar.
- **Auditoría:** cada cambio de estado en `historial_solicitud_arco` (sin el contenido de los datos exportados).

## 4. Versiones legales
- **`documentos_legales`:** clave, versión, tipo de aceptación, estado, `hash_contenido` (SHA-256 del texto),
  ruta, cambio sustancial (sí/no), publicado por y fecha.
  - Tipos de aceptación:
    - `reconocimiento`: aviso de privacidad (se registra que se puso a disposición);
    - `aceptacion`: términos y acuerdos comerciales;
    - `consentimiento`: expreso y revocable.
  - Estados: `borrador`, `vigente`, `retirado`.
- **`aceptaciones_documentos`:** usuario, documento (versión), contexto (registro, checkout, auxilio,
  alta_comercial, perfil, invitación), negocio en cuyo nombre se acepta (acuerdos), fecha, `modo_prueba`,
  `retirado_en`.
- **Nueva aceptación solo si hay cambio sustancial.** Los cambios editoriales publican versión con
  `sustancial=false` y no la piden.
- **Borradores:** mientras un documento esté en `borrador`, la app lo muestra con la franja «BORRADOR — modo de
  pruebas, no aprobado legalmente». Las aceptaciones solo se registran si el modo demo está activo, y quedan con
  `modo_prueba=true`, nunca como aceptación legal.
- **Consentimientos opcionales** (`consentimiento_promociones`):
  - casilla nunca premarcada;
  - retiro inmediato;
  - hoy no existe publicidad, así que el consentimiento no habilita ningún envío.
- El teléfono SRV conserva su consentimiento por servicio (20261121) y se vincula a la versión del documento de
  consentimiento.

## 5. Minimización
| Dato | Indispensable para | Medida implementada (local) | Propuesta de plazo [CONFIRMAR] |
|---|---|---|---|
| Placas | No es indispensable | Campo opcional con aviso; se suprime al anonimizar | Eliminar el campo si el abogado lo aconseja |
| Direcciones guardadas | Entregas | Las gestiona el titular; se suprimen al anonimizar | Mientras la cuenta exista |
| Destino y GPS de pedidos | Entrega y reclamación | Función de minimización por antigüedad, **apagada** (`retencion_destino_pedidos_dias` nulo) | 90 días tras cierre |
| Ubicación SRV | Servicio | Ya se minimiza a 30 días | 30 días (vigente) |
| Descripción SRV | Ofertas | Minimización por antigüedad, **apagada** (`retencion_descripcion_servicio_dias` nulo) | 90 días |
| Teléfono compartido | Coordinación | Borrado al cerrar (vigente) | — |
| Fotos y texto del asistente IA | Sugerencia | No se guardan; **el chat de respaldo heredado deja de guardar mensajes** | — |
| `mensajes_chat` heredado | Ninguno | Incluido en exportación y anonimización | Purga tras autorización |
| Proveedores externos | Infraestructura | Inventariados en `docs/legal/01` y `10` | Contratos [PENDIENTE] |

La minimización por antigüedad no se activa sola: requiere fijar el plazo (decisión jurídica) y no modifica
registros de producción hasta entonces.

## 6. Implementación y validación (2026-11-05, local, sin aplicar)
- Migración `supabase/migrations/20261122_privacidad_operativa.sql` y reversión
  `supabase/operaciones/reversion_privacidad_operativa_20261122.sql` (no deshace anonimizaciones ya ejecutadas).
- Reemplaza solo `mis_permisos_internos`, `admin_otorgar_permiso_interno` (permiso `atender_arco`) y
  `cliente_compartir_telefono` (vincula el consentimiento a la versión del documento).
- UI: `privacidad.js` / `privacidad-core.js` (panel «Privacidad y mis datos» y bandeja ARCO de operador),
  `privacidad.html` / `privacidad-legal.js` (borradores con franja visible), enlaces en registro, checkout y auxilio,
  placas opcionales, chat de respaldo sin persistencia.
- Pruebas: PostgreSQL 18/18, UI 8/8, suite completa en verde. Revisión de Claude: aislamiento de pruebas, fixture de
  horarios, renderizado seguro de Markdown (títulos, citas, listas, tablas, negritas) y mensaje de degradación.
- **Despliegue:** `privacidad.html` lee `docs/legal/`. Al publicar, servir solo los documentos públicos (03–05 y,
  para negocios, 06–07), nunca `docs/legal/11_DECISIONES_Y_PREGUNTAS.md` ni el resto de `docs/`.

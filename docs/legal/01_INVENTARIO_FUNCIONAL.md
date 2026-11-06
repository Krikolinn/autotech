# 01 — Inventario funcional de AutoTech (base de hechos para los documentos)

Revisado contra el código, las migraciones y la configuración de producción el 2026-11-05. **I** = implementado y en
producción; **L** = implementado solo localmente; **D** = diseñado, sin implementar; **P** = pendiente / no existe.

## 1. Cuentas y roles
| Función | Estado | Hechos relevantes |
|---|---|---|
| Registro e inicio de sesión con correo y contraseña | I | Supabase Auth. Confirmación de correo. Recuperación de contraseña. |
| Roles | I | `cliente`, `empleado`, `admin_refaccionaria`, `superadmin`; permisos internos de operadores (p. ej. revisar negocios). |
| Personal de negocio | I | Membresía por negocio (admin/empleado), activable/revocable, auditada. |
| Invitaciones de personal | I | Token de un solo uso guardado como hash; el enlace lo comparte el administrador (no se envía correo). |
| Verificación de identidad de usuarios | **P** | No existe. AutoTech no verifica identidad oficial de clientes ni de personal. |

## 2. Catálogo, pedidos y reservas (refaccionarias)
| Función | Estado | Hechos relevantes |
|---|---|---|
| Inventario y precios | I | Los captura cada refaccionaria (manual o Excel). Pertenecen al negocio; AutoTech no los verifica físicamente. |
| Checkout con precio calculado en servidor | I | Total con IVA 16 % sobre productos y envío; el total se muestra antes de confirmar. Idempotencia por clave. |
| Pago en línea | **P** | **No hay pasarela.** Los pedidos nacen sin método de pago; el pago se acuerda con el negocio. (Existe una columna heredada `stripe_payment_intent_id` sin integración.) |
| Reserva de inventario | I | Al crear el pedido se reservan unidades. El negocio tiene **30 min** (`respuesta_minutos`) para confirmar o rechazar; si no responde, vence y se libera. |
| Plazo de retiro | I | Tras confirmar: **24 h** por defecto, configurable por el negocio de 1 a 72 h; al vencer se libera la reserva (cron cada 5 min). |
| Modalidades | I | Recoger en tienda, entrega a domicilio, entrega en taller, entrega en auxilio vial. Distancia y costo de envío calculados por el sistema. |
| Quién entrega | I/P | El negocio. AutoTech no tiene repartidores ni seguimiento en vivo (`tracking_url` sin uso). |
| Código de entrega | I | Código de 6 dígitos que el cliente da al recibir; el negocio lo captura para cerrar. Se registra si el negocio reporta haber cobrado. |
| Cancelación por el cliente | I | Mientras la parte del pedido está Pendiente o Confirmada. |
| Límites antiabuso | I | Máx. 3 pedidos abiertos, 5 por hora, 10 unidades por producto por usuario. |
| Garantías, devoluciones y reembolsos | **P** | No hay flujo en el sistema; los atiende el negocio. AutoTech no cobra, así que no reembolsa. |

## 3. Auxilio vial (SRV)
| Función | Estado | Hechos relevantes |
|---|---|---|
| Solicitud con ubicación precisa | I | Categoría, descripción libre, coordenadas GPS o de mapa (con aviso de consentimiento de ubicación), referencia opcional, vía rápida, peligro. Vigencia **60 min**. Máx. 3 por hora. |
| Prestadores elegibles | I | Por cobertura, categoría, disponibilidad declarada (máx. 4 h) y publicación. En modo DEMO solo prestadores DEMO; fuera de DEMO, solo **verificados**. |
| Ofertas | I | Precio, IVA trasladado o no, alcance, tiempo estimado declarado por el prestador; vigencia **30 min**. |
| Ubicación precisa al prestador | I | Solo al prestador cuya oferta acepta el cliente (el cliente confirma en un diálogo). Antes: categoría, descripción y distancia aproximada. |
| Minimización de ubicación | I | **30 días** después del cierre se redondean coordenadas (~1 km) y se borra la referencia (cron). |
| Estados y cierre | I | Aceptada → en camino → en servicio → completada (con código de cierre que da el cliente) o cancelada/vencida. |
| Pago del servicio | **P** | AutoTech no procesa pagos; el prestador puede reportar que cobró directamente. |
| Seguro, garantía de llegada o de reparación | **P** | No existen. Los tiempos son estimaciones del prestador. |
| Contacto: teléfono comercial del prestador | I | Visible para el cliente durante el servicio activo. Marcado «registrado por el negocio» si no está verificado. |
| Contacto: teléfono privado del cliente | I (solo DEMO) | Con consentimiento explícito por servicio, revocable; lo ve solo el prestador asignado; se borra al cerrar. Cada consulta se audita sin el número. **Bloqueado en el servidor para operaciones reales.** |
| Mensajes rápidos | I | Lista cerrada sin texto libre; límites antispam; idempotentes. |
| Actividades reguladas (grúa) | I/P | Marcadas como reguladas; el alta requiere doble aprobación. AutoTech **no verifica automáticamente** permisos ni seguros; la revisión es manual y no hay carga de documentos. |

## 4. Negocios: alta, verificación, publicación
| Función | Estado | Hechos relevantes |
|---|---|---|
| Solicitud de alta comercial | I | Nombre comercial, actividades, descripción, relación con el negocio, teléfono, dirección, coordenadas, radio de cobertura. |
| Motor de reglas y riesgo | I | Clasifica y sugiere; **autoaprobación apagada**. Decisión humana; actividades reguladas con doble aprobación. |
| Verificación | I (manual) | Aspectos: identidad, relación, ubicación, actividades, cobertura, documentación, permisos. Notas sin datos sensibles. **No se suben ni almacenan documentos** de identidad o permisos. |
| Suspensión / revocación | I | Por un operador autorizado, con motivo y auditoría; retira el negocio de la vista pública. |
| Marca DEMO | I | Negocios y pedidos de prueba identificados (`es_demo`); solo visibles en modo demo. |
| Datos fiscales del negocio | I | RFC, CURP (persona física), régimen, CP y domicilio fiscal, banco, CLABE, correo de facturación, fecha de constancia. Captura y verificación manual. |
| Edición del teléfono comercial por el negocio | **P** | No existe una función para que el negocio lo cambie. |

## 5. Comisiones y facturación
| Función | Estado | Hechos relevantes |
|---|---|---|
| Reglas de comisión | I (vacías) | Estructura de tasas por tipo; **no hay tasas sembradas**. |
| Libro de devengo | I | Registra la comisión calculada al cerrar una venta o servicio. **No es un cobro.** |
| Pagos reportados y conciliación | I | El negocio reporta un pago; un operador lo aplica. Sin conexión bancaria. |
| Cobro, retenciones, CFDI | **P** | No existen. |

## 6. Comunicaciones
| Función | Estado | Hechos relevantes |
|---|---|---|
| Avisos dentro de la app (campana) | I | Transaccionales: pedidos, ofertas, servicios, invitaciones, altas, mensajes de servicio. Sin datos sensibles en el contenido. |
| Correo transaccional | L/D | Despachador y webhook listos localmente para Resend (EE. UU.); **no desplegados**; canal apagado. |
| Avisos publicitarios / marketing | **P** | No existen. |
| Push / SMS / WhatsApp | **P** | No existen. |

## 7. Asistente de IA
| Función | Estado | Hechos relevantes |
|---|---|---|
| Chat de respaldo heredado | I | Si el módulo del asesor no carga, `app.js` guardaba el mensaje y la respuesta en `mensajes_chat` sin plazo. Corrección diseñada en 20261122 (deja de guardarlo). |
| Asesor de refacciones | I | Función `asesor-ia` desplegada; exige sesión. Envía a un proveedor externo de IA (**Groq** y, de respaldo, **Google Gemini**) el texto de la conversación, fotos que el usuario adjunte (pieza, NIV/VIN) y resultados del catálogo. [CONFIRMAR: claves configuradas y condiciones de uso de datos de cada proveedor.] |

## 8. Infraestructura y terceros
| Tercero | Uso | Datos que recibe |
|---|---|---|
| Supabase (base de datos, autenticación, funciones) | Alojamiento principal, región **us-west-2 (EE. UU.)** | Todos los datos de la plataforma. |
| MapTiler | Mosaicos de mapa | IP y zona del mapa consultada. |
| OpenStreetMap Nominatim | Dirección aproximada a partir de coordenadas (perfil del cliente) | Coordenadas e IP. |
| Google Maps (enlace externo) | Abrir una ubicación si el usuario pulsa el enlace | Coordenadas, al abrir. |
| Groq / Google Gemini | Asistente de IA | Ver §7. |
| Resend (pendiente) | Correo transaccional | Correo del destinatario y contenido del aviso. |
| CDN: Tailwind, unpkg, jsDelivr, cdnjs, SheetJS, Google Fonts | Bibliotecas y fuentes | IP y navegador del visitante. |

## 9. Seguridad y conservación
- RLS y funciones con control de acceso; auditoría administrativa de acciones sensibles; secretos fuera del código.
- Respaldos automáticos del proveedor (no editables hasta su expiración).
- **No hay plazos de conservación definidos** salvo: ubicación SRV minimizada a 30 días y teléfono compartido
  borrado al cerrar el servicio. El resto se conserva hasta eliminación [PENDIENTE DE DEFINIR].
- No existe un flujo automatizado de eliminación de cuenta ni de solicitudes ARCO: se atenderían manualmente.
  Diseño local en curso: `docs/PRIVACIDAD_OPERATIVA.md` (20261122).
- Borrar un usuario de Supabase Auth no es viable: por las llaves foráneas eliminaría registros comerciales en
  cascada o dejaría pedidos huérfanos. El ciclo de vida se resuelve con bloqueo y anonimización.

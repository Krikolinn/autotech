# Prueba móvil en dispositivo físico — MOV-1

Hoy el contacto y la llamada se prueban **solo en DEMO**. No usar solicitudes reales, datos personales ni números reales. Este documento es un protocolo; no acredita pruebas realizadas en teléfono.

## Preparación

1. El dueño abre la URL de la versión de prueba en Android con Chrome y en iPhone con Safari. Anotar URL/revisión local, modelo, sistema, navegador, fecha y tamaño de pantalla en la tabla.
2. Confirmar que aparece el aviso DEMO. Usar únicamente cuentas y prestador DEMO. Si no están disponibles, registrar «bloqueado» y detener el flujo, sin activar servicios reales.
3. En vertical, revisar catálogo, búsqueda, carrito y checkout, mapa de destino, campana, pedidos ERP y alta comercial. Probar anchos equivalentes a 360, 375, 390 y 414 px en las herramientas del navegador como complemento: comprobar que no hay desplazamiento horizontal de la página y que las tablas se desplazan dentro de su contenedor.

## Auxilio y contacto DEMO

1. Crear una solicitud DEMO con ubicación ficticia permitida por la versión de prueba. Publicar una oferta con el prestador DEMO y volver a la cuenta cliente.
2. Pulsar «Aceptar». Comprobar que se explica que se comparte la ubicación precisa y que el pago se acuerda directamente. Cancelar: no se asigna la oferta. Repetir y confirmar: se asigna una sola vez, aun pulsando dos veces.
3. En la tarjeta de contacto, compartir el teléfono ficticio **0000000001**, incluyendo el consentimiento explícito. Comprobar la visibilidad en la cuenta DEMO autorizada.
4. Hay dos enlaces de llamada distintos; ambos deben abrir el marcador **sin iniciar la llamada**.
   **NO pulsar el botón de llamar del sistema.**
   - En la cuenta cliente, «Llamar» marca el teléfono comercial del prestador DEMO. Antes de la prueba, el equipo
     técnico le asigna el número ficticio **0000000001** y lo restaura después.
   - En la cuenta del prestador DEMO asignado, «Ver contacto» y luego el enlace del teléfono que compartió el cliente
     (**0000000001**).

   Volver al navegador. Si el sistema rechaza el número ficticio, registrar el mensaje exacto y no sustituirlo por
   otro número.
5. Retirar el teléfono. Comprobar que desaparece para la contraparte y que no queda un enlace de llamada disponible al actualizar.
6. Volver a compartir el teléfono ficticio y enviar mensajes rápidos disponibles (por ejemplo, confirmar punto o tiempo de llegada). Comprobar que solo llegan a la solicitud DEMO correcta y que no se duplican con doble toque.

## Diálogos, teclado y accesibilidad

1. Abrir una acción destructiva: debe conservar el texto de confirmación, explicar la consecuencia y enfocar «Cancelar». Tocar fuera: no cierra. Cancelar y verificar que no ocurre la acción.
2. Abrir un diálogo de texto: foco en el campo, etiqueta y ayuda legibles. Probar motivo vacío/solo espacios: error en español, sin cerrar. Probar horas 0 y 73: error; 1 y 72: válidos; vacío: plazo del servidor. Cancelar no envía.
3. Con teclado externo si está disponible, recorrer Tab/Mayús+Tab sin escapar del diálogo; Escape cancela. Al cerrar vuelve el foco al disparador. Con TalkBack/VoiceOver comprobar nombre, descripción, rol y lectura del error.
4. En búsqueda, checkout, auxilio y alta comercial, enfocar campos con el teclado en pantalla: el FAB desaparece. Cambiar de campo, cerrar teclado y salir del campo: reaparece. Abrir/cerrar un modal: se oculta/reaparece sin borrar la conversación del asistente.
5. Desplazarse hasta el final de cada formulario: ningún botón o campo queda permanentemente debajo del FAB, mensajes, barra del navegador ni área segura del dispositivo.
6. Rotar vertical/horizontal con teclado y diálogo abiertos. Comprobar controles alcanzables y desplazamiento del panel. Repetir con zoom al **200 %**, sin desactivar el zoom del navegador.
7. Registrar desbordes, objetivos difíciles de tocar, texto ilegible o contenido tapado. Adjuntar capturas sin datos personales cuando sea útil. No aprobar si falta la comprobación del marcador.

## Resultados por dispositivo

| Fecha / URL o revisión | Dispositivo / SO / navegador | Ancho / orientación | DEMO aceptar y doble toque | Marcador 0000000001 sin llamada | Compartir / retirar / mensajes | Diálogos / foco | Teclado / FAB | Rotación / zoom 200 % / sin contenido tapado | Resultado e incidencias |
|---|---|---|---|---|---|---|---|---|---|
| Pendiente | Android / Chrome | Pendiente | Pendiente | Pendiente | Pendiente | Pendiente | Pendiente | Pendiente | No ejecutado |
| Pendiente | iPhone / Safari | Pendiente | Pendiente | Pendiente | Pendiente | Pendiente | Pendiente | Pendiente | No ejecutado |

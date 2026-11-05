# Activación en producción (cada fase requiere autorización específica)

## Resultado de la Fase A — EJECUTADA 2026-11-05 04:06–04:12 UTC (autorizada por el usuario)
- Respaldo: plan Free (sin backups automáticos de Supabase ni PITR). Se tomó un respaldo lógico de datos de las tablas
  afectadas en `respaldos/produccion_pre_fase_a_20261105T0404Z.json` (fuera de Git) + definiciones en
  `supabase/operaciones/respaldo_definiciones_pre_fase_a_20261105.sql`, con checksums.
- Promoción: 1 fila, id 62ca6c99-… → superadmin. Migraciones aplicadas: personal_por_refaccionaria_20261104,
  administracion_personal_20261105, bandeja_pedidos_negocio_20261105. Auditoría de arranque id 1.
- Checksums después: productos, refaccionarias, productos_costos, establecimientos_servicio y auth.users IDÉNTICOS al
  respaldo; profiles cambió solo por el rol. 0 pedidos, 0 movimientos.
- Sesiones simuladas (transacción + ROLLBACK): superadmin ve y gestiona las 3 refaccionarias, RPC admin y bandeja de
  plataforma responden. Segunda cuenta: catálogo, perfil, cotización y compra OK (compra revertida: $788.80); sin costos,
  sin membresías, sin escritura de inventario, RPC admin y bandeja 42501, autopromoción revertida, no puede asignarse
  negocio. Anon: 13 productos, 3 refaccionarias, 7 establecimientos.
- Advisors: seguridad = 7 WARN intencionales (RPC SECURITY DEFINER con verificación interna) + «Leaked password
  protection» (interruptor del panel, pendiente del usuario); rendimiento = solo INFO (FK sin índice en tablas nuevas de bajo
  volumen, índices sin uso) + la política SELECT doble conocida de productos.
- Navegador (sesión del propietario): chip «Superadmin», selector con las 3 refaccionarias DEMO, dashboard e inventario
  aislados por negocio (1: 10 piezas; 2: 1 pieza), Pedidos con «Toda la plataforma», Personal con la auditoría de arranque.

## Resultado de la Fase B — EJECUTADA 2026-11-05 05:08–05:45 UTC (autorizada por el usuario)
- Respaldo: `respaldos/produccion_pre_fase_b_20261105T0508Z.json` (700/600, fuera de Git) con checksums y stocks.
- Ensayo con ROLLBACK: estructural (DDL sobre tablas reales, nombres de restricciones y dependencias), no con todos los
  cuerpos de función. Sin diferencias. Mitigación: cada `apply_migration` es atómica y después se verificó la huella de los
  25 cuerpos de función contra el repositorio (md5 d43e7d7d…, idénticos).
- Migraciones: comisiones_20261106, reservas_y_estados_20261106, vencimientos_y_limites_20261107,
  datos_fiscales_y_conciliacion_20261108, horarios_negocio_20261109 y, al final, pg_cron_vencimientos_20261110
  (`supabase/migrations/20261110_pg_cron_vencimientos.sql`). pg_cron se instaló después para que el job no se programara
  antes de verificar. Un solo job `autotech_liberar_reservas` (*/5, postgres); corridas 05:30 y 05:35 `succeeded`.
- Pruebas reales con la sesión del propietario en la tienda DEMO 2 (pedidos #6–#9, notas «PRUEBA FASE B — …»):
  A–H pedido completo (reserva 15→13/2, bandeja aislada por tienda y sin código, Confirmada → Lista → Entregada con código;
  código erróneo resta intentos; reutilización rechazada; una sola `salida_venta` de 2; ledger `devengada` 68.00 = 5 % de
  1360 con regla DEMO temporal id 1, ya desactivada). I: cancelar 3 devuelve exactamente 3; segunda cancelación rechazada.
  J: sub-orden con plazo vencido (forzado como dato de prueba) → pg_cron 05:35 la pasó a Expirada y liberó 2 unidades.
  K: dos pedidos simultáneos de 7 con 13 disponibles → uno OK, el otro `stock_insuficiente`. L: empleado sintético asignado
  solo a la tienda 1 (transacción revertida) → bandeja, aceptar, rechazar y entregar en la tienda 2 denegados; 0 filas visibles.
- Estado final: producto 11 con 13 disponibles / 0 reservados (las 2 vendidas en la prueba G quedan registradas como venta
  DEMO); demás stocks idénticos al respaldo. Checksums: productos_costos, establecimientos_servicio y refaccionarias (sin la
  columna nueva `zona_horaria`, vacía) idénticos; profiles solo cambió `updated_at` del propietario. Sin horarios capturados
  para las 3 DEMO (no se inventaron). Suite local 490/490. Advisors: solo los WARN intencionales + leaked password (plan Pro).

---


# Fase A: NEG-1/2/3/4/5 + superadmin

Proyecto Supabase: `uiizllxjrsstefjesmny`. Fecha del plan: 2026-11-05.

## Qué se activa
1. `20261104_personal_por_refaccionaria.sql` — membresías, inventario aislado por negocio, NOT NULL de `refaccionaria_id`.
2. `20261105_administracion_personal.sql` — RPC de administración (solo superadmin), auditoría, trigger de rol endurecido.
3. `20261105_bandeja_pedidos_negocio.sql` — RPC de bandeja de pedidos por negocio.
4. Promoción de la cuenta del propietario a `superadmin`.
El frontend correspondiente (ERP por negocio, pestañas Pedidos y Personal) ya está en el repositorio.

## Identidad verificada (2026-11-05, consulta de solo lectura a `auth.users` + `public.profiles`)
- Cuenta del propietario: id de Supabase Auth `62ca6c99-5377-4d6a-8fec-ef35d206a6d6`, correo confirmado, ha iniciado sesión,
  rol actual `empleado`. La autorización usa SOLO este id (no el correo, ni `user_metadata`, ni el frontend).
- Segunda cuenta: id `cbab7224-…`, rol `empleado`. Se conserva tal cual: no se le cambia el rol ni se le asigna negocio.
- Refaccionarias: 3, todas `es_demo = true`, sin propietario. No se modifican.

## Efectos sobre los usuarios (por qué hace falta autorización)
- **Segunda cuenta**: pierde la escritura del ERP (hoy escribe en todos los negocios). Sigue pudiendo iniciar sesión, comprar
  y ver el catálogo. En el ERP verá «Tu cuenta no está asignada…» hasta que la asignes desde la pestaña Personal.
- **Tu cuenta**: nunca pierde acceso, porque se promueve ANTES de aplicar las migraciones (superadmin ya está en la regla
  anterior y es global en la nueva).
- **Clientes y anónimos**: sin cambios (catálogo, carrito, checkout y comprobante iguales; probado).
- Ningún paso borra datos.

## Orden (cada paso se verifica antes de seguir; si uno falla, se detiene y se usa la reversión)
0. **Comprobaciones de solo lectura**: el id existe en `auth.users`, su perfil es `empleado`, no hay ningún superadmin, las
   3 refaccionarias son demo, `productos.refaccionaria_id` no tiene nulos, migraciones aplicadas = las 5 actuales.
1. **Promoción** (SQL sin sesión, el único camino permitido):
   `UPDATE public.profiles SET rol = 'superadmin' WHERE id = '<id verificado>' AND rol = 'empleado' RETURNING id, rol;`
   Debe devolver exactamente 1 fila. Reversible: `... SET rol = 'empleado' ...`.
2. **Migraciones** con `apply_migration`, en este orden: 20261104 → 20261105_administracion → 20261105_bandeja.
   Cada una es transaccional: si falla, no deja cambios parciales de ese archivo.
3. **Auditoría de arranque**: `INSERT INTO public.auditoria_administrativa (actor_id, accion, usuario_objetivo, detalle)
   VALUES (NULL, 'promover_superadmin_inicial', '<id verificado>', '{"via":"consola","motivo":"cuenta del propietario"}');`
4. **Verificación simulando sesiones** (transacción con `SET LOCAL role authenticated` + claim `sub`, siempre `ROLLBACK`):
   - tu id: `privado.es_superadmin()` = true; `admin_listar_personal()` responde; `negocio_bandeja_pedidos(NULL)` responde;
     puede leer los productos de las 3 refaccionarias (incluidos inactivos).
   - segunda cuenta: `gestiona_refaccionaria(1..3)` = false; las RPC admin devuelven 42501; sigue leyendo el catálogo público.
   - anon: catálogo público igual que antes.
5. **Advisors** de seguridad y rendimiento de Supabase: sin hallazgos nuevos.
6. **Navegador** (tú, con tu sesión; recarga forzada): chip «Superadmin», ERP con selector de las 3 refaccionarias DEMO,
   dashboard e inventario por negocio, pestaña Pedidos (y «Toda la plataforma»), pestaña Personal con la auditoría de arranque.

## Respaldo previo
`supabase/operaciones/respaldo_definiciones_pre_fase_a_20261105.sql`: políticas, funciones y defaults vigentes extraídos de
producción en solo lectura (2026-11-05). Datos que cambian: solo el rol de tu perfil.

## Compatibilidad verificada
- La otra cuenta (empleado sin negocio) conserva compra, perfil, pedidos y catálogo (prueba «Fase A» en
  `tests/checkout-servidor.test.mjs`); solo pierde escritura de inventario.
- El frontend del repositorio no ofrece acciones de la Fase B mientras no exista: la bandeja sin `transiciones_permitidas`
  no muestra botones y el comprobante solo ofrece código/cancelación si la fila trae `expira_en` (columna de la Fase B).

## Reversión (plan B)
`supabase/operaciones/reversion_neg_20261105.sql` (probada en `tests/reversion-neg.test.mjs`): restaura las políticas
anteriores, el default de negocio 1 y el trigger de rol original; retira el acceso a las RPC nuevas; NO borra datos. Para
volver también el rol: `UPDATE public.profiles SET rol = 'empleado' WHERE id = '<id verificado>';`.
Si se revierte, el ERP nuevo del repositorio mostrará el aviso de «sin asignación» para el personal (falla cerrado), así que
habría que volver también el frontend al commit `f3047d5` o reintentar la activación.

---

# Fase B (EJECUTADA 2026-11-05, ver resultado arriba): RES-1/2/3/5 + COM-1/2 + HOR-1

Estado de preparación (2026-11-05): LISTA para solicitar autorización. Compatibilidad verificada en solo lectura: producción no
tiene ninguna tabla, columna ni RPC de la Fase B; 0 pedidos; `configuracion_publica` (clave, valor jsonb) solo con
`modo_demo`; pg_cron disponible y no instalado. Suite local 475/475.

## Requisitos previos (decisión del usuario)
1. Horarios: cada refaccionaria activa debería tener horario estructurado (pestaña «Horario», disponible tras activar) o
   marcarse 24 h; sin horario, los plazos corren en tiempo continuo (se avisa en ERP y bandeja). Para las 3 DEMO no se
   inventan horarios: o los capturas tú, o quedan «sin horario».
2. Valores provisionales que quedan activos (configurables): respuesta 30 min hábiles; recogida 24 h (máx. 72 h); 3 pedidos
   abiertos por usuario, 5 por hora, 10 unidades por producto; zona America/Monterrey; IVA 0.16.
3. Sin reglas de comisión: toda entrega genera `sin_tarifa` hasta registrar tasas validadas.

## Orden de activación
0. Respaldo lógico de datos (como en la Fase A) y checksums. Comprobaciones de solo lectura (las de arriba).
1. **Ensayo en producción con ROLLBACK**: ejecutar las 5 migraciones sin sus BEGIN/COMMIT dentro de
   `BEGIN … ROLLBACK` (sin pg_cron) para detectar diferencias entre el esquema real y el de pruebas. No deja cambios.
2. `CREATE EXTENSION IF NOT EXISTS pg_cron;` (incluida en Supabase; sin costo; sin secretos).
3. `apply_migration` en orden: 20261106_comisiones → 20261106_reservas_y_estados → 20261107_vencimientos_y_limites →
   20261108_datos_fiscales_y_conciliacion → 20261109_horarios_negocio. 20261107 registra el job `autotech_liberar_reservas` (*/5).
4. Verificación: `cron.job` con un solo job; sesiones simuladas (negocio, cliente, ajeno, anon); un pedido de prueba DEMO
   completo (reservar → confirmar con plazo → lista → entregar con código) y revisión de stock, historial y ledger
   (`sin_tarifa`); una reserva de prueba que venza y la libere el job; checksums de datos no afectados; advisors.
5. Navegador: bandeja con acciones, comprobante con código, pestaña Horario.

## Reversión
`supabase/operaciones/reversion_res_20261106.sql` (probada): devuelve lo reservado, restaura el checkout anterior, retira el job
de pg_cron, los triggers de plazo y las RPC nuevas. HOR-1 y COM-2 dejan tablas nuevas sin acceso desde el navegador si se
revierte (no borran datos). Restaurar el rol/datos: `respaldos/` local.

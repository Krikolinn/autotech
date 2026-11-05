# Activación en producción de NEG-1/2/3/4/5 (plan; NO ejecutado — requiere autorización específica)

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

## Reversión (plan B)
`supabase/operaciones/reversion_neg_20261105.sql` (probada en `tests/reversion-neg.test.mjs`): restaura las políticas
anteriores, el default de negocio 1 y el trigger de rol original; retira el acceso a las RPC nuevas; NO borra datos. Para
volver también el rol: `UPDATE public.profiles SET rol = 'empleado' WHERE id = '<id verificado>';`.
Si se revierte, el ERP nuevo del repositorio mostrará el aviso de «sin asignación» para el personal (falla cerrado), así que
habría que volver también el frontend al commit `f3047d5` o reintentar la activación.

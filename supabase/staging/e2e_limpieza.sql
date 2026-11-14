-- Limpieza idempotente de las identidades temporales de las E2E (marketplace y Delivery). SOLO STAGING.
-- Alcance: cuentas autotech-e2e-<papel>-<uuid>@example.com (las crean scripts/e2e-comun.mjs para ambas E2E).
-- Reintentable: cada paso cambia únicamente lo que aún incumple su invariante; no borra cuentas, pedidos,
-- entregas, liquidaciones ni auditoría. La historia queda auditable pero nunca operativa.
-- Uso: psql "$STAGING_DB_URL" -X -qAt -v ON_ERROR_STOP=1 -f supabase/staging/e2e_limpieza.sql
BEGIN;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.refaccionarias WHERE id IN (1,2) AND nombre_comercial LIKE 'DEMO · % Staging')<>2 THEN
  RAISE EXCEPTION 'ALTO: esta base no es staging';
 END IF;
END $$;
CREATE TEMP TABLE e2e_ids ON COMMIT DROP AS SELECT id FROM auth.users
 WHERE email ~ '^autotech-e2e-(cliente|tienda|tienda2|repartidor|admin|operador|prestador)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@example\.com$';
DO $$ DECLARE n int; cambios int:=0; fallos text[]:='{}'; BEGIN
 UPDATE privado.ajustes_delivery SET habilitado=false WHERE habilitado;
 -- Primero se cierra el acceso: PostgREST rechaza (pre-request) cualquier JWT aún vigente de una cuenta desactivada.
 INSERT INTO public.cuentas_estado(usuario_id,estado) SELECT id,'desactivada' FROM e2e_ids
  ON CONFLICT(usuario_id) DO UPDATE SET estado='desactivada',actualizada_en=now() WHERE public.cuentas_estado.estado NOT IN ('desactivada','anonimizada');
 GET DIAGNOSTICS n=ROW_COUNT; cambios:=cambios+n;
 -- También los permisos que una identidad temporal haya otorgado a cualquier otra cuenta.
 UPDATE public.operadores_internos SET revocado_en=now() WHERE revocado_en IS NULL
  AND (usuario_id IN (SELECT id FROM e2e_ids) OR otorgado_por IN (SELECT id FROM e2e_ids));
 GET DIAGNOSTICS n=ROW_COUNT; cambios:=cambios+n;
 UPDATE public.personal_refaccionaria SET activo=false WHERE activo AND usuario_id IN (SELECT id FROM e2e_ids);
 GET DIAGNOSTICS n=ROW_COUNT; cambios:=cambios+n;
 UPDATE public.personal_establecimiento SET activo=false WHERE activo AND usuario_id IN (SELECT id FROM e2e_ids);
 GET DIAGNOSTICS n=ROW_COUNT; cambios:=cambios+n;
 UPDATE public.ofertas_entrega SET estado='retirada' WHERE estado='ofrecida' AND repartidor IN (SELECT id FROM e2e_ids);
 GET DIAGNOSTICS n=ROW_COUNT; cambios:=cambios+n;
 UPDATE public.repartidor_negocios SET estado='revocada',resuelto_en=now() WHERE estado IN ('solicitada','activa') AND repartidor IN (SELECT id FROM e2e_ids);
 GET DIAGNOSTICS n=ROW_COUNT; cambios:=cambios+n;
 UPDATE public.repartidores SET disponible=false,estado='suspendido' WHERE usuario_id IN (SELECT id FROM e2e_ids) AND (disponible OR estado<>'suspendido');
 GET DIAGNOSTICS n=ROW_COUNT; cambios:=cambios+n;
 -- Pasos aislados: si un trigger o privilegio los rechaza, lo anterior se conserva y la verificación lo reporta.
 BEGIN
  UPDATE public.profiles SET rol='cliente' WHERE id IN (SELECT id FROM e2e_ids) AND rol IS DISTINCT FROM 'cliente';
  GET DIAGNOSTICS n=ROW_COUNT; cambios:=cambios+n;
 EXCEPTION WHEN OTHERS THEN fallos:=fallos||('perfiles '||SQLSTATE);
 END;
 BEGIN
  -- Equivale a ban_duration de la API de Auth; cubre ejecuciones que terminaron antes de bloquear por API.
  UPDATE auth.users SET banned_until=now()+interval '100 years' WHERE id IN (SELECT id FROM e2e_ids)
   AND (banned_until IS NULL OR banned_until<now()+interval '50 years');
  GET DIAGNOSTICS n=ROW_COUNT; cambios:=cambios+n;
 EXCEPTION WHEN OTHERS THEN fallos:=fallos||('bloqueo '||SQLSTATE);
 END;
 IF cambios>0 OR cardinality(fallos)>0 THEN
  INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle) VALUES(NULL,'e2e_limpieza',jsonb_build_object(
   'origen','e2e automatizada ejecutada por el dueño','via','supabase/staging/e2e_limpieza.sql',
   'identidades',(SELECT coalesce(jsonb_agg(id ORDER BY id),'[]') FROM e2e_ids),'cambios',cambios,'fallos',to_jsonb(fallos)));
 END IF;
 IF cardinality(fallos)>0 THEN RAISE WARNING 'Pasos de limpieza rechazados: %',array_to_string(fallos,', '); END IF;
END $$;
COMMIT;
-- Verificación de invariantes (solo conteos; sin datos personales). Falla con código distinto de 0 si algo no cumple.
DO $$ DECLARE v jsonb; BEGIN
 WITH ids AS (SELECT id FROM auth.users WHERE email ~ '^autotech-e2e-(cliente|tienda|tienda2|repartidor|admin|operador|prestador)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@example\.com$')
 SELECT jsonb_build_object(
  'delivery_habilitado',(SELECT count(*) FROM privado.ajustes_delivery WHERE habilitado),
  'perfiles_privilegiados',(SELECT count(*) FROM public.profiles WHERE id IN (SELECT id FROM ids) AND rol IS DISTINCT FROM 'cliente'),
  'membresias_activas',(SELECT count(*) FROM public.personal_refaccionaria WHERE activo AND usuario_id IN (SELECT id FROM ids))
   +(SELECT count(*) FROM public.personal_establecimiento WHERE activo AND usuario_id IN (SELECT id FROM ids)),
  'permisos_internos_vigentes',(SELECT count(*) FROM public.operadores_internos WHERE revocado_en IS NULL AND (usuario_id IN (SELECT id FROM ids) OR otorgado_por IN (SELECT id FROM ids))),
  'repartidores_operativos',(SELECT count(*) FROM public.repartidores WHERE usuario_id IN (SELECT id FROM ids) AND (disponible OR estado<>'suspendido')),
  'ofertas_vigentes',(SELECT count(*) FROM public.ofertas_entrega WHERE estado='ofrecida' AND repartidor IN (SELECT id FROM ids)),
  'cuentas_no_desactivadas',(SELECT count(*) FROM ids WHERE NOT EXISTS(SELECT 1 FROM public.cuentas_estado c WHERE c.usuario_id=ids.id AND c.estado IN ('desactivada','anonimizada'))),
  'cuentas_no_bloqueadas',(SELECT count(*) FROM auth.users WHERE id IN (SELECT id FROM ids) AND (banned_until IS NULL OR banned_until<=now()))) INTO v;
 IF EXISTS(SELECT 1 FROM jsonb_each(v) WHERE value::int<>0) THEN RAISE EXCEPTION 'LIMPIEZA INCOMPLETA %',v; END IF;
 RAISE NOTICE 'LIMPIEZA VERIFICADA: % identidades E2E sin acceso operativo; entregas activas históricas: %',
  (SELECT count(*) FROM auth.users WHERE email ~ '^autotech-e2e-'),
  (SELECT count(*) FROM public.entregas e JOIN auth.users u ON u.id=e.repartidor WHERE u.email ~ '^autotech-e2e-' AND e.estado IN ('asignada','recogida'));
END $$;

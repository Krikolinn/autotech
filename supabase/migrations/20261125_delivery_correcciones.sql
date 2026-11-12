-- Correcciones de Delivery tras la E2E v2 de staging. Incremental e idempotente: se puede aplicar dos veces.
-- 1. Un repartidor con la cuenta bloqueada en Auth, eliminada, desactivada o bloqueada temporalmente
--    deja de ser apto: no recibe ofertas, no acepta y no se aprueba (antes solo se excluía desactivada/anonimizada
--    al ofrecer, y una cuenta baneada con disponible=true seguía recibiendo ofertas).
-- 2. service_role no conserva privilegios directos sobre tablas de Delivery (deriva manual de staging:
--    SELECT sobre delivery_tarifas). Escrituras siguen siendo exclusivas de las RPC; RLS y triggers no cambian.
-- No modifica el interruptor operativo, datos, políticas ni triggers.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.delivery_tarifas') IS NULL OR to_regprocedure('privado.delivery_apto(uuid)') IS NULL THEN
  RAISE EXCEPTION 'Requiere Delivery v1 y v2 (20261123 y 20261124)';
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS privado.delivery_correcciones_respaldo (clave text PRIMARY KEY, definicion text NOT NULL);
ALTER TABLE privado.delivery_correcciones_respaldo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON privado.delivery_correcciones_respaldo FROM PUBLIC,anon,authenticated,service_role;
-- Solo la primera aplicación guarda la definición previa; repetir la migración no la sobrescribe.
INSERT INTO privado.delivery_correcciones_respaldo VALUES('privado.delivery_apto(uuid)',pg_get_functiondef('privado.delivery_apto(uuid)'::regprocedure)) ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION privado.delivery_apto(p_usuario uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
IF NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p_usuario AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now()))
 OR EXISTS(SELECT 1 FROM public.cuentas_estado c WHERE c.usuario_id=p_usuario AND (c.estado IN ('desactivada','anonimizada') OR (c.estado='bloqueada' AND coalesce(c.bloqueo_hasta,'infinity')>now()))) THEN
 RETURN false;
END IF;
RETURN EXISTS(SELECT 1 FROM public.repartidor_vehiculos v WHERE v.repartidor=p_usuario AND v.activo
 AND EXISTS(SELECT 1 FROM public.repartidor_documentos d WHERE d.repartidor=p_usuario AND d.tipo='identificacion' AND d.estado='aprobado' AND EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='repartidor-documentos' AND o.name=d.archivo_ruta) AND (d.vence_en IS NULL OR d.vence_en>=current_date))
 AND (v.tipo='bicicleta' OR EXISTS(SELECT 1 FROM public.repartidor_documentos d WHERE d.repartidor=p_usuario AND d.tipo='licencia' AND d.estado='aprobado' AND EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='repartidor-documentos' AND o.name=d.archivo_ruta) AND (d.vence_en IS NULL OR d.vence_en>=current_date))));
END; $$;
REVOKE ALL ON FUNCTION privado.delivery_apto(uuid) FROM PUBLIC,anon,authenticated,service_role;
-- La E2E comprueba la migración con psql; service_role no necesita leer tablas de Delivery por REST.
REVOKE ALL ON public.repartidores,public.repartidor_vehiculos,public.repartidor_documentos,public.repartidor_negocios,
 public.ofertas_entrega,public.entregas,public.delivery_tarifas,public.delivery_liquidaciones,public.delivery_liquidacion_partidas FROM service_role;
-- Validación posterior: si algo no cumple la matriz de privilegios, la transacción completa se revierte.
DO $$ DECLARE t text; s text; f regprocedure; BEGIN
 FOREACH t IN ARRAY ARRAY['repartidores','repartidor_vehiculos','repartidor_documentos','repartidor_negocios','ofertas_entrega','entregas','delivery_tarifas','delivery_liquidaciones','delivery_liquidacion_partidas'] LOOP
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=('public.'||t)::regclass) THEN RAISE EXCEPTION 'RLS desactivada en %',t; END IF;
  IF has_table_privilege('service_role','public.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN RAISE EXCEPTION 'service_role conserva privilegios en %',t; END IF;
  IF has_table_privilege('authenticated','public.'||t,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR NOT has_table_privilege('authenticated','public.'||t,'SELECT') THEN RAISE EXCEPTION 'authenticated debe tener solo SELECT en %',t; END IF;
  IF has_table_privilege('anon','public.'||t,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR (t<>'delivery_tarifas' AND has_table_privilege('anon','public.'||t,'SELECT')) THEN RAISE EXCEPTION 'anon con privilegios indebidos en %',t; END IF;
 END LOOP;
 FOREACH s IN ARRAY ARRAY['repartidor_vehiculos_id_seq','repartidor_documentos_id_seq','ofertas_entrega_id_seq','entregas_id_seq','delivery_tarifas_id_seq','delivery_liquidaciones_id_seq'] LOOP
  IF has_sequence_privilege('anon','public.'||s,'USAGE,SELECT,UPDATE') OR has_sequence_privilege('authenticated','public.'||s,'USAGE,SELECT,UPDATE') THEN RAISE EXCEPTION 'Secuencia expuesta: %',s; END IF;
 END LOOP;
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='privado' AND p.proname LIKE 'delivery\_%' LOOP
  IF has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('authenticated',f,'EXECUTE') THEN RAISE EXCEPTION 'Función interna ejecutable: %',f; END IF;
 END LOOP;
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND (p.proname LIKE 'repartidor\_%' OR p.proname LIKE 'negocio\_%repartidor%' OR p.proname LIKE '%\_entrega' OR p.proname LIKE 'interno\_%liquidacion%' OR p.proname LIKE '%tarifa\_delivery') LOOP
  IF has_function_privilege('anon',f,'EXECUTE') THEN RAISE EXCEPTION 'RPC de Delivery ejecutable por anon: %',f; END IF;
 END LOOP;
 IF NOT coalesce((SELECT 'search_path=""'=ANY(proconfig) AND prosecdef FROM pg_proc WHERE oid='privado.delivery_apto(uuid)'::regprocedure),false) THEN RAISE EXCEPTION 'delivery_apto sin search_path vacío'; END IF;
END $$;
COMMIT;

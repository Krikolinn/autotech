-- Fase 4: integración legal de Delivery en la infraestructura de 20261122 (versiones con hash y aceptaciones).
-- 1. Nuevos documentos versionables: términos de repartidores, política de gestión algorítmica y consentimiento de
--    ubicación; contexto de aceptación «repartidor». No publica ninguna versión (siguen siendo borradores en docs/legal).
-- 2. El derecho de acceso (ARCO) incluye los datos de Delivery del titular: perfil, vehículos, metadatos de documentos
--    (sin rutas), vínculos, entregas con su ubicación, liquidaciones y accesos administrativos a sus documentos (sin
--    identidad de quien accedió). Se conserva la exportación previa intacta y se le agrega la sección «delivery».
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.delivery_documentos_accesos') IS NULL THEN RAISE EXCEPTION 'Requiere 20261127_seguridad_documentos_sesiones'; END IF;
END $$;
CREATE TABLE privado.legal_delivery_respaldo (clave text PRIMARY KEY, definicion text NOT NULL);
ALTER TABLE privado.legal_delivery_respaldo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON privado.legal_delivery_respaldo FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.legal_delivery_respaldo SELECT conname,pg_get_constraintdef(oid) FROM pg_constraint
 WHERE (conrelid='public.documentos_legales'::regclass AND conname='documentos_legales_clave_check')
    OR (conrelid='public.aceptaciones_documentos'::regclass AND conname='aceptaciones_documentos_contexto_check');
DO $$ DECLARE c text; BEGIN
 IF (SELECT count(*) FROM privado.legal_delivery_respaldo)<>2 THEN RAISE EXCEPTION 'CHECK previos no encontrados'; END IF;
 SELECT definicion INTO c FROM privado.legal_delivery_respaldo WHERE clave='documentos_legales_clave_check';
 ALTER TABLE public.documentos_legales DROP CONSTRAINT documentos_legales_clave_check;
 EXECUTE 'ALTER TABLE public.documentos_legales ADD CONSTRAINT documentos_legales_clave_check '||left(c,length(c)-1)||' OR clave IN (''acuerdo_repartidor'',''politica_gestion_algoritmica'',''consentimiento_ubicacion_repartidor''))';
 SELECT definicion INTO c FROM privado.legal_delivery_respaldo WHERE clave='aceptaciones_documentos_contexto_check';
 ALTER TABLE public.aceptaciones_documentos DROP CONSTRAINT aceptaciones_documentos_contexto_check;
 EXECUTE 'ALTER TABLE public.aceptaciones_documentos ADD CONSTRAINT aceptaciones_documentos_contexto_check '||left(c,length(c)-1)||' OR contexto=''repartidor'')';
END $$;

ALTER FUNCTION privado.exportar_datos(uuid) RENAME TO exportar_datos_base;
CREATE FUNCTION privado.exportar_datos_delivery(uid uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object(
  'perfil_repartidor',(SELECT to_jsonb(r)-'revisado_por' FROM public.repartidores r WHERE usuario_id=uid),
  'vehiculos',(SELECT coalesce(jsonb_agg(to_jsonb(v)-'repartidor' ORDER BY id),'[]') FROM public.repartidor_vehiculos v WHERE repartidor=uid),
  'documentos',(SELECT coalesce(jsonb_agg(jsonb_build_object('tipo',tipo,'estado',estado,'vence_en',vence_en,'notas',notas,'archivo_guardado',archivo_ruta IS NOT NULL) ORDER BY id),'[]') FROM public.repartidor_documentos WHERE repartidor=uid),
  'vinculos',(SELECT coalesce(jsonb_agg(jsonb_build_object('negocio',f.nombre_comercial,'estado',v.estado,'resuelto_en',v.resuelto_en)),'[]') FROM public.repartidor_negocios v JOIN public.refaccionarias f ON f.id=v.refaccionaria_id WHERE v.repartidor=uid),
  'entregas',(SELECT coalesce(jsonb_agg(jsonb_build_object('sub_orden',sub_orden_id,'estado',estado,'asignada_en',asignada_en,'recogida_en',recogida_en,'entregada_en',entregada_en,'pago_repartidor',pago_repartidor,'ultima_lat',ultima_lat,'ultima_lng',ultima_lng,'ultima_en',ultima_en) ORDER BY id),'[]') FROM public.entregas WHERE repartidor=uid),
  'liquidaciones',(SELECT coalesce(jsonb_agg(jsonb_build_object('periodo_inicio',periodo_inicio,'periodo_fin',periodo_fin,'total',total,'estado',estado,'pagada_en',pagada_en) ORDER BY id),'[]') FROM public.delivery_liquidaciones WHERE repartidor=uid),
  'accesos_a_mis_documentos',(SELECT coalesce(jsonb_agg(jsonb_build_object('en',en,'motivo',motivo,'base',base_autorizacion) ORDER BY en),'[]') FROM public.delivery_documentos_accesos WHERE repartidor=uid));
$$;
CREATE FUNCTION privado.exportar_datos(uid uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN RETURN privado.exportar_datos_base(uid)||jsonb_build_object('delivery',privado.exportar_datos_delivery(uid)); END $$;
REVOKE ALL ON FUNCTION privado.exportar_datos_base(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.exportar_datos_delivery(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.exportar_datos(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;

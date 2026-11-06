-- PRIV-20261122: reversión de estructura. NO recupera datos suprimidos/anonimizados,
-- sesiones revocadas ni aceptaciones retiradas. Restaurarlos exige respaldo autorizado.
BEGIN;
CREATE OR REPLACE FUNCTION public.cliente_compartir_telefono(p_solicitud_id bigint,p_telefono text,p_consentimiento boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.solicitudes_servicio; t text;
BEGIN
 s:=privado.contacto_autorizar(p_solicitud_id,'cliente');
 IF NOT privado.contacto_privado_permitido(s) THEN RAISE EXCEPTION 'contacto_privado_no_disponible' USING ERRCODE='22023'; END IF;
 IF p_consentimiento IS DISTINCT FROM true THEN RAISE EXCEPTION 'consentimiento_requerido' USING ERRCODE='22023'; END IF;
 t:=regexp_replace(p_telefono,'[[:space:]-]','','g');
 IF t IS NULL OR t !~ '^[0-9]{10}$' THEN RAISE EXCEPTION 'telefono_invalido' USING ERRCODE='22023'; END IF;
 INSERT INTO public.contacto_servicio(solicitud_id,telefono,consentimiento_version,compartido_en)
 VALUES(s.id,t,'2026-11-v1',clock_timestamp()) ON CONFLICT(solicitud_id) DO UPDATE SET
 telefono=EXCLUDED.telefono,consentimiento_version=EXCLUDED.consentimiento_version,compartido_en=EXCLUDED.compartido_en,retirado_en=NULL,motivo_retiro=NULL;
 RETURN public.cliente_contacto_servicio(s.id);
END;
$$;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticator') THEN
  ALTER ROLE authenticator RESET pgrst.db_pre_request;
 END IF;
END $$;
DROP FUNCTION public.verificar_cuenta_activa();
DROP FUNCTION public.mantenimiento_privacidad();
DROP FUNCTION privado.minimizar_descripciones_servicio();
DROP FUNCTION privado.minimizar_destinos_pedidos();
DROP FUNCTION public.admin_publicar_documento_legal(text,text,text,text,boolean);
DROP FUNCTION public.retirar_consentimiento(text);
DROP FUNCTION public.aceptar_documento(text,text,text,text,bigint);
DROP FUNCTION public.documentos_pendientes();
DROP FUNCTION public.mis_aceptaciones();
DROP FUNCTION public.documentos_legales_vigentes();
DROP FUNCTION public.arco_marcar_atendida(bigint,text);
DROP FUNCTION public.arco_ejecutar_cancelacion(bigint);
DROP FUNCTION privado.anonimizar_cuenta(uuid);
DROP FUNCTION privado.minimizar_snapshot_pedido(bigint,jsonb,int);
DROP FUNCTION privado.minimizar_snapshot_destinos(jsonb);
DROP FUNCTION public.arco_exportar_titular(bigint);
DROP FUNCTION public.arco_resolver(bigint,text,text,text);
DROP FUNCTION public.arco_ampliar_plazo(bigint,text);
DROP FUNCTION public.arco_requerir_informacion(bigint,text);
DROP FUNCTION public.arco_registrar_verificacion(bigint,text,text);
DROP FUNCTION public.arco_tomar(bigint);
DROP FUNCTION public.arco_bandeja(text);
DROP FUNCTION public.arco_cancelar_mi_solicitud(bigint);
DROP FUNCTION public.arco_aportar_informacion(bigint,text);
DROP FUNCTION public.arco_mis_solicitudes();
DROP FUNCTION public.arco_crear_solicitud(text,text,text[]);
DROP FUNCTION privado.arco_bloquear(bigint,boolean);
DROP FUNCTION privado.arco_historiar(bigint,text,text);
DROP FUNCTION public.mis_datos_personales();
DROP FUNCTION privado.exportar_datos(uuid);
DROP FUNCTION public.cuenta_desactivar(text);
DROP FUNCTION privado.bloquear_acceso(uuid);
DROP FUNCTION public.cuenta_estado();
DROP FUNCTION public.cuenta_impedimentos_cancelacion();
DROP FUNCTION privado.impedimentos_cancelacion(uuid);
DROP FUNCTION privado.privacidad_auditar(text,uuid);
DROP FUNCTION privado.privacidad_uid();
DROP FUNCTION privado.autenticacion_reciente(int);
DROP FUNCTION privado.sumar_dias_habiles(timestamptz,int);
DROP TABLE public.aceptaciones_documentos;
DROP TABLE public.documentos_legales;
DROP TABLE public.historial_solicitud_arco;
DROP TABLE public.solicitudes_arco;
DROP TABLE public.dias_inhabiles;
DROP TABLE public.cuentas_estado;
DELETE FROM public.configuracion_publica WHERE clave IN ('retencion_destino_pedidos_dias','retencion_descripcion_servicio_dias');
DELETE FROM public.operadores_internos WHERE permiso='atender_arco';
ALTER TABLE public.operadores_internos DROP CONSTRAINT operadores_internos_permiso_check;
ALTER TABLE public.operadores_internos ADD CONSTRAINT operadores_internos_permiso_check CHECK (permiso IN ('revisar_negocios','revisar_prestadores','soporte_pedidos','disputas','supervisor_operaciones'));
CREATE OR REPLACE FUNCTION public.mis_permisos_internos()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('superadmin',privado.es_superadmin(),'permisos',
    (SELECT coalesce(jsonb_agg(p),'[]') FROM unnest(ARRAY['revisar_negocios','revisar_prestadores','soporte_pedidos','disputas','supervisor_operaciones']) p
      WHERE privado.tiene_permiso_interno(p)));
END;
$$;
CREATE OR REPLACE FUNCTION public.admin_otorgar_permiso_interno(p_usuario_id uuid,p_permiso text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT privado.es_superadmin() OR p_usuario_id=auth.uid() THEN
    RAISE EXCEPTION 'Solo superadmin, nunca a sí mismo' USING ERRCODE='42501'; END IF;
  IF p_usuario_id IS NULL OR p_permiso IS NULL OR p_permiso NOT IN
    ('revisar_negocios','revisar_prestadores','soporte_pedidos','disputas','supervisor_operaciones')
    OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id=p_usuario_id) THEN
    RAISE EXCEPTION 'Usuario o permiso inválido' USING ERRCODE='22023'; END IF;
  INSERT INTO public.operadores_internos(usuario_id,permiso,otorgado_por) VALUES(p_usuario_id,p_permiso,auth.uid())
    ON CONFLICT(usuario_id,permiso) DO UPDATE SET otorgado_por=auth.uid(),otorgado_en=clock_timestamp(),revocado_en=NULL;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,detalle)
    VALUES(auth.uid(),'otorgar_permiso_interno',p_usuario_id,jsonb_build_object('permiso',p_permiso));
END;
$$;
DROP TABLE privado.ajustes_privacidad;
COMMIT;
NOTIFY pgrst, 'reload schema';
NOTIFY pgrst, 'reload config';

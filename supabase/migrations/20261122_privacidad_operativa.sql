-- PRIV-20261122. Local. Nunca elimina auth.users ni altera cron.job.
BEGIN;
ALTER TABLE public.operadores_internos DROP CONSTRAINT operadores_internos_permiso_check;
ALTER TABLE public.operadores_internos ADD CONSTRAINT operadores_internos_permiso_check CHECK (permiso IN ('revisar_negocios','revisar_prestadores','soporte_pedidos','disputas','supervisor_operaciones','atender_arco'));
CREATE OR REPLACE FUNCTION public.mis_permisos_internos()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('superadmin',privado.es_superadmin(),'permisos',
    (SELECT coalesce(jsonb_agg(p),'[]') FROM unnest(ARRAY['revisar_negocios','revisar_prestadores','soporte_pedidos','disputas','supervisor_operaciones','atender_arco']) p
      WHERE privado.tiene_permiso_interno(p)));
END;
$$;
CREATE OR REPLACE FUNCTION public.admin_otorgar_permiso_interno(p_usuario_id uuid,p_permiso text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT privado.es_superadmin() OR p_usuario_id=auth.uid() THEN
    RAISE EXCEPTION 'Solo superadmin, nunca a sí mismo' USING ERRCODE='42501'; END IF;
  IF p_usuario_id IS NULL OR p_permiso IS NULL OR p_permiso NOT IN
    ('revisar_negocios','revisar_prestadores','soporte_pedidos','disputas','supervisor_operaciones','atender_arco')
    OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id=p_usuario_id) THEN
    RAISE EXCEPTION 'Usuario o permiso inválido' USING ERRCODE='22023'; END IF;
  INSERT INTO public.operadores_internos(usuario_id,permiso,otorgado_por) VALUES(p_usuario_id,p_permiso,auth.uid())
    ON CONFLICT(usuario_id,permiso) DO UPDATE SET otorgado_por=auth.uid(),otorgado_en=clock_timestamp(),revocado_en=NULL;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,detalle)
    VALUES(auth.uid(),'otorgar_permiso_interno',p_usuario_id,jsonb_build_object('permiso',p_permiso));
END;
$$;
CREATE TABLE privado.ajustes_privacidad (clave text PRIMARY KEY CHECK (clave IN ('anonimizacion_habilitada')), valor boolean NOT NULL);
INSERT INTO privado.ajustes_privacidad VALUES ('anonimizacion_habilitada',false);
REVOKE ALL ON privado.ajustes_privacidad FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE public.cuentas_estado (
 usuario_id uuid PRIMARY KEY REFERENCES auth.users(id),
 estado text NOT NULL CHECK (estado IN ('activa','desactivada','cancelacion_solicitada','bloqueada','anonimizada')),
 actualizada_en timestamptz NOT NULL DEFAULT now(), bloqueo_hasta timestamptz
);
CREATE TABLE public.dias_inhabiles (fecha date PRIMARY KEY);
CREATE TABLE public.solicitudes_arco (
 id bigserial PRIMARY KEY, titular_id uuid NOT NULL REFERENCES auth.users(id),
 folio text NOT NULL UNIQUE CHECK(length(folio)<=40),
 tipo text NOT NULL CHECK(tipo IN ('acceso','rectificacion','cancelacion','oposicion','revocacion')),
 descripcion text NOT NULL CHECK(length(btrim(descripcion)) BETWEEN 3 AND 2000),
 categorias text[] NOT NULL CHECK(cardinality(categorias) BETWEEN 1 AND 8 AND categorias <@ ARRAY['perfil','direcciones','garage','pedidos','servicios','chat','consentimientos','otros']::text[] AND array_position(categorias,NULL) IS NULL),
 estado text NOT NULL DEFAULT 'recibida' CHECK(estado IN ('recibida','requiere_informacion','en_atencion','procedente','improcedente','atendida','cancelada_por_titular')),
 recibida_en timestamptz NOT NULL DEFAULT now(), respuesta_limite timestamptz NOT NULL,
 efectividad_limite timestamptz, respuesta_en timestamptz,
 ampliacion_respuesta boolean NOT NULL DEFAULT false, ampliacion_efectividad boolean NOT NULL DEFAULT false,
 operador_id uuid REFERENCES auth.users(id), verificada_en timestamptz,
 nota_verificacion text CHECK(length(nota_verificacion)<=500),
 metodo_verificacion text CHECK(metodo_verificacion IN ('cuenta_autenticada','documento_presentado','representante_acreditado')),
 resultado text CHECK(resultado IN ('procedente','improcedente','parcial')),
 causa_art33 text CHECK(causa_art33 IN ('titular_no_acreditado','datos_no_en_posesion','lesion_derechos_tercero','impedimento_legal_o_autoridad','ya_realizado')),
 informacion_aportada text CHECK(length(informacion_aportada)<=2000), motivo_ampliacion_respuesta text CHECK(length(motivo_ampliacion_respuesta)<=2000), motivo_ampliacion_efectividad text CHECK(length(motivo_ampliacion_efectividad)<=2000),
 fundamento text CHECK(length(fundamento)<=2000), respuesta text CHECK(length(respuesta)<=2000), ejecutada_en timestamptz
);
CREATE INDEX solicitudes_arco_titular_idx ON public.solicitudes_arco(titular_id,recibida_en);
CREATE TABLE public.historial_solicitud_arco (
 id bigserial PRIMARY KEY, solicitud_id bigint NOT NULL REFERENCES public.solicitudes_arco(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id), evento text NOT NULL CHECK(evento IN ('creada','tomada','verificada','informacion_requerida','informacion_aportada','ampliada','resuelta','exportada','ejecutada','atendida','cancelada')),
 estado text NOT NULL CHECK(estado IN ('recibida','requiere_informacion','en_atencion','procedente','improcedente','atendida','cancelada_por_titular')),
 texto text CHECK(length(texto)<=2000), creada_en timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.documentos_legales (
 id bigserial PRIMARY KEY, clave text NOT NULL CHECK(clave IN ('terminos','privacidad_integral','privacidad_simplificado','acuerdo_refaccionaria','acuerdo_prestador','consentimiento_telefono_servicio','consentimiento_promociones')),
 version text NOT NULL CHECK(length(version) BETWEEN 1 AND 80), tipo text NOT NULL CHECK(tipo IN ('reconocimiento','aceptacion','consentimiento')),
 estado text NOT NULL CHECK(estado IN ('borrador','vigente','retirado')),
 ruta text NOT NULL CHECK(length(ruta) BETWEEN 1 AND 240 AND ruta ~ '^docs/legal/[a-zA-Z0-9_./-]+\.md$' AND ruta NOT LIKE '%..%'),
 hash_contenido text CHECK(hash_contenido ~ '^[0-9a-f]{64}$'), sustancial boolean NOT NULL DEFAULT true,
 publicado_por uuid REFERENCES auth.users(id), publicado_en timestamptz, UNIQUE(clave,version),
 CHECK(estado<>'vigente' OR (hash_contenido IS NOT NULL AND publicado_en IS NOT NULL))
);
CREATE UNIQUE INDEX documento_actual_idx ON public.documentos_legales(clave) WHERE estado='vigente';
CREATE TABLE public.aceptaciones_documentos (
 id bigserial PRIMARY KEY, usuario_id uuid NOT NULL REFERENCES auth.users(id), documento_id bigint NOT NULL REFERENCES public.documentos_legales(id),
 contexto text NOT NULL CHECK(contexto IN ('registro','checkout','auxilio','alta_comercial','perfil','invitacion')),
 tipo_negocio text CHECK(tipo_negocio IN ('refaccionaria','establecimiento')), negocio_id bigint,
 aceptado_en timestamptz NOT NULL DEFAULT now(), modo_prueba boolean NOT NULL, retirado_en timestamptz,
 CHECK((tipo_negocio IS NULL)=(negocio_id IS NULL))
);
CREATE FUNCTION privado.sumar_dias_habiles(p_inicio timestamptz,p_dias int) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v timestamptz:=p_inicio; n int:=0;
BEGIN
 IF p_dias IS NULL OR p_dias<0 OR p_dias>1000 THEN RAISE EXCEPTION 'Plazo inválido' USING ERRCODE='22023'; END IF;
 WHILE n<p_dias LOOP
  v:=((v AT TIME ZONE 'America/Mexico_City')+interval '1 day') AT TIME ZONE 'America/Mexico_City';
  IF extract(isodow FROM v AT TIME ZONE 'America/Mexico_City')<6 AND NOT EXISTS(SELECT 1 FROM public.dias_inhabiles WHERE fecha=(v AT TIME ZONE 'America/Mexico_City')::date) THEN n:=n+1; END IF;
 END LOOP;
 RETURN v;
END $$;
CREATE FUNCTION privado.autenticacion_reciente(minutos int) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE a jsonb; t numeric;
BEGIN
 IF minutos IS NULL OR minutos NOT BETWEEN 1 AND 60 OR jsonb_typeof(auth.jwt()->'amr') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 FOR a IN SELECT value FROM jsonb_array_elements(auth.jwt()->'amr') LOOP
  IF (a->>'timestamp') ~ '^[0-9]+([.][0-9]+)?$' THEN
   t:=(a->>'timestamp')::numeric;
   IF t BETWEEN extract(epoch FROM now())-minutos*60 AND extract(epoch FROM now()) THEN RETURN true; END IF;
  END IF;
 END LOOP;
 RETURN false;
END $$;
CREATE FUNCTION privado.privacidad_uid() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Recurso no disponible' USING ERRCODE='42501'; END IF;
 RETURN auth.uid();
END $$;
CREATE FUNCTION privado.privacidad_auditar(p_accion text,p_uid uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,detalle) VALUES(auth.uid(),p_accion,p_uid,'{}');
$$;
CREATE FUNCTION privado.impedimentos_cancelacion(uid uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v jsonb:='[]'; n int; b record; personal int; abiertos int; saldo int;
BEGIN
 SELECT count(*) INTO n FROM public.pedidos WHERE user_id=uid AND (estado IN ('Pendiente','Confirmada','Lista para recoger','En ruta','En proceso') OR EXISTS(SELECT 1 FROM public.sub_ordenes_envio s WHERE s.pedido_id=pedidos.id AND s.estado IN ('Pendiente','Confirmada','Lista para recoger','En ruta')));
 IF n>0 THEN v:=v||jsonb_build_array(jsonb_build_object('codigo','pedidos_activos','conteo',n)); END IF;
 SELECT count(*) INTO n FROM public.solicitudes_servicio WHERE cliente_id=uid AND estado IN ('abierta','con_ofertas','aceptada','en_camino','en_servicio');
 IF n>0 THEN v:=v||jsonb_build_array(jsonb_build_object('codigo','servicios_activos','conteo',n)); END IF;
 FOR b IN
  SELECT 'refaccionaria' tipo,refaccionaria_id id FROM public.personal_refaccionaria p WHERE usuario_id=uid AND activo AND rol_negocio='admin'
   AND NOT EXISTS(SELECT 1 FROM public.personal_refaccionaria x WHERE x.refaccionaria_id=p.refaccionaria_id AND x.usuario_id<>uid AND x.activo AND x.rol_negocio='admin')
  UNION ALL
  SELECT 'establecimiento',establecimiento_id FROM public.personal_establecimiento p WHERE usuario_id=uid AND activo AND rol_negocio='admin'
   AND NOT EXISTS(SELECT 1 FROM public.personal_establecimiento x WHERE x.establecimiento_id=p.establecimiento_id AND x.usuario_id<>uid AND x.activo AND x.rol_negocio='admin')
 LOOP
  SELECT count(*) INTO personal FROM (
   SELECT usuario_id FROM public.personal_refaccionaria WHERE b.tipo='refaccionaria' AND refaccionaria_id=b.id AND activo AND usuario_id<>uid
   UNION ALL SELECT usuario_id FROM public.personal_establecimiento WHERE b.tipo='establecimiento' AND establecimiento_id=b.id AND activo AND usuario_id<>uid) x;
  SELECT count(*) INTO abiertos FROM public.sub_ordenes_envio WHERE ((b.tipo='refaccionaria' AND refaccionaria_id=b.id) OR (b.tipo='establecimiento' AND establecimiento_id=b.id)) AND estado IN ('Pendiente','Confirmada','Lista para recoger','En ruta');
  IF b.tipo='establecimiento' THEN abiertos:=abiertos+(SELECT count(*) FROM public.solicitudes_servicio WHERE establecimiento_id=b.id AND estado IN ('aceptada','en_camino','en_servicio')); END IF;
  SELECT count(*) INTO saldo FROM public.comisiones_ledger l WHERE ((b.tipo='refaccionaria' AND l.refaccionaria_id=b.id) OR (b.tipo='establecimiento' AND l.establecimiento_id=b.id)) AND l.estado IN ('devengada','facturada') AND coalesce(l.importe,0)+coalesce((SELECT sum(importe) FROM public.comisiones_ajustes WHERE ledger_id=l.id),0)>coalesce((SELECT sum(a.importe) FROM public.comisiones_pagos_aplicaciones a JOIN public.comisiones_pagos_reportados p ON p.id=a.pago_id WHERE a.ledger_id=l.id AND p.estado='conciliado'),0);
  IF personal>0 THEN v:=v||jsonb_build_array(jsonb_build_object('codigo','admin_unico_personal','conteo',personal)); END IF;
  IF abiertos>0 THEN v:=v||jsonb_build_array(jsonb_build_object('codigo','admin_unico_operaciones','conteo',abiertos)); END IF;
  IF saldo>0 THEN v:=v||jsonb_build_array(jsonb_build_object('codigo','comisiones_pendientes','conteo',saldo)); END IF;
 END LOOP;
 RETURN v;
END $$;
CREATE FUNCTION public.cuenta_impedimentos_cancelacion() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT privado.impedimentos_cancelacion(privado.privacidad_uid()); $$;
CREATE FUNCTION public.cuenta_estado() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT coalesce((SELECT to_jsonb(c)-'usuario_id' FROM public.cuentas_estado c WHERE usuario_id=u),jsonb_build_object('estado','activa')) FROM (SELECT privado.privacidad_uid() AS u OFFSET 0) autorizado; $$;
CREATE FUNCTION privado.bloquear_acceso(uid uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE auth.users SET banned_until='infinity' WHERE id=uid;
 UPDATE auth.refresh_tokens SET revoked=true WHERE user_id=uid::text OR session_id IN (SELECT id FROM auth.sessions WHERE user_id=uid);
 DELETE FROM auth.sessions WHERE user_id=uid;
END $$;
CREATE FUNCTION public.cuenta_desactivar(p_confirmacion text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=privado.privacidad_uid();
BEGIN
 PERFORM 1 FROM auth.users WHERE id=u FOR UPDATE;
 IF p_confirmacion IS DISTINCT FROM 'DESACTIVAR' THEN RAISE EXCEPTION 'Confirmación inválida' USING ERRCODE='22023'; END IF;
 IF NOT privado.autenticacion_reciente(15) THEN RAISE EXCEPTION 'autenticacion_reciente_requerida' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.cuentas_estado WHERE usuario_id=u AND estado='anonimizada') THEN RAISE EXCEPTION 'Recurso no disponible' USING ERRCODE='42501'; END IF;
 PERFORM privado.bloquear_acceso(u);
 INSERT INTO public.cuentas_estado(usuario_id,estado) VALUES(u,'desactivada') ON CONFLICT(usuario_id) DO UPDATE SET estado='desactivada',actualizada_en=now();
 PERFORM privado.privacidad_auditar('cuenta_desactivada',u);
END $$;
CREATE FUNCTION privado.exportar_datos(uid uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v jsonb; a jsonb; t text;
BEGIN
 v:=jsonb_build_object('perfil',(SELECT to_jsonb(p)-'rol' FROM public.profiles p WHERE id=uid));
 FOREACH t IN ARRAY ARRAY['direcciones_clientes','garage_vehiculos','carritos','historial_busquedas','productos_vistos','mensajes_chat','conversaciones_agente_ia'] LOOP
  EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(x)),''[]'') FROM public.%I x WHERE user_id=$1',t) INTO a USING uid;
  v:=v||jsonb_build_object(t,a);
 END LOOP;
 RETURN v||jsonb_build_object(
 'carrito_items',(SELECT coalesce(jsonb_agg(to_jsonb(i)),'[]') FROM public.carrito_items i JOIN public.carritos c ON c.id=i.carrito_id WHERE c.user_id=uid),
 'pedidos',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'estado',estado,'total',total,'direccion',direccion,'creado_en',created_at)),'[]') FROM public.pedidos WHERE user_id=uid),
 'sub_ordenes',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'pedido_id',s.pedido_id,'estado',s.estado,'destino',s.destino_texto,'latitud',s.destino_gps_lat,'longitud',s.destino_gps_lng)),'[]') FROM public.sub_ordenes_envio s JOIN public.pedidos p ON p.id=s.pedido_id WHERE p.user_id=uid),
 'servicios',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'categoria',categoria,'descripcion',descripcion,'estado',estado,'latitud',latitud,'longitud',longitud,'referencia',referencia_ubicacion)),'[]') FROM public.solicitudes_servicio WHERE cliente_id=uid),
 'solicitudes_arco',(SELECT coalesce(jsonb_agg(to_jsonb(s)-'operador_id'-'titular_id'),'[]') FROM public.solicitudes_arco s WHERE titular_id=uid),
 'resenas',(SELECT coalesce(jsonb_agg(to_jsonb(r)-'user_id'),'[]') FROM public.resenas_ecosistema r WHERE user_id=uid),
 'membresias',(SELECT coalesce(jsonb_agg(x),'[]') FROM (SELECT jsonb_build_object('tipo','refaccionaria','negocio_id',refaccionaria_id,'rol',rol_negocio,'activo',activo) x FROM public.personal_refaccionaria WHERE usuario_id=uid UNION ALL SELECT jsonb_build_object('tipo','establecimiento','negocio_id',establecimiento_id,'rol',rol_negocio,'activo',activo) FROM public.personal_establecimiento WHERE usuario_id=uid) m),
 'partidas_pedidos',(SELECT coalesce(jsonb_agg(jsonb_build_object('pedido_id',i.pedido_id,'producto_id',i.producto_id,'cantidad',i.cantidad)),'[]') FROM public.pedido_items i JOIN public.pedidos p ON p.id=i.pedido_id WHERE p.user_id=uid),
 'contacto_servicio',(SELECT coalesce(jsonb_agg(jsonb_build_object('solicitud_id',c.solicitud_id,'telefono',c.telefono,'consentimiento_version',c.consentimiento_version,'compartido_en',c.compartido_en,'retirado_en',c.retirado_en)),'[]') FROM public.contacto_servicio c JOIN public.solicitudes_servicio s ON s.id=c.solicitud_id WHERE s.cliente_id=uid),
 'mensajes_servicio_propios',(SELECT coalesce(jsonb_agg(jsonb_build_object('solicitud_id',solicitud_id,'codigo',codigo,'minutos',minutos,'creado_en',creado_en)),'[]') FROM public.mensajes_servicio WHERE actor_id=uid),
 'aceptaciones',(SELECT coalesce(jsonb_agg(jsonb_build_object('clave',d.clave,'version',d.version,'contexto',a.contexto,'aceptado_en',a.aceptado_en,'retirado_en',a.retirado_en,'modo_prueba',a.modo_prueba)),'[]') FROM public.aceptaciones_documentos a JOIN public.documentos_legales d ON d.id=a.documento_id WHERE a.usuario_id=uid));
END $$;
CREATE FUNCTION public.mis_datos_personales() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=privado.privacidad_uid();
BEGIN PERFORM privado.privacidad_auditar('exportacion_personal',u); RETURN privado.exportar_datos(u); END $$;
CREATE FUNCTION privado.arco_historiar(p_id bigint,p_evento text,p_texto text DEFAULT NULL) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 INSERT INTO public.historial_solicitud_arco(solicitud_id,actor_id,evento,estado,texto) SELECT id,auth.uid(),p_evento,estado,p_texto FROM public.solicitudes_arco WHERE id=p_id;
$$;
CREATE FUNCTION privado.arco_bloquear(p_id bigint,p_operador boolean) RETURNS public.solicitudes_arco LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.solicitudes_arco;
BEGIN
 IF p_operador AND NOT privado.tiene_permiso_interno('atender_arco') THEN RAISE EXCEPTION 'Recurso no disponible' USING ERRCODE='42501'; END IF;
 SELECT * INTO v FROM public.solicitudes_arco WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR auth.uid() IS NULL OR (p_operador AND v.titular_id=auth.uid()) OR (NOT p_operador AND v.titular_id<>auth.uid()) THEN RAISE EXCEPTION 'Recurso no disponible' USING ERRCODE='42501'; END IF;
 RETURN v;
END $$;
CREATE FUNCTION public.arco_crear_solicitud(p_tipo text,p_descripcion text,p_categorias text[]) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=privado.privacidad_uid(); v public.solicitudes_arco;
BEGIN
 PERFORM 1 FROM auth.users WHERE id=u FOR UPDATE;
 IF NOT privado.autenticacion_reciente(15) THEN RAISE EXCEPTION 'autenticacion_reciente_requerida' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=u AND email_confirmed_at IS NOT NULL) THEN RAISE EXCEPTION 'correo_no_confirmado' USING ERRCODE='42501'; END IF;
 IF (SELECT count(*) FROM public.solicitudes_arco WHERE titular_id=u AND tipo=p_tipo AND estado IN ('recibida','requiere_informacion','en_atencion','procedente'))>=2 OR (SELECT count(*) FROM public.solicitudes_arco WHERE titular_id=u AND recibida_en>=date_trunc('day',now() AT TIME ZONE 'America/Mexico_City') AT TIME ZONE 'America/Mexico_City')>=5 THEN RAISE EXCEPTION 'limite_solicitudes' USING ERRCODE='22023'; END IF;
 IF p_tipo='cancelacion' AND privado.impedimentos_cancelacion(u)<>'[]'::jsonb THEN RAISE EXCEPTION 'cancelacion_con_impedimentos' USING ERRCODE='22023'; END IF;
 INSERT INTO public.solicitudes_arco(titular_id,folio,tipo,descripcion,categorias,respuesta_limite) VALUES(u,'ARCO-'||upper(replace(gen_random_uuid()::text,'-','')),p_tipo,p_descripcion,p_categorias,privado.sumar_dias_habiles(now(),20)) RETURNING * INTO v;
 IF p_tipo='cancelacion' THEN INSERT INTO public.cuentas_estado(usuario_id,estado) VALUES(u,'cancelacion_solicitada') ON CONFLICT(usuario_id) DO UPDATE SET estado='cancelacion_solicitada',actualizada_en=now(); END IF;
 PERFORM privado.arco_historiar(v.id,'creada');
 RETURN to_jsonb(v)-'titular_id'-'operador_id';
END $$;
CREATE FUNCTION public.arco_mis_solicitudes() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(s)-'titular_id'-'operador_id' ORDER BY recibida_en DESC),'[]') FROM public.solicitudes_arco s WHERE titular_id=privado.privacidad_uid();
$$;
CREATE FUNCTION public.arco_aportar_informacion(p_id bigint,p_texto text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.solicitudes_arco:=privado.arco_bloquear(p_id,false);
BEGIN
 IF v.estado<>'requiere_informacion' OR p_texto IS NULL OR length(btrim(p_texto)) NOT BETWEEN 3 AND 2000 THEN RAISE EXCEPTION 'Información inválida' USING ERRCODE='22023'; END IF;
 UPDATE public.solicitudes_arco SET estado='en_atencion',informacion_aportada=p_texto WHERE id=p_id;
 PERFORM privado.arco_historiar(p_id,'informacion_aportada');
END $$;
CREATE FUNCTION public.arco_cancelar_mi_solicitud(p_id bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.solicitudes_arco:=privado.arco_bloquear(p_id,false);
BEGIN
 IF v.estado NOT IN ('recibida','requiere_informacion','en_atencion') THEN RAISE EXCEPTION 'Estado inválido' USING ERRCODE='22023'; END IF;
 UPDATE public.solicitudes_arco SET estado='cancelada_por_titular' WHERE id=p_id;
 IF v.tipo='cancelacion' AND NOT EXISTS(SELECT 1 FROM public.solicitudes_arco WHERE titular_id=v.titular_id AND tipo='cancelacion' AND estado IN ('recibida','requiere_informacion','en_atencion','procedente')) THEN UPDATE public.cuentas_estado SET estado='activa',actualizada_en=now() WHERE usuario_id=v.titular_id AND estado='cancelacion_solicitada'; END IF;
 PERFORM privado.arco_historiar(p_id,'cancelada');
END $$;
CREATE FUNCTION public.arco_bandeja(p_estado text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT privado.tiene_permiso_interno('atender_arco') THEN RAISE EXCEPTION 'Recurso no disponible' USING ERRCODE='42501'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'folio',s.folio,'tipo',s.tipo,'estado',s.estado,'respuesta_limite',s.respuesta_limite,'efectividad_limite',s.efectividad_limite,'correo',u.email,'dias_restantes',(SELECT count(*) FROM generate_series((now() AT TIME ZONE 'America/Mexico_City')::date+1,(coalesce(s.efectividad_limite,s.respuesta_limite) AT TIME ZONE 'America/Mexico_City')::date,interval '1 day') g WHERE extract(isodow FROM g)<6 AND NOT EXISTS(SELECT 1 FROM public.dias_inhabiles WHERE fecha=g::date))) ORDER BY s.recibida_en),'[]') FROM public.solicitudes_arco s JOIN auth.users u ON u.id=s.titular_id WHERE s.titular_id<>auth.uid() AND (p_estado IS NULL OR s.estado=p_estado));
END $$;
CREATE FUNCTION public.arco_tomar(p_id bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.solicitudes_arco:=privado.arco_bloquear(p_id,true);
BEGIN
 IF v.estado<>'recibida' THEN RAISE EXCEPTION 'Estado inválido' USING ERRCODE='22023'; END IF;
 UPDATE public.solicitudes_arco SET estado='en_atencion',operador_id=auth.uid() WHERE id=p_id;
 PERFORM privado.arco_historiar(p_id,'tomada');
END $$;
CREATE FUNCTION public.arco_registrar_verificacion(p_id bigint,p_metodo text,p_nota text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.solicitudes_arco:=privado.arco_bloquear(p_id,true);
BEGIN
 IF v.estado<>'en_atencion' OR p_metodo IS NULL OR p_metodo NOT IN ('cuenta_autenticada','documento_presentado','representante_acreditado') OR p_nota IS NULL OR length(btrim(p_nota)) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Verificación inválida' USING ERRCODE='22023'; END IF;
 UPDATE public.solicitudes_arco SET metodo_verificacion=p_metodo,nota_verificacion=p_nota,verificada_en=now() WHERE id=p_id;
 -- Se guarda solo el método: nunca copia documentos o datos identificativos a historial/auditoría.
 PERFORM privado.arco_historiar(p_id,'verificada');
END $$;
CREATE FUNCTION public.arco_requerir_informacion(p_id bigint,p_texto text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.solicitudes_arco:=privado.arco_bloquear(p_id,true);
BEGIN
 IF v.estado<>'en_atencion' OR p_texto IS NULL OR length(btrim(p_texto)) NOT BETWEEN 3 AND 2000 THEN RAISE EXCEPTION 'Información inválida' USING ERRCODE='22023'; END IF;
 UPDATE public.solicitudes_arco SET estado='requiere_informacion',respuesta=p_texto WHERE id=p_id;
 PERFORM privado.arco_historiar(p_id,'informacion_requerida');
END $$;
CREATE FUNCTION public.arco_ampliar_plazo(p_id bigint,p_motivo text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.solicitudes_arco:=privado.arco_bloquear(p_id,true);
BEGIN
 IF p_motivo IS NULL OR length(btrim(p_motivo)) NOT BETWEEN 3 AND 2000 THEN RAISE EXCEPTION 'Motivo obligatorio' USING ERRCODE='22023'; END IF;
 IF v.estado IN ('recibida','en_atencion','requiere_informacion') AND NOT v.ampliacion_respuesta THEN
  UPDATE public.solicitudes_arco SET respuesta_limite=privado.sumar_dias_habiles(respuesta_limite,20),ampliacion_respuesta=true,motivo_ampliacion_respuesta=p_motivo WHERE id=p_id;
 ELSIF v.estado='procedente' AND NOT v.ampliacion_efectividad THEN
  UPDATE public.solicitudes_arco SET efectividad_limite=privado.sumar_dias_habiles(efectividad_limite,15),ampliacion_efectividad=true,motivo_ampliacion_efectividad=p_motivo WHERE id=p_id;
 ELSE RAISE EXCEPTION 'Plazo ya ampliado o cerrado' USING ERRCODE='22023'; END IF;
 PERFORM privado.arco_historiar(p_id,'ampliada');
END $$;
CREATE FUNCTION public.arco_resolver(p_id bigint,p_resultado text,p_causa_art33 text,p_fundamento text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.solicitudes_arco:=privado.arco_bloquear(p_id,true);
BEGIN
 IF v.estado<>'en_atencion' OR p_resultado IS NULL OR p_resultado NOT IN ('procedente','improcedente','parcial') OR p_fundamento IS NULL OR length(btrim(p_fundamento)) NOT BETWEEN 3 AND 2000 OR (p_resultado IN ('improcedente','parcial') AND (p_causa_art33 IS NULL OR p_causa_art33 NOT IN ('titular_no_acreditado','datos_no_en_posesion','lesion_derechos_tercero','impedimento_legal_o_autoridad','ya_realizado'))) THEN RAISE EXCEPTION 'Resolución inválida: causa art. 33 y fundamento requeridos' USING ERRCODE='22023'; END IF;
 IF p_resultado IN ('procedente','parcial') AND v.verificada_en IS NULL THEN RAISE EXCEPTION 'Identidad no verificada' USING ERRCODE='22023'; END IF;
 UPDATE public.solicitudes_arco SET resultado=p_resultado,causa_art33=p_causa_art33,fundamento=p_fundamento,estado=CASE WHEN p_resultado='improcedente' THEN 'improcedente' ELSE 'procedente' END,respuesta_en=now(),efectividad_limite=CASE WHEN p_resultado<>'improcedente' THEN privado.sumar_dias_habiles(now(),15) END WHERE id=p_id;
 PERFORM privado.arco_historiar(p_id,'resuelta');
END $$;
CREATE FUNCTION public.arco_exportar_titular(p_id bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.solicitudes_arco:=privado.arco_bloquear(p_id,true);
BEGIN
 IF v.tipo<>'acceso' OR v.estado<>'en_atencion' OR v.verificada_en IS NULL THEN RAISE EXCEPTION 'Exportación no disponible' USING ERRCODE='42501'; END IF;
 PERFORM privado.arco_historiar(p_id,'exportada');
 PERFORM privado.privacidad_auditar('exportacion_arco',v.titular_id);
 RETURN privado.exportar_datos(v.titular_id);
END $$;
-- Checkout conserva una segunda copia del destino dentro de pedidos.items.
-- Se minimiza también esa copia sin alterar partidas, importes ni códigos de entrega.
CREATE FUNCTION privado.minimizar_snapshot_destinos(p_snapshot jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE v jsonb:=p_snapshot; k text; fila jsonb; filas jsonb; d jsonb; c text;
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'object' THEN RETURN v; END IF;
 FOREACH k IN ARRAY ARRAY['sub_ordenes','servicios'] LOOP
  IF jsonb_typeof(v->k) IS DISTINCT FROM 'array' THEN CONTINUE; END IF;
  filas:='[]';
  FOR fila IN SELECT value FROM jsonb_array_elements(v->k) LOOP
   IF jsonb_typeof(fila)='object' THEN
    IF jsonb_typeof(fila->'destino')='object' THEN
     d:=(fila->'destino')-'direccion_id'-'direccion'-'etiqueta'-'texto'-'clave';
     FOREACH c IN ARRAY ARRAY['lat','lng'] LOOP
      IF jsonb_typeof(d->c)='number' THEN d:=jsonb_set(d,ARRAY[c],to_jsonb(round((d->>c)::numeric,2))); END IF;
     END LOOP;
     -- clave es el agrupador del cálculo (puede contener GPS), no un código de entrega.
     fila:=jsonb_set(fila-'clave',ARRAY['destino'],d);
    END IF;
    FOREACH c IN ARRAY ARRAY['origen_lat','origen_lng'] LOOP
     IF jsonb_typeof(fila->c)='number' THEN fila:=jsonb_set(fila,ARRAY[c],to_jsonb(round((fila->>c)::numeric,2))); END IF;
    END LOOP;
   END IF;
   filas:=filas||jsonb_build_array(fila);
  END LOOP;
  v:=jsonb_set(v,ARRAY[k],filas);
 END LOOP;
 RETURN v;
END $$;

CREATE FUNCTION privado.minimizar_snapshot_pedido(p_id bigint,p_snapshot jsonb,p_dias int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v jsonb:=p_snapshot; k text; fila jsonb; filas jsonb;
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'object' THEN RETURN v; END IF;
 FOREACH k IN ARRAY ARRAY['sub_ordenes','servicios'] LOOP
  IF jsonb_typeof(v->k) IS DISTINCT FROM 'array' THEN CONTINUE; END IF;
  filas:='[]';
  FOR fila IN SELECT value FROM jsonb_array_elements(v->k) LOOP
   IF jsonb_typeof(fila->'destino')='object' AND EXISTS(
    SELECT 1 FROM public.sub_ordenes_envio s WHERE s.pedido_id=p_id
     AND s.tipo_suborden=CASE k WHEN 'sub_ordenes' THEN 'refacciones' ELSE 'servicio' END
     AND (CASE k WHEN 'sub_ordenes' THEN s.refaccionaria_id ELSE s.establecimiento_id END)
       IS NOT DISTINCT FROM (CASE k WHEN 'sub_ordenes' THEN fila->>'refaccionaria_id' ELSE fila->>'establecimiento_id' END)::bigint
     AND s.destino_tipo=fila#>>'{destino,tipo}'
     AND s.destino_direccion_id IS NOT DISTINCT FROM (fila#>>'{destino,direccion_id}')::bigint
     AND s.destino_gps_lat IS NOT DISTINCT FROM (fila#>>'{destino,lat}')::double precision
     AND s.destino_gps_lng IS NOT DISTINCT FROM (fila#>>'{destino,lng}')::double precision
     AND s.estado IN ('Entregada','Cancelada','Rechazada','Expirada')
     AND s.updated_at<now()-make_interval(days=>p_dias)
   ) THEN
    fila:=privado.minimizar_snapshot_destinos(jsonb_build_object(k,jsonb_build_array(fila)))->k->0;
   END IF;
   filas:=filas||jsonb_build_array(fila);
  END LOOP;
  v:=jsonb_set(v,ARRAY[k],filas);
 END LOOP;
 RETURN v;
END $$;

CREATE FUNCTION privado.anonimizar_cuenta(uid uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t text;
BEGIN
 PERFORM 1 FROM auth.users WHERE id=uid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Recurso no disponible' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.cuentas_estado WHERE usuario_id=uid AND estado='anonimizada') THEN RETURN; END IF;
 PERFORM privado.bloquear_acceso(uid);
 UPDATE public.sub_ordenes_envio SET destino_direccion_id=NULL,destino_texto=NULL,destino_gps_lat=round(destino_gps_lat::numeric,2),destino_gps_lng=round(destino_gps_lng::numeric,2) WHERE pedido_id IN (SELECT id FROM public.pedidos WHERE user_id=uid);
 UPDATE public.pedidos SET direccion=NULL,notas_cliente=NULL,items=privado.minimizar_snapshot_destinos(items) WHERE user_id=uid;
 UPDATE public.solicitudes_servicio SET descripcion='[eliminada por solicitud del titular]',referencia_ubicacion=NULL,latitud=round(latitud::numeric,2),longitud=round(longitud::numeric,2) WHERE cliente_id=uid;
 DELETE FROM public.carrito_items WHERE carrito_id IN (SELECT id FROM public.carritos WHERE user_id=uid);
 FOREACH t IN ARRAY ARRAY['direcciones_clientes','garage_vehiculos','carritos','historial_busquedas','productos_vistos','mensajes_chat','conversaciones_agente_ia'] LOOP
  EXECUTE format('DELETE FROM public.%I WHERE user_id=$1',t) USING uid;
 END LOOP;
 DELETE FROM public.notificaciones WHERE destinatario_id=uid;
 UPDATE public.contacto_servicio SET telefono=NULL,retirado_en=coalesce(retirado_en,now()),motivo_retiro='cliente' WHERE solicitud_id IN (SELECT id FROM public.solicitudes_servicio WHERE cliente_id=uid);
 UPDATE public.aceptaciones_documentos a SET retirado_en=coalesce(retirado_en,now()) FROM public.documentos_legales d WHERE a.documento_id=d.id AND d.tipo='consentimiento' AND a.usuario_id=uid;
 UPDATE public.profiles SET full_name='Usuario eliminado',email=NULL,telefono=NULL WHERE id=uid;
 UPDATE auth.users SET email='anonimizado+'||uid::text||'@invalid.autotech.local',raw_user_meta_data='{}',raw_app_meta_data='{}',encrypted_password='',phone=NULL,banned_until='infinity' WHERE id=uid;
 UPDATE auth.identities SET identity_data='{}' WHERE user_id=uid;
 -- Algunas réplicas antiguas no tienen el nombre mostrado de reseñas.
 IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='resenas_ecosistema' AND column_name='autor_nombre') THEN EXECUTE 'UPDATE public.resenas_ecosistema SET autor_nombre=''Usuario eliminado'' WHERE user_id=$1' USING uid; END IF;
 UPDATE public.personal_refaccionaria SET activo=false WHERE usuario_id=uid;
 UPDATE public.personal_establecimiento SET activo=false WHERE usuario_id=uid;
 INSERT INTO public.cuentas_estado(usuario_id,estado,bloqueo_hasta) VALUES(uid,'anonimizada',NULL) ON CONFLICT(usuario_id) DO UPDATE SET estado='anonimizada',actualizada_en=now();
 -- NULL: periodo jurídico pendiente, no inventa una prescripción ni borra al vencerla.
 PERFORM privado.privacidad_auditar('cuenta_anonimizada',uid);
END $$;
CREATE FUNCTION public.arco_ejecutar_cancelacion(p_id bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.solicitudes_arco:=privado.arco_bloquear(p_id,true);
BEGIN
 IF v.tipo<>'cancelacion' OR v.estado<>'procedente' OR v.resultado<>'procedente' OR v.verificada_en IS NULL THEN RAISE EXCEPTION 'Cancelación no disponible' USING ERRCODE='42501'; END IF;
 -- Irreversible: apagada hasta la revisión legal; solo se enciende con SQL del dueño.
 IF NOT coalesce((SELECT valor FROM privado.ajustes_privacidad WHERE clave='anonimizacion_habilitada'),false) THEN
  RAISE EXCEPTION 'anonimizacion_deshabilitada' USING ERRCODE='42501',
   HINT='La anonimización de cuentas está deshabilitada hasta concluir la revisión legal.'; END IF;
 PERFORM 1 FROM auth.users WHERE id=v.titular_id FOR UPDATE;
 IF privado.impedimentos_cancelacion(v.titular_id)<>'[]'::jsonb THEN RAISE EXCEPTION 'cancelacion_con_impedimentos' USING ERRCODE='22023'; END IF;
 IF v.ejecutada_en IS NOT NULL THEN RETURN; END IF;
 PERFORM privado.anonimizar_cuenta(v.titular_id);
 UPDATE public.solicitudes_arco SET ejecutada_en=now() WHERE id=p_id;
 PERFORM privado.arco_historiar(p_id,'ejecutada');
END $$;
CREATE FUNCTION public.arco_marcar_atendida(p_id bigint,p_respuesta text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.solicitudes_arco:=privado.arco_bloquear(p_id,true);
BEGIN
 IF v.estado NOT IN ('procedente','improcedente') OR p_respuesta IS NULL OR length(btrim(p_respuesta)) NOT BETWEEN 3 AND 2000 OR (v.tipo='cancelacion' AND v.resultado='procedente' AND v.ejecutada_en IS NULL) THEN RAISE EXCEPTION 'Respuesta inválida o cancelación pendiente' USING ERRCODE='22023'; END IF;
 UPDATE public.solicitudes_arco SET estado='atendida',respuesta=p_respuesta WHERE id=p_id;
 PERFORM privado.arco_historiar(p_id,'atendida');
END $$;
CREATE FUNCTION public.documentos_legales_vigentes() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('clave',clave,'version',version,'tipo',tipo,'estado',estado,'ruta',ruta,'hash_contenido',hash_contenido) ORDER BY clave),'[]') FROM public.documentos_legales d WHERE estado='vigente' OR (estado='borrador' AND public.modo_demo_activo() AND NOT EXISTS(SELECT 1 FROM public.documentos_legales x WHERE x.clave=d.clave AND x.estado='vigente') AND NOT EXISTS(SELECT 1 FROM public.documentos_legales x WHERE x.clave=d.clave AND x.estado='borrador' AND x.id>d.id));
$$;
CREATE FUNCTION public.mis_aceptaciones() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(a)-'usuario_id'||jsonb_build_object('clave',d.clave,'version',d.version,'tipo',d.tipo)),'[]') FROM public.aceptaciones_documentos a JOIN public.documentos_legales d ON d.id=a.documento_id WHERE a.usuario_id=privado.privacidad_uid();
$$;
CREATE FUNCTION public.documentos_pendientes() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=privado.privacidad_uid();
BEGIN
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('clave',d.clave,'version',d.version,'tipo',d.tipo,'estado',d.estado,'ruta',d.ruta)),'[]') FROM public.documentos_legales d WHERE d.estado='vigente' AND NOT EXISTS(SELECT 1 FROM public.aceptaciones_documentos a JOIN public.documentos_legales previo ON previo.id=a.documento_id WHERE a.usuario_id=u AND previo.clave=d.clave AND a.retirado_en IS NULL AND NOT a.modo_prueba AND (a.documento_id=d.id OR (NOT d.sustancial AND previo.publicado_en>=coalesce((SELECT max(c.publicado_en) FROM public.documentos_legales c WHERE c.clave=d.clave AND c.sustancial AND c.publicado_en<=d.publicado_en),'-infinity'::timestamptz)))));
END $$;
CREATE FUNCTION public.aceptar_documento(p_clave text,p_version text,p_contexto text,p_tipo_negocio text DEFAULT NULL,p_negocio_id bigint DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=privado.privacidad_uid(); d public.documentos_legales; demo boolean; n bigint;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_clave,22));
 SELECT * INTO d FROM public.documentos_legales WHERE clave=p_clave AND version=p_version FOR SHARE;
 IF NOT FOUND OR d.estado='retirado' OR EXISTS(SELECT 1 FROM public.documentos_legales x WHERE x.clave=p_clave AND (x.estado='vigente' AND x.id<>d.id OR d.estado='borrador' AND x.estado='borrador' AND x.id>d.id)) THEN RAISE EXCEPTION 'documento_no_vigente' USING ERRCODE='22023'; END IF;
 SELECT coalesce(valor='true'::jsonb,false) INTO demo FROM public.configuracion_publica WHERE clave='modo_demo';
 IF d.estado<>'vigente' AND NOT coalesce(demo,false) THEN RAISE EXCEPTION 'documento_no_vigente' USING ERRCODE='22023'; END IF;
 IF p_clave IN ('acuerdo_refaccionaria','acuerdo_prestador') THEN
  IF (p_clave='acuerdo_refaccionaria' AND p_tipo_negocio IS DISTINCT FROM 'refaccionaria') OR (p_clave='acuerdo_prestador' AND p_tipo_negocio IS DISTINCT FROM 'establecimiento') OR p_negocio_id IS NULL OR NOT (
   EXISTS(SELECT 1 FROM public.personal_refaccionaria WHERE p_tipo_negocio='refaccionaria' AND refaccionaria_id=p_negocio_id AND usuario_id=u AND activo AND rol_negocio='admin') OR EXISTS(SELECT 1 FROM public.personal_establecimiento WHERE p_tipo_negocio='establecimiento' AND establecimiento_id=p_negocio_id AND usuario_id=u AND activo AND rol_negocio='admin')) THEN RAISE EXCEPTION 'Recurso no disponible' USING ERRCODE='42501'; END IF;
 ELSIF p_tipo_negocio IS NOT NULL OR p_negocio_id IS NOT NULL THEN RAISE EXCEPTION 'Contexto inválido' USING ERRCODE='22023'; END IF;
 INSERT INTO public.aceptaciones_documentos(usuario_id,documento_id,contexto,tipo_negocio,negocio_id,modo_prueba) VALUES(u,d.id,p_contexto,p_tipo_negocio,p_negocio_id,d.estado<>'vigente') RETURNING id INTO n;
 RETURN jsonb_build_object('id',n,'modo_prueba',d.estado<>'vigente');
END $$;
CREATE FUNCTION public.retirar_consentimiento(p_clave text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=privado.privacidad_uid();
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.documentos_legales WHERE clave=p_clave AND tipo='consentimiento') THEN RAISE EXCEPTION 'Solo consentimientos' USING ERRCODE='22023'; END IF;
 UPDATE public.aceptaciones_documentos a SET retirado_en=now() FROM public.documentos_legales d WHERE a.documento_id=d.id AND a.usuario_id=u AND d.clave=p_clave AND a.retirado_en IS NULL;
 IF p_clave='consentimiento_telefono_servicio' THEN UPDATE public.contacto_servicio SET telefono=NULL,retirado_en=now(),motivo_retiro='cliente' WHERE solicitud_id IN (SELECT id FROM public.solicitudes_servicio WHERE cliente_id=u); END IF;
 PERFORM privado.privacidad_auditar('consentimiento_retirado',u);
END $$;
CREATE FUNCTION public.admin_publicar_documento_legal(p_clave text,p_version text,p_hash text,p_ruta text,p_sustancial boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d public.documentos_legales;
BEGIN
 IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Recurso no disponible' USING ERRCODE='42501'; END IF;
 IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_sustancial IS NULL THEN RAISE EXCEPTION 'Publicación inválida' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_clave,22));
 SELECT * INTO d FROM public.documentos_legales WHERE clave=p_clave ORDER BY id DESC LIMIT 1;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM public.documentos_legales WHERE clave=p_clave AND version=p_version AND estado<>'borrador') THEN RAISE EXCEPTION 'Versión inmutable o clave inválida' USING ERRCODE='22023'; END IF;
 UPDATE public.documentos_legales SET estado='retirado' WHERE clave=p_clave AND estado='vigente';
 INSERT INTO public.documentos_legales(clave,version,tipo,estado,ruta,hash_contenido,sustancial,publicado_por,publicado_en) VALUES(p_clave,p_version,d.tipo,'vigente',p_ruta,p_hash,p_sustancial,auth.uid(),clock_timestamp()) ON CONFLICT(clave,version) DO UPDATE SET estado='vigente',ruta=excluded.ruta,hash_contenido=excluded.hash_contenido,sustancial=excluded.sustancial,publicado_por=excluded.publicado_por,publicado_en=excluded.publicado_en;
 INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle) VALUES(auth.uid(),'documento_legal_publicado',jsonb_build_object('clave',p_clave,'version',p_version,'hash',p_hash,'sustancial',p_sustancial));
END $$;
CREATE OR REPLACE FUNCTION public.cliente_compartir_telefono(p_solicitud_id bigint,p_telefono text,p_consentimiento boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.solicitudes_servicio; t text; d public.documentos_legales;
BEGIN
 s:=privado.contacto_autorizar(p_solicitud_id,'cliente');
 IF NOT privado.contacto_privado_permitido(s) THEN RAISE EXCEPTION 'contacto_privado_no_disponible' USING ERRCODE='22023'; END IF;
 IF p_consentimiento IS DISTINCT FROM true THEN RAISE EXCEPTION 'consentimiento_requerido' USING ERRCODE='22023'; END IF;
 t:=regexp_replace(p_telefono,'[[:space:]-]','','g');
 IF t IS NULL OR t !~ '^[0-9]{10}$' THEN RAISE EXCEPTION 'telefono_invalido' USING ERRCODE='22023'; END IF;
 SELECT * INTO d FROM public.documentos_legales WHERE clave='consentimiento_telefono_servicio' AND estado IN ('vigente','borrador') ORDER BY (estado='vigente') DESC,id DESC LIMIT 1;
 PERFORM public.aceptar_documento(d.clave,d.version,'auxilio',NULL,NULL);
 INSERT INTO public.contacto_servicio(solicitud_id,telefono,consentimiento_version,compartido_en)
 VALUES(s.id,t,d.version,clock_timestamp()) ON CONFLICT(solicitud_id) DO UPDATE SET
 telefono=EXCLUDED.telefono,consentimiento_version=EXCLUDED.consentimiento_version,compartido_en=EXCLUDED.compartido_en,retirado_en=NULL,motivo_retiro=NULL;
 RETURN public.cliente_contacto_servicio(s.id);
END;
$$;
INSERT INTO public.configuracion_publica(clave,valor) VALUES ('retencion_destino_pedidos_dias','null'::jsonb),('retencion_descripcion_servicio_dias','null'::jsonb);
CREATE FUNCTION privado.minimizar_destinos_pedidos() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE dias int; n int;
BEGIN
 SELECT (valor#>>'{}')::int INTO dias FROM public.configuracion_publica WHERE clave='retencion_destino_pedidos_dias';
 IF dias IS NULL THEN RETURN 0; END IF;
 IF dias<1 THEN RAISE EXCEPTION 'Plazo inválido' USING ERRCODE='22023'; END IF;
 UPDATE public.pedidos p SET items=privado.minimizar_snapshot_pedido(p.id,p.items,dias) WHERE EXISTS(SELECT 1 FROM public.sub_ordenes_envio s WHERE s.pedido_id=p.id AND s.estado IN ('Entregada','Cancelada','Rechazada','Expirada') AND s.updated_at<now()-make_interval(days=>dias));
 UPDATE public.sub_ordenes_envio SET destino_direccion_id=NULL,destino_texto=NULL,destino_gps_lat=round(destino_gps_lat::numeric,2),destino_gps_lng=round(destino_gps_lng::numeric,2) WHERE estado IN ('Entregada','Cancelada','Rechazada','Expirada') AND updated_at<now()-make_interval(days=>dias);
 GET DIAGNOSTICS n=ROW_COUNT;
 UPDATE public.pedidos p SET direccion=NULL,notas_cliente=NULL,items=privado.minimizar_snapshot_destinos(items) WHERE NOT EXISTS(SELECT 1 FROM public.sub_ordenes_envio s WHERE s.pedido_id=p.id AND (s.estado NOT IN ('Entregada','Cancelada','Rechazada','Expirada') OR s.updated_at>=now()-make_interval(days=>dias))) AND p.estado IN ('Completado','Cancelado') AND p.updated_at<now()-make_interval(days=>dias);
 RETURN n;
END $$;
CREATE FUNCTION privado.minimizar_descripciones_servicio() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE dias int; n int;
BEGIN
 SELECT (valor#>>'{}')::int INTO dias FROM public.configuracion_publica WHERE clave='retencion_descripcion_servicio_dias';
 IF dias IS NULL THEN RETURN 0; END IF;
 IF dias<1 THEN RAISE EXCEPTION 'Plazo inválido' USING ERRCODE='22023'; END IF;
 UPDATE public.solicitudes_servicio SET descripcion='[eliminada por minimizacion]' WHERE estado IN ('completada','cancelada_cliente','cancelada_proveedor','sin_cobertura','vencida') AND coalesce(completada_en,(SELECT max(h.ocurrido_en) FROM public.historial_solicitud_servicio h WHERE h.solicitud_id=solicitudes_servicio.id AND h.estado_nuevo IN ('completada','cancelada_cliente','cancelada_proveedor','sin_cobertura','vencida')),expira_en)<now()-make_interval(days=>dias);
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;
CREATE FUNCTION public.mantenimiento_privacidad() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('destinos',privado.minimizar_destinos_pedidos(),'descripciones',privado.minimizar_descripciones_servicio());
$$;

INSERT INTO public.documentos_legales(clave,version,tipo,estado,ruta) VALUES
('terminos','2026-11-borrador-1','aceptacion','borrador','docs/legal/05_TERMINOS_Y_CONDICIONES.md'),
('privacidad_integral','2026-11-borrador-1','reconocimiento','borrador','docs/legal/03_AVISO_PRIVACIDAD_INTEGRAL.md'),
('privacidad_simplificado','2026-11-borrador-1','reconocimiento','borrador','docs/legal/04_AVISO_PRIVACIDAD_SIMPLIFICADO.md'),
('acuerdo_refaccionaria','2026-11-borrador-1','aceptacion','borrador','docs/legal/06_ACUERDO_REFACCIONARIAS.md'),
('acuerdo_prestador','2026-11-borrador-1','aceptacion','borrador','docs/legal/07_ACUERDO_PRESTADORES_SERVICIO.md'),
('consentimiento_telefono_servicio','2026-11-borrador-1','consentimiento','borrador','docs/legal/03_AVISO_PRIVACIDAD_INTEGRAL.md'),
('consentimiento_promociones','2026-11-borrador-1','consentimiento','borrador','docs/legal/03_AVISO_PRIVACIDAD_INTEGRAL.md');
ALTER TABLE public.cuentas_estado ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cuentas_estado FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.solicitudes_arco ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.solicitudes_arco FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.historial_solicitud_arco ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.historial_solicitud_arco FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.dias_inhabiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dias_inhabiles FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.documentos_legales ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.documentos_legales FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.aceptaciones_documentos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aceptaciones_documentos FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.solicitudes_arco_id_seq FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.historial_solicitud_arco_id_seq FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.documentos_legales_id_seq FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.aceptaciones_documentos_id_seq FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.sumar_dias_habiles(timestamptz,int) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.autenticacion_reciente(int) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.privacidad_uid() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.privacidad_auditar(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.impedimentos_cancelacion(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.cuenta_impedimentos_cancelacion() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.cuenta_impedimentos_cancelacion() TO authenticated;
REVOKE ALL ON FUNCTION public.cuenta_estado() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.cuenta_estado() TO authenticated;
REVOKE ALL ON FUNCTION privado.bloquear_acceso(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.cuenta_desactivar(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.cuenta_desactivar(text) TO authenticated;
REVOKE ALL ON FUNCTION privado.exportar_datos(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.mis_datos_personales() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mis_datos_personales() TO authenticated;
REVOKE ALL ON FUNCTION privado.arco_historiar(bigint,text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.arco_bloquear(bigint,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.arco_crear_solicitud(text,text,text[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.arco_crear_solicitud(text,text,text[]) TO authenticated;
REVOKE ALL ON FUNCTION public.arco_mis_solicitudes() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.arco_mis_solicitudes() TO authenticated;
REVOKE ALL ON FUNCTION public.arco_aportar_informacion(bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.arco_aportar_informacion(bigint,text) TO authenticated;
REVOKE ALL ON FUNCTION public.arco_cancelar_mi_solicitud(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.arco_cancelar_mi_solicitud(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.arco_bandeja(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.arco_bandeja(text) TO authenticated;
REVOKE ALL ON FUNCTION public.arco_tomar(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.arco_tomar(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.arco_registrar_verificacion(bigint,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.arco_registrar_verificacion(bigint,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.arco_requerir_informacion(bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.arco_requerir_informacion(bigint,text) TO authenticated;
REVOKE ALL ON FUNCTION public.arco_ampliar_plazo(bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.arco_ampliar_plazo(bigint,text) TO authenticated;
REVOKE ALL ON FUNCTION public.arco_resolver(bigint,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.arco_resolver(bigint,text,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.arco_exportar_titular(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.arco_exportar_titular(bigint) TO authenticated;
REVOKE ALL ON FUNCTION privado.anonimizar_cuenta(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.arco_ejecutar_cancelacion(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.arco_ejecutar_cancelacion(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.arco_marcar_atendida(bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.arco_marcar_atendida(bigint,text) TO authenticated;
REVOKE ALL ON FUNCTION public.documentos_legales_vigentes() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.documentos_legales_vigentes() TO authenticated;
GRANT EXECUTE ON FUNCTION public.documentos_legales_vigentes() TO anon;
REVOKE ALL ON FUNCTION public.mis_aceptaciones() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mis_aceptaciones() TO authenticated;
REVOKE ALL ON FUNCTION public.documentos_pendientes() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.documentos_pendientes() TO authenticated;
REVOKE ALL ON FUNCTION public.aceptar_documento(text,text,text,text,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.aceptar_documento(text,text,text,text,bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.retirar_consentimiento(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.retirar_consentimiento(text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_publicar_documento_legal(text,text,text,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_publicar_documento_legal(text,text,text,text,boolean) TO authenticated;
REVOKE ALL ON FUNCTION privado.minimizar_destinos_pedidos() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.minimizar_descripciones_servicio() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.mantenimiento_privacidad() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mantenimiento_privacidad() TO service_role;
REVOKE ALL ON FUNCTION privado.minimizar_snapshot_pedido(bigint,jsonb,int) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.minimizar_snapshot_destinos(jsonb) FROM PUBLIC,anon,authenticated,service_role;
-- Los JWT emitidos antes de desactivar siguen siendo válidos hasta expirar: PostgREST consulta esta función antes
-- de cada petición y rechaza las cuentas desactivadas o anonimizadas aunque el token aún no venza.
CREATE FUNCTION public.verificar_cuenta_activa() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.cuentas_estado
   WHERE usuario_id=auth.uid() AND estado IN ('desactivada','anonimizada')) THEN
  RAISE EXCEPTION 'cuenta_desactivada' USING ERRCODE='42501', HINT='La cuenta está desactivada.';
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.verificar_cuenta_activa() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.verificar_cuenta_activa() TO anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticator') THEN
  ALTER ROLE authenticator SET pgrst.db_pre_request='public.verificar_cuenta_activa';
 END IF;
END $$;
COMMIT;
NOTIFY pgrst, 'reload schema';
NOTIFY pgrst, 'reload config';

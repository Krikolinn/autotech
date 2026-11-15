BEGIN;
SET LOCAL search_path='';
CREATE TEMP TABLE pg_temp._tablas_previas ON COMMIT DROP AS SELECT format('%I.%I',n.nspname,c.relname) t FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado') AND c.relkind='r';
CREATE TEMP TABLE _ensayo_antes ON COMMIT DROP AS SELECT (SELECT md5(string_agg(x,E'\n' ORDER BY x)) FROM (
 SELECT 'fn '||p.oid::regprocedure::text||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(array_to_string(p.proacl,','),'') x FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND p.prokind='f'
 UNION ALL SELECT 'con '||conrelid::regclass::text||'.'||conname||' '||pg_get_constraintdef(oid) FROM pg_constraint WHERE contype<>'n' AND connamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('public','privado'))
 UNION ALL SELECT 'rel '||c.oid::regclass::text||' '||c.relrowsecurity::text||' '||coalesce(array_to_string(c.relacl,','),'') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado') AND c.relkind IN ('r','v')
 UNION ALL SELECT 'trg '||tgrelid::regclass::text||'.'||tgname||' '||tgenabled::text||' '||md5(pg_get_triggerdef(oid)) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado','storage'))
 UNION ALL SELECT 'pol '||polrelid::regclass::text||'.'||polname||' '||polcmd::text||' '||polpermissive::text||' '||coalesce(pg_get_expr(polqual,polrelid),'')||' '||coalesce(pg_get_expr(polwithcheck,polrelid),'') FROM pg_policy
 UNION ALL SELECT 'bucket '||id||' '||public::text||' '||coalesce(file_size_limit::text,'') FROM storage.buckets
 UNION ALL SELECT 'esquema '||nspname||' '||coalesce(array_to_string(nspacl,','),'') FROM pg_namespace WHERE nspname IN ('public','privado','storage')) s) AS huella, (SELECT md5(string_agg(t||'='||(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text,',' ORDER BY t)) FROM _tablas_previas) AS datos, (SELECT jsonb_object_agg(t,(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text::bigint) FROM _tablas_previas) AS conteos;
CREATE TEMP TABLE _sim(j jsonb) ON COMMIT DROP;
-- ===== migración 20261205 (archivo versionado, sin BEGIN/COMMIT) =====
-- AT-SEC-7: control comercial del consumo de IA del asesor (Edge Function `asesor-ia`).
-- Presupuesto global (día y mes) y límites por usuario aplicados en PostgreSQL, sin depender de la memoria de una
-- instancia ni del navegador:
-- 1. ia_reservar_consumo: ANTES de llamar al proveedor bloquea los contadores en orden fijo (mes global → día global →
--    día del usuario: sin interbloqueos), comprueba los límites y reserva los tokens y el costo estimados.
-- 2. ia_finalizar_consumo: con el resultado de cada intento ajusta los contadores al consumo real. Un intento de
--    resultado desconocido (timeout, red, 5xx, respuesta ilegible) conserva lo reservado: el proveedor pudo facturarlo.
-- 3. Una reserva que nadie cierra pasa a «incierta» al vencer y también conserva lo reservado (política conservadora);
--    si su resultado real llega después, se corrige con él.
-- Solo service_role (la Edge Function, con el usuario ya autenticado) reserva y cierra; anon y authenticated no.
-- Los valores de privado.ia_config son una PROPUESTA para staging/piloto; los comerciales requieren aprobación.
DO $$ BEGIN
 IF to_regprocedure('privado.es_superadmin()') IS NULL THEN RAISE EXCEPTION 'Requiere 20261104_personal_por_refaccionaria'; END IF;
END $$;

-- ── Configuración por entorno (una sola fila; se ajusta con UPDATE en cada proyecto) ──
CREATE TABLE privado.ia_config (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 activo boolean NOT NULL,                                   -- false: el asesor queda en pausa para todos
 zona_horaria text NOT NULL,                                -- define el «día» y el «mes» de los presupuestos
 usuario_por_minuto int NOT NULL CHECK (usuario_por_minuto > 0),
 usuario_por_dia int NOT NULL CHECK (usuario_por_dia > 0),
 usuario_visuales_dia int NOT NULL CHECK (usuario_visuales_dia >= 0),
 usuario_tokens_dia bigint NOT NULL CHECK (usuario_tokens_dia > 0),
 usuario_simultaneas int NOT NULL CHECK (usuario_simultaneas > 0),
 global_por_dia int NOT NULL CHECK (global_por_dia > 0),
 global_tokens_dia bigint NOT NULL CHECK (global_tokens_dia > 0),
 global_usd_dia numeric(12,4) NOT NULL CHECK (global_usd_dia >= 0),
 global_usd_mes numeric(12,4) NOT NULL CHECK (global_usd_mes >= 0),
 global_simultaneas int NOT NULL CHECK (global_simultaneas > 0),
 tokens_por_imagen int NOT NULL CHECK (tokens_por_imagen > 0),        -- estimación por foto para reservar
 max_tokens_reserva int NOT NULL CHECK (max_tokens_reserva > 0),      -- una solicitud no puede reservar más
 vigencia_reserva_s int NOT NULL CHECK (vigencia_reserva_s BETWEEN 30 AND 3600),
 actualizado timestamptz NOT NULL DEFAULT now()
);
-- Propuesta razonada en docs/RUNBOOKS.md §6.2 (medido en staging: ~3.4–3.5 k tokens por llamada de texto, ~5.7 k con foto).
INSERT INTO privado.ia_config VALUES (true, true, 'America/Mexico_City',
 6, 40, 5, 250000, 2,
 300, 1000000, 1.0000, 15.0000, 10,
 2560, 40000, 120, now());

-- ── Tarifas por modelo (USD por millón de tokens), con fuente y fecha de consulta ──
CREATE TABLE privado.ia_tarifas (
 proveedor text NOT NULL, modelo text NOT NULL,
 usd_millon_entrada numeric(10,4) NOT NULL CHECK (usd_millon_entrada >= 0),
 usd_millon_salida numeric(10,4) NOT NULL CHECK (usd_millon_salida >= 0),
 fuente text NOT NULL CHECK (fuente ~ '^https://'), consultada date NOT NULL, nota text,
 PRIMARY KEY (proveedor, modelo)
);
INSERT INTO privado.ia_tarifas VALUES
 ('groq', 'openai/gpt-oss-120b', 0.15, 0.60, 'https://console.groq.com/docs/models', '2026-11-15', NULL),
 ('groq', 'openai/gpt-oss-20b', 0.075, 0.30, 'https://console.groq.com/docs/models', '2026-11-15', NULL),
 ('groq', 'qwen/qwen3.8-27b', 0.80, 4.00, 'https://console.groq.com/docs/models', '2026-11-15', 'Las imágenes cuentan como tokens de entrada'),
 ('gemini', 'gemini-2.5-flash', 0.30, 2.50, 'https://aistudio.google.com/docs/pricing', '2026-11-15',
  'Nivel de pago; obsoleto: desde 2026-12-01 se enruta a gemini-3.5-flash-lite con sus tarifas');

-- ── Reservas: una por solicitud al asesor ──
CREATE TABLE privado.ia_reservas (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 usuario uuid NOT NULL,
 idempotencia text NOT NULL CHECK (idempotencia ~ '^[A-Za-z0-9_-]{8,64}$'),
 proveedor text NOT NULL, modelo text NOT NULL,             -- primer candidato de la cadena (el real queda en intentos)
 es_visual boolean NOT NULL,
 tokens_entrada_est int NOT NULL CHECK (tokens_entrada_est >= 0),
 tokens_salida_max int NOT NULL CHECK (tokens_salida_max > 0),
 tokens_reservados int NOT NULL CHECK (tokens_reservados > 0),
 costo_reservado_usd numeric(14,6) NOT NULL CHECK (costo_reservado_usd >= 0),
 estado text NOT NULL DEFAULT 'reservada' CHECK (estado IN ('reservada', 'completada', 'sin_consumo', 'incierta')),
 tokens_consumidos bigint, costo_usd numeric(14,6), intentos jsonb,    -- intentos NULL = sin cierre de la función
 dia date NOT NULL, mes date NOT NULL,
 creada timestamptz NOT NULL DEFAULT clock_timestamp(), vence timestamptz NOT NULL, cerrada timestamptz,
 UNIQUE (usuario, idempotencia)
);
CREATE INDEX ia_reservas_usuario_creada ON privado.ia_reservas (usuario, creada DESC);
CREATE INDEX ia_reservas_abiertas ON privado.ia_reservas (vence) WHERE estado = 'reservada';
CREATE INDEX ia_reservas_dia ON privado.ia_reservas (dia);

-- ── Contadores por ámbito ('global' o id del usuario) y periodo; sus filas se bloquean con FOR UPDATE ──
CREATE TABLE privado.ia_contadores (
 ambito text NOT NULL, periodo text NOT NULL CHECK (periodo IN ('dia', 'mes')), inicio date NOT NULL,
 solicitudes int NOT NULL DEFAULT 0, visuales int NOT NULL DEFAULT 0,
 tokens bigint NOT NULL DEFAULT 0, costo_usd numeric(14,6) NOT NULL DEFAULT 0,
 PRIMARY KEY (ambito, periodo, inicio)
);

ALTER TABLE privado.ia_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE privado.ia_tarifas ENABLE ROW LEVEL SECURITY;
ALTER TABLE privado.ia_reservas ENABLE ROW LEVEL SECURITY;
ALTER TABLE privado.ia_contadores ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON privado.ia_config, privado.ia_tarifas, privado.ia_reservas, privado.ia_contadores FROM PUBLIC, anon, authenticated, service_role;

-- Tarifa del modelo; sin tarifa registrada se usa la más alta conocida (el costo nunca se subestima).
CREATE FUNCTION privado.ia_tarifa(p_proveedor text, p_modelo text, OUT entrada numeric, OUT salida numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(t.usd_millon_entrada, m.e, 0), coalesce(t.usd_millon_salida, m.s, 0)
 FROM (SELECT max(usd_millon_entrada) e, max(usd_millon_salida) s FROM privado.ia_tarifas) m
 LEFT JOIN privado.ia_tarifas t ON t.proveedor = p_proveedor AND t.modelo = p_modelo;
$$;

-- Fila del contador, creada si falta y bloqueada hasta el fin de la transacción.
CREATE FUNCTION privado.ia_contador(p_ambito text, p_periodo text, p_inicio date) RETURNS privado.ia_contadores
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c privado.ia_contadores;
BEGIN
 INSERT INTO privado.ia_contadores (ambito, periodo, inicio) VALUES (p_ambito, p_periodo, p_inicio) ON CONFLICT DO NOTHING;
 SELECT * INTO c FROM privado.ia_contadores WHERE ambito = p_ambito AND periodo = p_periodo AND inicio = p_inicio FOR UPDATE;
 RETURN c;
END $$;

-- Suma (o resta) a los tres contadores de una reserva, ya bloqueados por quien llama.
CREATE FUNCTION privado.ia_sumar(p_usuario uuid, p_dia date, p_mes date, p_solicitudes int, p_visuales int, p_tokens bigint, p_costo numeric)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
 UPDATE privado.ia_contadores SET solicitudes = solicitudes + p_solicitudes, visuales = visuales + p_visuales,
   tokens = greatest(tokens + p_tokens, 0), costo_usd = greatest(costo_usd + p_costo, 0)
 WHERE (ambito, periodo, inicio) IN (('global', 'mes', p_mes), ('global', 'dia', p_dia), (p_usuario::text, 'dia', p_dia));
$$;

CREATE FUNCTION public.ia_reservar_consumo(p_usuario uuid, p_idempotencia text, p_candidatos jsonb,
  p_tokens_texto int, p_imagenes int, p_max_salida int) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 cfg privado.ia_config; ahora timestamptz := clock_timestamp(); v_dia date; v_mes date;
 gm privado.ia_contadores; gd privado.ia_contadores; ud privado.ia_contadores; previa text;
 visual boolean := coalesce(p_imagenes, 0) > 0; entrada int; tokens int; costo numeric := 0; n int; espera int;
 cand jsonb; tar record; id_nueva uuid;
BEGIN
 IF p_usuario IS NULL OR p_idempotencia IS NULL OR p_idempotencia !~ '^[A-Za-z0-9_-]{8,64}$'
    OR jsonb_typeof(p_candidatos) IS DISTINCT FROM 'array' OR jsonb_array_length(p_candidatos) NOT BETWEEN 1 AND 5
    OR p_tokens_texto IS NULL OR p_tokens_texto < 0 OR coalesce(p_imagenes, 0) < 0 OR p_max_salida IS NULL OR p_max_salida <= 0 THEN
   RAISE EXCEPTION 'ia_parametros_invalidos' USING ERRCODE = '22023';
 END IF;
 SELECT * INTO cfg FROM privado.ia_config WHERE id;
 IF NOT FOUND OR NOT cfg.activo THEN RETURN jsonb_build_object('ok', false, 'codigo', 'ia_desactivada'); END IF;
 v_dia := (ahora AT TIME ZONE cfg.zona_horaria)::date;
 v_mes := date_trunc('month', v_dia)::date;
 entrada := p_tokens_texto + coalesce(p_imagenes, 0) * cfg.tokens_por_imagen;
 tokens := entrada + p_max_salida;
 IF tokens > cfg.max_tokens_reserva THEN RETURN jsonb_build_object('ok', false, 'codigo', 'solicitud_demasiado_grande'); END IF;
 -- Costo del candidato más caro: la cadena de respaldo puede terminar en él.
 FOR cand IN SELECT * FROM jsonb_array_elements(p_candidatos) LOOP
   SELECT * INTO tar FROM privado.ia_tarifa(cand->>'proveedor', cand->>'modelo');
   costo := greatest(costo, round((entrada * tar.entrada + p_max_salida * tar.salida) / 1000000, 6));
 END LOOP;

 -- Orden fijo de bloqueos: serializa las reservas concurrentes sin interbloqueos.
 gm := privado.ia_contador('global', 'mes', v_mes);
 gd := privado.ia_contador('global', 'dia', v_dia);
 ud := privado.ia_contador(p_usuario::text, 'dia', v_dia);

 -- La misma solicitud repetida (doble envío, reintento de red) nunca consume dos veces.
 SELECT estado INTO previa FROM privado.ia_reservas WHERE usuario = p_usuario AND idempotencia = p_idempotencia;
 IF FOUND THEN
   RETURN jsonb_build_object('ok', false, 'codigo', CASE WHEN previa = 'reservada' THEN 'solicitud_en_curso' ELSE 'solicitud_repetida' END);
 END IF;

 -- Reservas abandonadas: pasan a inciertas y conservan lo reservado. SKIP LOCKED: nunca espera a un cierre en curso.
 UPDATE privado.ia_reservas SET estado = 'incierta', cerrada = ahora
 WHERE id IN (SELECT id FROM privado.ia_reservas WHERE estado = 'reservada' AND vence < ahora
              ORDER BY vence LIMIT 50 FOR UPDATE SKIP LOCKED);

 -- Límites del usuario.
 SELECT count(*), ceil(60 - extract(epoch FROM ahora - min(creada)))::int INTO n, espera
 FROM privado.ia_reservas WHERE usuario = p_usuario AND creada > ahora - interval '60 seconds';
 IF n >= cfg.usuario_por_minuto THEN
   RETURN jsonb_build_object('ok', false, 'codigo', 'limite_usuario_minuto', 'reintentar_s', greatest(espera, 1));
 END IF;
 SELECT count(*) INTO n FROM privado.ia_reservas WHERE usuario = p_usuario AND estado = 'reservada';
 IF n >= cfg.usuario_simultaneas THEN RETURN jsonb_build_object('ok', false, 'codigo', 'limite_usuario_simultaneas'); END IF;
 IF ud.solicitudes >= cfg.usuario_por_dia THEN RETURN jsonb_build_object('ok', false, 'codigo', 'limite_usuario_dia'); END IF;
 IF visual AND ud.visuales >= cfg.usuario_visuales_dia THEN RETURN jsonb_build_object('ok', false, 'codigo', 'limite_usuario_visual'); END IF;
 IF ud.tokens + tokens > cfg.usuario_tokens_dia THEN RETURN jsonb_build_object('ok', false, 'codigo', 'limite_usuario_tokens'); END IF;

 -- Presupuesto global.
 SELECT count(*) INTO n FROM privado.ia_reservas WHERE estado = 'reservada';
 IF n >= cfg.global_simultaneas THEN RETURN jsonb_build_object('ok', false, 'codigo', 'capacidad_global', 'reintentar_s', 10); END IF;
 IF gd.solicitudes >= cfg.global_por_dia OR gd.tokens + tokens > cfg.global_tokens_dia
    OR gd.costo_usd + costo > cfg.global_usd_dia OR gm.costo_usd + costo > cfg.global_usd_mes THEN
   RETURN jsonb_build_object('ok', false, 'codigo', 'presupuesto_global');
 END IF;

 PERFORM privado.ia_sumar(p_usuario, v_dia, v_mes, 1, visual::int, tokens, costo);
 INSERT INTO privado.ia_reservas (usuario, idempotencia, proveedor, modelo, es_visual, tokens_entrada_est, tokens_salida_max,
   tokens_reservados, costo_reservado_usd, dia, mes, creada, vence)
 VALUES (p_usuario, p_idempotencia, left(p_candidatos->0->>'proveedor', 40), left(p_candidatos->0->>'modelo', 80), visual,
   entrada, p_max_salida, tokens, costo, v_dia, v_mes, ahora, ahora + make_interval(secs => cfg.vigencia_reserva_s))
 RETURNING id INTO id_nueva;
 RETURN jsonb_build_object('ok', true, 'reserva', id_nueva, 'tokens_reservados', tokens, 'costo_reservado_usd', costo);
END $$;

-- p_intentos: [{ proveedor, modelo, resultado: ok|sin_consumo|incierto, tokens_entrada?, tokens_salida? }] (máx. 10).
CREATE FUNCTION public.ia_finalizar_consumo(p_reserva uuid, p_intentos jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 r privado.ia_reservas; i jsonb; tar record; te bigint; ts bigint; tokens bigint := 0; costo numeric := 0;
 hubo_ok boolean := false; hubo_incierto boolean := false; v_estado text; limpios jsonb := '[]'::jsonb;
BEGIN
 IF p_reserva IS NULL OR jsonb_typeof(p_intentos) IS DISTINCT FROM 'array' OR jsonb_array_length(p_intentos) > 10 THEN
   RAISE EXCEPTION 'ia_parametros_invalidos' USING ERRCODE = '22023';
 END IF;
 -- Usuario, día y mes no cambian: se leen sin bloqueo para tomar los contadores en el mismo orden que la reserva.
 SELECT * INTO r FROM privado.ia_reservas WHERE id = p_reserva;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'codigo', 'reserva_inexistente'); END IF;
 PERFORM privado.ia_contador('global', 'mes', r.mes);
 PERFORM privado.ia_contador('global', 'dia', r.dia);
 PERFORM privado.ia_contador(r.usuario::text, 'dia', r.dia);
 SELECT * INTO r FROM privado.ia_reservas WHERE id = p_reserva FOR UPDATE;
 -- Ya cerrada por la función: un segundo cierre no vuelve a contar ni a liberar nada.
 IF r.intentos IS NOT NULL THEN
   RETURN jsonb_build_object('ok', true, 'estado', r.estado, 'repetido', true);
 END IF;

 FOR i IN SELECT * FROM jsonb_array_elements(p_intentos) LOOP
   SELECT * INTO tar FROM privado.ia_tarifa(i->>'proveedor', i->>'modelo');
   CASE i->>'resultado'
     WHEN 'ok' THEN
       te := CASE WHEN jsonb_typeof(i->'tokens_entrada') = 'number' THEN (i->>'tokens_entrada')::numeric::bigint END;
       ts := CASE WHEN jsonb_typeof(i->'tokens_salida') = 'number' THEN (i->>'tokens_salida')::numeric::bigint END;
       -- Sin conteo del proveedor se toma lo reservado: nunca se registra menos de lo posible.
       IF te IS NULL OR te < 0 OR te > 2000000 THEN te := r.tokens_entrada_est; END IF;
       IF ts IS NULL OR ts < 0 OR ts > 2000000 THEN ts := r.tokens_salida_max; END IF;
       hubo_ok := true;
     WHEN 'incierto' THEN
       te := r.tokens_entrada_est; ts := r.tokens_salida_max; hubo_incierto := true;
     WHEN 'sin_consumo' THEN
       te := 0; ts := 0;
     ELSE RAISE EXCEPTION 'ia_parametros_invalidos' USING ERRCODE = '22023';
   END CASE;
   tokens := tokens + te + ts;
   costo := costo + round((te * tar.entrada + ts * tar.salida) / 1000000, 6);
   limpios := limpios || jsonb_build_object('proveedor', left(i->>'proveedor', 40), 'modelo', left(i->>'modelo', 80),
     'resultado', i->>'resultado', 'tokens_entrada', te, 'tokens_salida', ts);
 END LOOP;
 v_estado := CASE WHEN hubo_ok THEN 'completada' WHEN hubo_incierto THEN 'incierta' ELSE 'sin_consumo' END;

 -- Los contadores ya incluyen lo reservado: se suma solo la diferencia con el consumo real (o conservador).
 PERFORM privado.ia_sumar(r.usuario, r.dia, r.mes, 0, 0, tokens - r.tokens_reservados, costo - r.costo_reservado_usd);
 UPDATE privado.ia_reservas SET estado = v_estado, tokens_consumidos = tokens, costo_usd = costo, intentos = limpios,
   cerrada = clock_timestamp() WHERE id = p_reserva;
 RETURN jsonb_build_object('ok', true, 'estado', v_estado, 'tokens', tokens, 'costo_usd', costo);
END $$;

-- Resumen para superadmin: presupuesto, contadores globales y consumo por modelo, sin identificar usuarios.
CREATE FUNCTION public.admin_consumo_ia(p_dias int DEFAULT 7) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE desde date := current_date - least(greatest(coalesce(p_dias, 7), 1), 90);
BEGIN
 IF NOT (SELECT privado.es_superadmin()) THEN RAISE EXCEPTION 'no_autorizado' USING ERRCODE = '42501'; END IF;
 RETURN jsonb_build_object(
  'config', (SELECT to_jsonb(c) - 'id' FROM privado.ia_config c),
  'tarifas', (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY proveedor, modelo), '[]') FROM privado.ia_tarifas t),
  'global', (SELECT coalesce(jsonb_agg(to_jsonb(g) - 'ambito' ORDER BY periodo, inicio DESC), '[]')
             FROM privado.ia_contadores g WHERE ambito = 'global' AND inicio >= date_trunc('month', desde)::date),
  'por_modelo', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.dia DESC, x.modelo), '[]') FROM (
     SELECT dia, proveedor, modelo, count(*) AS solicitudes, count(*) FILTER (WHERE es_visual) AS visuales,
       count(DISTINCT usuario) AS usuarios, count(*) FILTER (WHERE estado = 'incierta') AS inciertas,
       count(*) FILTER (WHERE estado = 'reservada') AS abiertas, count(*) FILTER (WHERE estado = 'sin_consumo') AS sin_consumo,
       sum(coalesce(tokens_consumidos, tokens_reservados)) AS tokens, sum(coalesce(costo_usd, costo_reservado_usd)) AS costo_usd
     FROM privado.ia_reservas WHERE dia >= desde GROUP BY dia, proveedor, modelo) x));
END $$;

REVOKE ALL ON FUNCTION privado.ia_tarifa(text, text), privado.ia_contador(text, text, date),
  privado.ia_sumar(uuid, date, date, int, int, bigint, numeric) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ia_reservar_consumo(uuid, text, jsonb, int, int, int), public.ia_finalizar_consumo(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ia_reservar_consumo(uuid, text, jsonb, int, int, int), public.ia_finalizar_consumo(uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.admin_consumo_ia(int) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_consumo_ia(int) TO authenticated;


-- ===== aserciones =====
CREATE TEMP TABLE _ensayo_chk ON COMMIT DROP AS SELECT jsonb_build_object('datos_previos_intactos',(SELECT md5(string_agg(t||'='||(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text,',' ORDER BY t)) FROM _tablas_previas)=(SELECT datos FROM _ensayo_antes),
 'tablas_privadas_con_rls',(SELECT count(*)=4 FROM pg_class WHERE oid IN ('privado.ia_config'::regclass,'privado.ia_tarifas'::regclass,'privado.ia_reservas'::regclass,'privado.ia_contadores'::regclass) AND relrowsecurity),
 'sin_privilegios_de_tabla',(SELECT NOT EXISTS(SELECT 1 FROM information_schema.role_table_grants WHERE table_schema='privado' AND table_name LIKE 'ia\_%' AND grantee IN ('anon','authenticated','service_role','PUBLIC'))),
 'definer_search_path',(SELECT count(*)=6 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.proname IN ('ia_tarifa','ia_contador','ia_sumar','ia_reservar_consumo','ia_finalizar_consumo','admin_consumo_ia') AND p.prosecdef AND p.proconfig @> ARRAY['search_path=""']),
 'rpc_solo_service_role',(SELECT has_function_privilege('service_role','public.ia_reservar_consumo(uuid,text,jsonb,integer,integer,integer)','EXECUTE')
   AND has_function_privilege('service_role','public.ia_finalizar_consumo(uuid,jsonb)','EXECUTE')
   AND NOT has_function_privilege('anon','public.ia_reservar_consumo(uuid,text,jsonb,integer,integer,integer)','EXECUTE')
   AND NOT has_function_privilege('authenticated','public.ia_reservar_consumo(uuid,text,jsonb,integer,integer,integer)','EXECUTE')
   AND NOT has_function_privilege('authenticated','public.ia_finalizar_consumo(uuid,jsonb)','EXECUTE')
   AND NOT has_function_privilege('anon','public.ia_finalizar_consumo(uuid,jsonb)','EXECUTE')),
 'auxiliares_cerrados',(SELECT NOT has_function_privilege('authenticated','privado.ia_sumar(uuid,date,date,integer,integer,bigint,numeric)','EXECUTE')
   AND NOT has_function_privilege('service_role','privado.ia_contador(text,text,date)','EXECUTE')),
 'resumen_solo_autenticados',(SELECT has_function_privilege('authenticated','public.admin_consumo_ia(integer)','EXECUTE') AND NOT has_function_privilege('anon','public.admin_consumo_ia(integer)','EXECUTE')),
 'indices',(SELECT count(*)=3 FROM pg_indexes WHERE schemaname='privado' AND indexname IN ('ia_reservas_usuario_creada','ia_reservas_abiertas','ia_reservas_dia')),
 'config_una_fila',(SELECT count(*)=1 FROM privado.ia_config),
 'tarifas_con_fuente',(SELECT count(*)=4 AND bool_and(fuente ~ '^https://' AND consultada IS NOT NULL) FROM privado.ia_tarifas)) AS j;

-- ===== simulación dentro de la transacción (sin proveedor: solo las RPC) =====
CREATE TEMP TABLE _r ON COMMIT DROP AS SELECT public.ia_reservar_consumo('00000000-0000-4000-8000-0000000e2e05','ensayo000001','[{"proveedor":"groq","modelo":"openai/gpt-oss-120b"},{"proveedor":"groq","modelo":"qwen/qwen3.8-27b"}]'::jsonb,3000,0,1024) AS r;
CREATE TEMP TABLE _r2 ON COMMIT DROP AS SELECT public.ia_reservar_consumo('00000000-0000-4000-8000-0000000e2e05','ensayo000002','[{"proveedor":"otro","modelo":"sin-tarifa"}]'::jsonb,1000,0,1000) AS r;
CREATE TEMP TABLE _f ON COMMIT DROP AS SELECT public.ia_finalizar_consumo((SELECT (r->>'reserva')::uuid FROM _r),
  '[{"proveedor":"groq","modelo":"openai/gpt-oss-120b","resultado":"sin_consumo"}]'::jsonb) AS f;
CREATE TEMP TABLE _f2 ON COMMIT DROP AS SELECT public.ia_finalizar_consumo((SELECT (r->>'reserva')::uuid FROM _r2),
  '[{"proveedor":"otro","modelo":"sin-tarifa","resultado":"incierto"}]'::jsonb) AS f;
INSERT INTO _sim SELECT jsonb_build_object(
 'reserva_ok',(SELECT (r->>'ok')::boolean FROM _r),
 'costo_reserva_es_el_del_modelo_mas_caro',(SELECT (r->>'costo_reservado_usd')::numeric=round((3000*0.80+1024*4.00)/1000000,6) FROM _r),
 'sin_tarifa_no_cuesta_cero',(SELECT (r->>'costo_reservado_usd')::numeric>0 FROM _r2),
 'idempotencia',(SELECT public.ia_reservar_consumo('00000000-0000-4000-8000-0000000e2e05','ensayo000001','[{"proveedor":"groq","modelo":"openai/gpt-oss-120b"},{"proveedor":"groq","modelo":"qwen/qwen3.8-27b"}]'::jsonb,3000,0,1024)->>'codigo'),
 'cierre_sin_consumo',(SELECT f->>'estado' FROM _f),
 'cierre_incierto',(SELECT f->>'estado' FROM _f2),
 'segundo_cierre',(SELECT (public.ia_finalizar_consumo((SELECT (r->>'reserva')::uuid FROM _r),'[]'::jsonb)->>'repetido')::boolean),
 'contador_usuario',(SELECT jsonb_build_object('solicitudes',solicitudes,'tokens',tokens) FROM privado.ia_contadores WHERE ambito='00000000-0000-4000-8000-0000000e2e05'::text AND periodo='dia'));

-- ===== reversión versionada (sin BEGIN/COMMIT) =====
-- Reversión de 20261205 (AT-SEC-7). Se niega si hay reservas abiertas: su consumo aún no se conoce.
-- Antes de revertir, desplegar la versión de asesor-ia sin control de consumo (o pausarla): la actual falla cerrada sin estas RPC.
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM privado.ia_reservas WHERE estado = 'reservada') THEN
   RAISE EXCEPTION 'Hay reservas de IA abiertas; espera a que venzan o se cierren';
 END IF;
END $$;
DROP FUNCTION public.admin_consumo_ia(int);
DROP FUNCTION public.ia_finalizar_consumo(uuid, jsonb);
DROP FUNCTION public.ia_reservar_consumo(uuid, text, jsonb, int, int, int);
DROP FUNCTION privado.ia_sumar(uuid, date, date, int, int, bigint, numeric);
DROP FUNCTION privado.ia_contador(text, text, date);
DROP FUNCTION privado.ia_tarifa(text, text);
DROP TABLE privado.ia_contadores;
DROP TABLE privado.ia_reservas;
DROP TABLE privado.ia_tarifas;
DROP TABLE privado.ia_config;


DO $$ BEGIN RAISE EXCEPTION 'ENSAYO_OK %', (SELECT j FROM _ensayo_chk)||jsonb_build_object('simulacion',(SELECT j FROM _sim),'datos_tras_reversion',(SELECT md5(string_agg(t||'='||(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text,',' ORDER BY t)) FROM _tablas_previas)=(SELECT datos FROM _ensayo_antes),'reversion_exacta',(SELECT md5(string_agg(x,E'\n' ORDER BY x)) FROM (
 SELECT 'fn '||p.oid::regprocedure::text||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(array_to_string(p.proacl,','),'') x FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND p.prokind='f'
 UNION ALL SELECT 'con '||conrelid::regclass::text||'.'||conname||' '||pg_get_constraintdef(oid) FROM pg_constraint WHERE contype<>'n' AND connamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('public','privado'))
 UNION ALL SELECT 'rel '||c.oid::regclass::text||' '||c.relrowsecurity::text||' '||coalesce(array_to_string(c.relacl,','),'') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado') AND c.relkind IN ('r','v')
 UNION ALL SELECT 'trg '||tgrelid::regclass::text||'.'||tgname||' '||tgenabled::text||' '||md5(pg_get_triggerdef(oid)) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado','storage'))
 UNION ALL SELECT 'pol '||polrelid::regclass::text||'.'||polname||' '||polcmd::text||' '||polpermissive::text||' '||coalesce(pg_get_expr(polqual,polrelid),'')||' '||coalesce(pg_get_expr(polwithcheck,polrelid),'') FROM pg_policy
 UNION ALL SELECT 'bucket '||id||' '||public::text||' '||coalesce(file_size_limit::text,'') FROM storage.buckets
 UNION ALL SELECT 'esquema '||nspname||' '||coalesce(array_to_string(nspacl,','),'') FROM pg_namespace WHERE nspname IN ('public','privado','storage')) s)=(SELECT huella FROM _ensayo_antes)); END $$;

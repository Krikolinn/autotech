-- ============================================================================
-- AUTOTECH PRO - MIGRACIÓN FASE 4: LOGÍSTICA, ECOSISTEMA Y PEDIDOS MULTI-DESTINO
-- Archivo: supabase_fase4_migration.sql
-- Spec: .kiro/specs/fase4-logistica-ecosistema-ui-v2 (tarea 3.2, design.md §11)
-- ============================================================================
--
-- QUÉ HACE
--   Cambios incrementales sobre la base en vivo, sin borrar datos:
--   - productos: sync_productos_columns() copia en UPDATE la columna modificada
--     a su pareja (stock/stock_actual, precio/precio_venta_publico y
--     modelo_ano/anos_compatible) y alinea una vez los valores existentes.
--   - resenas_ecosistema: base histórica de calificaciones, recálculo por
--     trigger, CHECKs de estrellas y de destino único, índices y RLS.
--   - establecimientos_servicio: columna verificado y RLS de lectura y registro.
--   - pedidos, sub_ordenes_envio y pedido_items: columnas y CHECKs de servicios
--     y sub-órdenes multi-destino.
--
-- CÓMO APLICARLA (A MANO, EN EL SQL EDITOR DE SUPABASE)
--   1. Respaldo previo: Database > Backups en el panel de Supabase, o un
--      pg_dump del esquema public con la cadena de conexión de tu proyecto.
--      Como mínimo, exporta a CSV productos, refaccionarias,
--      establecimientos_servicio, resenas_ecosistema y pedidos.
--   2. Corre las consultas de diagnóstico de la sección 1 (parte A) y lee sus
--      notas. A7 debe devolver 0 filas o la validación de los CHECKs fallará.
--   3. Pega este archivo completo en el SQL Editor y ejecútalo de una sola vez.
--      Solo se ejecuta lo que está entre BEGIN y COMMIT (secciones 3 a 8); el
--      diagnóstico, el DDL descubierto y las propuestas van dentro de bloques
--      de comentario. El editor puede pedir confirmación por las sentencias
--      DROP de políticas y triggers: son parte de la idempotencia.
--   4. Corre las comprobaciones de la sección 1 (parte B).
--
-- SI FALLA A MITAD
--   La migración es una sola transacción: ante cualquier error, PostgreSQL la
--   revierte completa y no queda ningún cambio parcial. Lee el mensaje, corrige
--   la causa (las consultas de diagnóstico ayudan) y vuelve a ejecutar el
--   archivo completo. Si el editor responde "current transaction is aborted",
--   ejecuta ROLLBACK; y reintenta. Si falla por lock_timeout, otra sesión tenía
--   ocupada una tabla: espera unos segundos y reintenta.
--
-- IDEMPOTENCIA
--   Se puede ejecutar varias veces con el mismo resultado: columnas con
--   IF NOT EXISTS, funciones con CREATE OR REPLACE, políticas y triggers que se
--   eliminan (si existen) antes de crearse, CHECKs que solo se crean si faltan
--   (NOT VALID y después VALIDATE) y UPDATE filtrados que no cambian nada en
--   una segunda pasada.
--
-- ADVERTENCIAS
--   - No ejecutes supabase_schema.sql sobre la base en vivo: empieza con
--     DROP TABLE ... CASCADE y borra los datos.
--   - Este archivo no contiene claves ni secretos; no agregues ninguno.
--   - Requiere Supabase (rol authenticated y función auth.uid()).
-- ============================================================================


-- ── 1. DIAGNÓSTICO (COMENTADO: COPIA Y EJECUTA CADA CONSULTA POR SEPARADO) ──
/*
-- A. ANTES DE APLICAR ---------------------------------------------------------

-- A1. Versión del servidor (la propuesta (i) requiere PostgreSQL 15 o superior).
SHOW server_version;

-- A2. Columnas actuales de las tablas que toca la migración.
SELECT table_name, column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
 WHERE table_schema = 'public'
   AND table_name IN ('productos', 'refaccionarias', 'establecimientos_servicio', 'resenas_ecosistema',
                      'pedidos', 'sub_ordenes_envio', 'pedido_items')
 ORDER BY table_name, ordinal_position;

-- A3. Políticas RLS vigentes. Se combinan con OR: una política previa con
--     USING (true) sigue abriendo acceso aunque existan las de la Fase 4
--     (ver propuesta (g)).
SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
  FROM pg_policies
 WHERE schemaname = 'public'
   AND tablename IN ('productos', 'productos_costos', 'lotes_importacion_excel', 'movimientos_inventario',
                     'refaccionarias', 'profiles', 'mensajes_chat', 'carrito_items',
                     'establecimientos_servicio', 'resenas_ecosistema',
                     'pedidos', 'sub_ordenes_envio', 'pedido_items')
 ORDER BY tablename, policyname;

-- A4. RLS activo y dueño de cada tabla. Las funciones SECURITY DEFINER de la
--     sección 5 escriben con el rol que ejecuta esta migración (normalmente
--     postgres): ese rol debe ser dueño de refaccionarias y de
--     establecimientos_servicio (o tener BYPASSRLS) y esas tablas no deben
--     tener RLS forzado; si no, el recálculo no actualizará calificaciones.
SELECT c.relname AS tabla, pg_get_userbyid(c.relowner) AS dueno,
       c.relrowsecurity AS rls_activo, c.relforcerowsecurity AS rls_forzado
  FROM pg_class c
 WHERE c.relnamespace = 'public'::regnamespace
   AND c.relkind = 'r'
 ORDER BY 1;

SELECT rolname, rolbypassrls FROM pg_roles WHERE rolname = current_user;

-- A5. PK, FK y CHECK de las tablas tocadas. establecimientos_servicio debe
--     tener PK (o UNIQUE) en id: las FK nuevas de la sección 7 apuntan ahí.
SELECT c.relname AS tabla, con.conname, con.contype, con.convalidated,
       pg_get_constraintdef(con.oid) AS definicion
  FROM pg_constraint con
  JOIN pg_class c ON c.oid = con.conrelid
 WHERE c.relnamespace = 'public'::regnamespace
   AND c.relname IN ('productos', 'refaccionarias', 'establecimientos_servicio', 'resenas_ecosistema',
                     'pedidos', 'sub_ordenes_envio', 'pedido_items', 'profiles', 'carrito_items')
 ORDER BY 1, 2;

-- A6. Triggers y funciones del esquema public.
SELECT event_object_table AS tabla, trigger_name, action_timing, event_manipulation, action_statement
  FROM information_schema.triggers
 WHERE trigger_schema = 'public'
 ORDER BY 1, 2, 4;

SELECT p.proname AS funcion, pg_get_function_identity_arguments(p.oid) AS argumentos,
       pg_get_userbyid(p.proowner) AS dueno, p.prosecdef AS security_definer
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
 ORDER BY 1;

-- A7. Reseñas que harían fallar VALIDATE de los CHECKs nuevos (debe devolver 0 filas).
SELECT id, estrellas, refaccionaria_id, establecimiento_id
  FROM public.resenas_ecosistema
 WHERE estrellas NOT BETWEEN 1 AND 5
    OR num_nonnulls(refaccionaria_id, establecimiento_id) <> 1;

-- A8. Productos con pares desalineados (la alineación única de la sección 4 los corrige).
SELECT id, sku, numero_parte, stock, stock_actual, precio, precio_venta_publico, modelo_ano, anos_compatible
  FROM public.productos
 WHERE stock IS DISTINCT FROM stock_actual
    OR precio IS DISTINCT FROM precio_venta_publico
    OR modelo_ano IS DISTINCT FROM anos_compatible
 ORDER BY id;

-- A9. Vista previa de la base histórica (total sembrado menos reseñas reales).
SELECT e.id, e.nombre, e.calificacion_promedio, e.total_resenas,
       COUNT(r.id) AS resenas_reales, COALESCE(SUM(r.estrellas), 0) AS suma_real
  FROM public.establecimientos_servicio e
  LEFT JOIN public.resenas_ecosistema r ON r.establecimiento_id = e.id
 GROUP BY e.id, e.nombre, e.calificacion_promedio, e.total_resenas
 ORDER BY e.id;

SELECT f.id, f.nombre_comercial, f.calificacion_promedio, f.total_resenas,
       COUNT(r.id) AS resenas_reales, COALESCE(SUM(r.estrellas), 0) AS suma_real
  FROM public.refaccionarias f
  LEFT JOIN public.resenas_ecosistema r ON r.refaccionaria_id = f.id
 GROUP BY f.id, f.nombre_comercial, f.calificacion_promedio, f.total_resenas
 ORDER BY f.id;

-- A10. Opciones y privilegios de las vistas (propuesta (i)).
SELECT c.relname AS vista, c.reloptions
  FROM pg_class c
 WHERE c.relnamespace = 'public'::regnamespace
   AND c.relkind = 'v'
 ORDER BY 1;

SELECT table_name AS vista, grantee, privilege_type
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public'
   AND table_name IN ('vista_productos_marketplace', 'vista_dashboard_refaccionaria')
 ORDER BY 1, 2, 3;

-- A11. Perfiles con rol distinto de cliente (revisar antes de la propuesta (h)).
SELECT id, email, rol, updated_at
  FROM public.profiles
 WHERE rol <> 'cliente'
 ORDER BY rol, email;

-- A12. Reseñas repetidas por usuario y destino (debe devolver 0 filas antes de la propuesta (f)).
SELECT user_id, refaccionaria_id, establecimiento_id, COUNT(*) AS n
  FROM public.resenas_ecosistema
 WHERE user_id IS NOT NULL
 GROUP BY user_id, refaccionaria_id, establecimiento_id
HAVING COUNT(*) > 1;

-- B. DESPUÉS DE APLICAR -------------------------------------------------------

-- B1. Políticas de la Fase 4 (4 filas).
SELECT tablename, policyname, roles, cmd
  FROM pg_policies
 WHERE schemaname = 'public'
   AND policyname LIKE 'fase4\_%'
 ORDER BY tablename, policyname;

-- B2. La función de recálculo no es ejecutable desde la API (ambas columnas en false).
SELECT has_function_privilege('anon', 'public.actualizar_calificacion_destino(bigint, bigint)', 'EXECUTE') AS sin_sesion,
       has_function_privilege('authenticated', 'public.actualizar_calificacion_destino(bigint, bigint)', 'EXECUTE') AS con_sesion;

-- B3. Calificaciones y bases históricas (promedio y total deben seguir iguales a los de A9).
SELECT id, nombre, verificado, calificacion_promedio, total_resenas, resenas_base_total, resenas_base_suma
  FROM public.establecimientos_servicio
 ORDER BY id;

SELECT id, nombre_comercial, calificacion_promedio, total_resenas, resenas_base_total, resenas_base_suma
  FROM public.refaccionarias
 ORDER BY id;

-- B4. CHECKs nuevos validados (convalidated = true en las 4 filas).
SELECT conrelid::regclass AS tabla, conname, convalidated
  FROM pg_constraint
 WHERE conname IN ('resenas_estrellas_rango_chk', 'resenas_destino_unico_chk',
                   'sub_ordenes_tipo_chk', 'pedido_items_tipo_chk')
 ORDER BY 1, 2;

-- B5. Triggers de la Fase 4.
SELECT event_object_table AS tabla, trigger_name, action_timing, event_manipulation
  FROM information_schema.triggers
 WHERE trigger_schema = 'public'
   AND trigger_name IN ('trg_sync_productos', 'trg_resenas_recalcular')
 ORDER BY 1, 2, 4;
*/


-- ── 2. DDL DESCUBIERTO EN VIVO (COMENTADO) ──────────────────────────────────
-- Documenta las 2 tablas que existen en vivo pero no en supabase_schema.sql y
-- las 4 columnas en vivo de refaccionarias, para que el repositorio refleje
-- las 20 tablas. Datos leídos con GET de solo lectura al REST de Supabase:
-- 7 establecimientos (2 taller_mecanico, 1 electrico_automotriz,
-- 2 vulcanizadora, 2 grua), 3 reseñas de 5 estrellas (establecimientos 1, 4
-- y 6) y 3 sucursales. Los tipos se infieren de los valores JSON; NOT NULL,
-- DEFAULT y ON DELETE son supuestos.
-- Descomentar solo si se reconstruye la BD desde cero (después de
-- supabase_schema.sql y antes de la sección 3).
/*
CREATE TABLE IF NOT EXISTS public.establecimientos_servicio (
  id                           BIGSERIAL PRIMARY KEY,
  propietario_id               UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  tipo                         TEXT NOT NULL,             -- taller_mecanico | electrico_automotriz | vulcanizadora | grua
  nombre                       TEXT NOT NULL,
  especialidades               TEXT,
  direccion                    TEXT,
  latitud                      DOUBLE PRECISION,
  longitud                     DOUBLE PRECISION,
  telefono                     TEXT,
  horario_atencion             TEXT,
  abierto_24h                  BOOLEAN DEFAULT FALSE,
  servicio_a_domicilio_auxilio BOOLEAN DEFAULT FALSE,     -- servicio móvil (va hasta el vehículo)
  recibe_piezas_autotech       BOOLEAN DEFAULT FALSE,
  tarifa_base_servicio         NUMERIC(10,2) DEFAULT 0,   -- banderazo o diagnóstico
  costo_por_km                 NUMERIC(10,2) DEFAULT 0,
  calificacion_promedio        NUMERIC(3,2) DEFAULT 0,
  total_resenas                INTEGER DEFAULT 0,
  activo                       BOOLEAN DEFAULT TRUE,
  created_at                   TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.resenas_ecosistema (
  id                 BIGSERIAL PRIMARY KEY,
  user_id            UUID REFERENCES auth.users(id) ON DELETE SET NULL,          -- nulo en las reseñas sembradas
  autor_nombre       TEXT,
  destino_tipo       TEXT,                                                       -- refaccionaria | taller_mecanico | electrico_automotriz | vulcanizadora | grua
  refaccionaria_id   BIGINT REFERENCES public.refaccionarias(id) ON DELETE CASCADE,
  establecimiento_id BIGINT REFERENCES public.establecimientos_servicio(id) ON DELETE CASCADE,
  estrellas          INTEGER NOT NULL,
  comentario         TEXT,
  servicio_utilizado TEXT,
  created_at         TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.refaccionarias ADD COLUMN IF NOT EXISTS horario_atencion      TEXT;
ALTER TABLE public.refaccionarias ADD COLUMN IF NOT EXISTS abierto_24h           BOOLEAN DEFAULT FALSE;
ALTER TABLE public.refaccionarias ADD COLUMN IF NOT EXISTS calificacion_promedio NUMERIC(3,2) DEFAULT 0;
ALTER TABLE public.refaccionarias ADD COLUMN IF NOT EXISTS total_resenas         INTEGER DEFAULT 0;
*/


-- ── 3. INICIO DE LA TRANSACCIÓN ─────────────────────────────────────────────
BEGIN;

-- Si otra sesión tiene ocupada una tabla más de 15 s, la migración falla y se
-- revierte en lugar de dejar en espera a la app en vivo.
SET LOCAL lock_timeout = '15s';


-- ── 4. PRODUCTOS: SINCRONIZACIÓN DE PARES EN INSERT Y UPDATE ────────────────
-- INSERT conserva la lógica de supabase_schema.sql (rellena la columna nula o
-- en 0 con su pareja). UPDATE copia la columna modificada a su pareja; así,
-- poner stock = 0 ya no se revierte al valor de stock_actual. Si un UPDATE
-- cambia las dos columnas de un par, se respetan ambos valores.
-- sku y numero_parte solo se rellenan si faltan: no se igualan, porque en vivo
-- el sku lleva sufijo por sucursal (BAL-001-CER-N) y numero_parte se comparte.
CREATE OR REPLACE FUNCTION public.sync_productos_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- Sincronizar sku y numero_parte (INSERT y UPDATE, igual que antes)
  IF NEW.sku IS NULL AND NEW.numero_parte IS NOT NULL THEN
    NEW.sku := NEW.numero_parte;
  ELSIF NEW.numero_parte IS NULL AND NEW.sku IS NOT NULL THEN
    NEW.numero_parte := NEW.sku;
  ELSIF NEW.sku IS NULL AND NEW.numero_parte IS NULL THEN
    NEW.sku := 'SKU-' || floor(random() * 1000000)::text;
    NEW.numero_parte := NEW.sku;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Sincronizar precio y precio_venta_publico
    IF (NEW.precio IS NULL OR NEW.precio = 0) AND NEW.precio_venta_publico > 0 THEN
      NEW.precio := NEW.precio_venta_publico;
    ELSIF (NEW.precio_venta_publico IS NULL OR NEW.precio_venta_publico = 0) AND NEW.precio > 0 THEN
      NEW.precio_venta_publico := NEW.precio;
    END IF;

    -- Sincronizar stock y stock_actual
    IF (NEW.stock IS NULL OR NEW.stock = 0) AND NEW.stock_actual > 0 THEN
      NEW.stock := NEW.stock_actual;
    ELSIF (NEW.stock_actual IS NULL OR NEW.stock_actual = 0) AND NEW.stock > 0 THEN
      NEW.stock_actual := NEW.stock;
    END IF;

    -- Sincronizar modelo_ano y anos_compatible
    IF NEW.modelo_ano IS NULL AND NEW.anos_compatible IS NOT NULL THEN
      NEW.modelo_ano := NEW.anos_compatible;
    ELSIF NEW.anos_compatible IS NULL AND NEW.modelo_ano IS NOT NULL THEN
      NEW.anos_compatible := NEW.modelo_ano;
    END IF;

  ELSIF TG_OP = 'UPDATE' THEN
    -- stock / stock_actual: la columna modificada se copia a su pareja
    IF NEW.stock IS DISTINCT FROM OLD.stock AND NEW.stock_actual IS NOT DISTINCT FROM OLD.stock_actual THEN
      NEW.stock_actual := NEW.stock;
    ELSIF NEW.stock_actual IS DISTINCT FROM OLD.stock_actual AND NEW.stock IS NOT DISTINCT FROM OLD.stock THEN
      NEW.stock := NEW.stock_actual;
    END IF;

    -- precio / precio_venta_publico
    IF NEW.precio IS DISTINCT FROM OLD.precio AND NEW.precio_venta_publico IS NOT DISTINCT FROM OLD.precio_venta_publico THEN
      NEW.precio_venta_publico := NEW.precio;
    ELSIF NEW.precio_venta_publico IS DISTINCT FROM OLD.precio_venta_publico AND NEW.precio IS NOT DISTINCT FROM OLD.precio THEN
      NEW.precio := NEW.precio_venta_publico;
    END IF;

    -- modelo_ano / anos_compatible
    IF NEW.modelo_ano IS DISTINCT FROM OLD.modelo_ano AND NEW.anos_compatible IS NOT DISTINCT FROM OLD.anos_compatible THEN
      NEW.anos_compatible := NEW.modelo_ano;
    ELSIF NEW.anos_compatible IS DISTINCT FROM OLD.anos_compatible AND NEW.modelo_ano IS NOT DISTINCT FROM OLD.modelo_ano THEN
      NEW.modelo_ano := NEW.anos_compatible;
    END IF;
  END IF;

  IF NEW.refaccionaria_id IS NULL THEN
    NEW.refaccionaria_id := 1;
  END IF;

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_productos ON public.productos;
CREATE TRIGGER trg_sync_productos
  BEFORE INSERT OR UPDATE ON public.productos
  FOR EACH ROW EXECUTE FUNCTION public.sync_productos_columns();

-- Alineación única de los valores existentes. Cada UPDATE filtra solo las filas
-- que difieren, así que no cambia nada si los pares ya coinciden (al revisar en
-- vivo coincidían en las 13 filas) ni en una segunda ejecución.
-- stock manda: hasta la Fase 3 el ERP solo actualizaba stock.
UPDATE public.productos SET stock_actual = stock
 WHERE stock IS NOT NULL AND stock_actual IS DISTINCT FROM stock;
UPDATE public.productos SET stock = stock_actual
 WHERE stock IS NULL AND stock_actual IS NOT NULL;

-- precio manda cuando es mayor que 0; si no, se toma precio_venta_publico.
UPDATE public.productos SET precio_venta_publico = precio
 WHERE precio > 0 AND precio_venta_publico IS DISTINCT FROM precio;
UPDATE public.productos SET precio = precio_venta_publico
 WHERE (precio IS NULL OR precio = 0) AND precio_venta_publico > 0;

-- modelo_ano / anos_compatible: el vacío se rellena con su pareja. Si ambos
-- tienen valor y uno conserva el default de la columna ('2015-2025'), gana el
-- valor escrito por la app: el ERP inserta anos_compatible y app.js inserta
-- modelo_ano. Cualquier otra diferencia se deja como está (consulta A8).
UPDATE public.productos SET modelo_ano = anos_compatible
 WHERE NULLIF(btrim(anos_compatible), '') IS NOT NULL
   AND (NULLIF(btrim(modelo_ano), '') IS NULL
        OR (modelo_ano = '2015-2025' AND anos_compatible <> '2015-2025'));
UPDATE public.productos SET anos_compatible = modelo_ano
 WHERE NULLIF(btrim(modelo_ano), '') IS NOT NULL
   AND (NULLIF(btrim(anos_compatible), '') IS NULL
        OR (anos_compatible = '2015-2025' AND modelo_ano <> '2015-2025'));


-- ── 5. RESEÑAS DEL ECOSISTEMA ───────────────────────────────────────────────

-- 5.1 Base histórica de calificaciones (design.md, D7).
-- Los promedios sembrados (p. ej. 4.95 con 42 reseñas) no salen de las 3
-- reseñas reales; un recálculo puro los colapsaría. La base guarda el total
-- sembrado menos las reseñas reales, sin negativos, y el trigger calcula
-- promedio = (base_suma + suma_real) / (base_total + n_real).
-- Solo se calcula en filas con base 0/0, así que una segunda ejecución no la cambia.
ALTER TABLE public.refaccionarias            ADD COLUMN IF NOT EXISTS resenas_base_total INTEGER       NOT NULL DEFAULT 0;
ALTER TABLE public.refaccionarias            ADD COLUMN IF NOT EXISTS resenas_base_suma  NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE public.establecimientos_servicio ADD COLUMN IF NOT EXISTS resenas_base_total INTEGER       NOT NULL DEFAULT 0;
ALTER TABLE public.establecimientos_servicio ADD COLUMN IF NOT EXISTS resenas_base_suma  NUMERIC(12,2) NOT NULL DEFAULT 0;

UPDATE public.establecimientos_servicio e SET
  resenas_base_total = GREATEST(COALESCE(e.total_resenas, 0) - r.n, 0),
  resenas_base_suma  = CASE WHEN GREATEST(COALESCE(e.total_resenas, 0) - r.n, 0) = 0 THEN 0
                            ELSE GREATEST(COALESCE(e.calificacion_promedio, 0) * COALESCE(e.total_resenas, 0) - r.suma, 0) END
  FROM (SELECT es.id, COUNT(re.id) AS n, COALESCE(SUM(re.estrellas), 0) AS suma
          FROM public.establecimientos_servicio es
          LEFT JOIN public.resenas_ecosistema re ON re.establecimiento_id = es.id
         GROUP BY es.id) r
 WHERE e.id = r.id
   AND e.resenas_base_total = 0
   AND e.resenas_base_suma = 0;

UPDATE public.refaccionarias f SET
  resenas_base_total = GREATEST(COALESCE(f.total_resenas, 0) - r.n, 0),
  resenas_base_suma  = CASE WHEN GREATEST(COALESCE(f.total_resenas, 0) - r.n, 0) = 0 THEN 0
                            ELSE GREATEST(COALESCE(f.calificacion_promedio, 0) * COALESCE(f.total_resenas, 0) - r.suma, 0) END
  FROM (SELECT rf.id, COUNT(re.id) AS n, COALESCE(SUM(re.estrellas), 0) AS suma
          FROM public.refaccionarias rf
          LEFT JOIN public.resenas_ecosistema re ON re.refaccionaria_id = rf.id
         GROUP BY rf.id) r
 WHERE f.id = r.id
   AND f.resenas_base_total = 0
   AND f.resenas_base_suma = 0;

-- 5.2 Recálculo de calificacion_promedio y total_resenas.
-- SECURITY DEFINER: escribe aunque quien publica la reseña no tenga UPDATE
-- sobre refaccionarias ni establecimientos_servicio. Sin EXECUTE para la API:
-- solo la invoca el trigger. El bloqueo FOR UPDATE de la fila destino ordena
-- reseñas simultáneas, para que cada recálculo cuente las ya confirmadas.
CREATE OR REPLACE FUNCTION public.actualizar_calificacion_destino(p_establecimiento_id BIGINT, p_refaccionaria_id BIGINT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_n    INTEGER;
  v_suma NUMERIC;
BEGIN
  IF p_establecimiento_id IS NOT NULL THEN
    PERFORM 1 FROM public.establecimientos_servicio WHERE id = p_establecimiento_id FOR UPDATE;
    SELECT COUNT(*), COALESCE(SUM(estrellas), 0) INTO v_n, v_suma
      FROM public.resenas_ecosistema
     WHERE establecimiento_id = p_establecimiento_id;
    UPDATE public.establecimientos_servicio SET
      total_resenas         = resenas_base_total + v_n,
      calificacion_promedio = CASE WHEN resenas_base_total + v_n = 0 THEN 0
                                   ELSE ROUND((resenas_base_suma + v_suma) / (resenas_base_total + v_n), 2) END
     WHERE id = p_establecimiento_id;
  END IF;

  IF p_refaccionaria_id IS NOT NULL THEN
    PERFORM 1 FROM public.refaccionarias WHERE id = p_refaccionaria_id FOR UPDATE;
    SELECT COUNT(*), COALESCE(SUM(estrellas), 0) INTO v_n, v_suma
      FROM public.resenas_ecosistema
     WHERE refaccionaria_id = p_refaccionaria_id;
    UPDATE public.refaccionarias SET
      total_resenas         = resenas_base_total + v_n,
      calificacion_promedio = CASE WHEN resenas_base_total + v_n = 0 THEN 0
                                   ELSE ROUND((resenas_base_suma + v_suma) / (resenas_base_total + v_n), 2) END
     WHERE id = p_refaccionaria_id;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.actualizar_calificacion_destino(BIGINT, BIGINT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_resenas_recalcular()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM public.actualizar_calificacion_destino(NEW.establecimiento_id, NEW.refaccionaria_id);
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM public.actualizar_calificacion_destino(OLD.establecimiento_id, OLD.refaccionaria_id);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_resenas_recalcular ON public.resenas_ecosistema;
CREATE TRIGGER trg_resenas_recalcular
  AFTER INSERT OR UPDATE OR DELETE ON public.resenas_ecosistema
  FOR EACH ROW EXECUTE FUNCTION public.trg_resenas_recalcular();

-- 5.3 CHECKs: se crean NOT VALID solo si faltan y después se validan.
-- VALIDATE revisa las filas existentes; si alguna incumple (consulta A7), la
-- transacción completa se revierte.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'resenas_estrellas_rango_chk'
                    AND conrelid = 'public.resenas_ecosistema'::regclass) THEN
    ALTER TABLE public.resenas_ecosistema
      ADD CONSTRAINT resenas_estrellas_rango_chk
      CHECK (estrellas BETWEEN 1 AND 5) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'resenas_destino_unico_chk'
                    AND conrelid = 'public.resenas_ecosistema'::regclass) THEN
    ALTER TABLE public.resenas_ecosistema
      ADD CONSTRAINT resenas_destino_unico_chk
      CHECK (num_nonnulls(refaccionaria_id, establecimiento_id) = 1) NOT VALID;
  END IF;
END;
$$;

ALTER TABLE public.resenas_ecosistema VALIDATE CONSTRAINT resenas_estrellas_rango_chk;
ALTER TABLE public.resenas_ecosistema VALIDATE CONSTRAINT resenas_destino_unico_chk;

-- 5.4 Índices para leer las reseñas de cada destino, de la más reciente a la más antigua.
CREATE INDEX IF NOT EXISTS idx_resenas_establecimiento ON public.resenas_ecosistema (establecimiento_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_resenas_refaccionaria  ON public.resenas_ecosistema (refaccionaria_id, created_at DESC);

-- 5.5 RLS: lectura pública; publicar solo con sesión, a nombre propio y con
-- 1 a 5 estrellas. Las políticas se combinan con OR: si A3 muestra políticas
-- previas con USING (true) en esta tabla, siguen vigentes (propuesta (g)).
ALTER TABLE public.resenas_ecosistema ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fase4_resenas_lectura_publica" ON public.resenas_ecosistema;
CREATE POLICY "fase4_resenas_lectura_publica" ON public.resenas_ecosistema
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "fase4_resenas_insert_autenticado" ON public.resenas_ecosistema;
CREATE POLICY "fase4_resenas_insert_autenticado" ON public.resenas_ecosistema
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND estrellas BETWEEN 1 AND 5);


-- ── 6. ESTABLECIMIENTOS: VERIFICACIÓN Y RLS ─────────────────────────────────
-- Las filas existentes quedan verificadas (DEFAULT TRUE al agregar la columna)
-- y las nuevas nacen pendientes (DEFAULT FALSE). Si la columna ya existe, el
-- ADD no hace nada y las filas conservan su valor.
ALTER TABLE public.establecimientos_servicio ADD COLUMN IF NOT EXISTS verificado BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.establecimientos_servicio ALTER COLUMN verificado SET DEFAULT FALSE;

ALTER TABLE public.establecimientos_servicio ENABLE ROW LEVEL SECURITY;

-- Lectura: negocios activos y verificados; el propietario también ve el suyo pendiente.
DROP POLICY IF EXISTS "fase4_establecimientos_lectura" ON public.establecimientos_servicio;
CREATE POLICY "fase4_establecimientos_lectura" ON public.establecimientos_servicio
  FOR SELECT TO anon, authenticated
  USING ((activo = TRUE AND verificado = TRUE) OR propietario_id = auth.uid());

-- Registro: solo con sesión, a nombre propio, pendiente de verificación y sin
-- calificación previa (tampoco base histórica, para que nadie siembre estrellas).
DROP POLICY IF EXISTS "fase4_establecimientos_insert_propietario" ON public.establecimientos_servicio;
CREATE POLICY "fase4_establecimientos_insert_propietario" ON public.establecimientos_servicio
  FOR INSERT TO authenticated
  WITH CHECK (propietario_id = auth.uid()
              AND verificado = FALSE
              AND COALESCE(total_resenas, 0) = 0
              AND COALESCE(calificacion_promedio, 0) = 0
              AND resenas_base_total = 0
              AND resenas_base_suma = 0);


-- ── 7. PEDIDOS MULTI-DESTINO: COLUMNAS Y CHECKS ─────────────────────────────
-- Servicios (grúa, diagnóstico y desponchado móvil) como sub-orden propia con
-- su partida (design.md, D10). Las FK hacia establecimientos_servicio(id)
-- asumen que id es su llave primaria (inferido del REST; confírmalo con A5).
-- supabase_schema.sql no define CHECKs para sub_ordenes_envio.destino_tipo ni
-- modalidad_entrega; si A5 muestra alguno en vivo que no admita los valores
-- nuevos, el checkout usa su payload conservador.
ALTER TABLE public.pedidos           ADD COLUMN IF NOT EXISTS subtotal_servicios NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE public.sub_ordenes_envio ADD COLUMN IF NOT EXISTS tipo_suborden      TEXT NOT NULL DEFAULT 'refacciones';
ALTER TABLE public.sub_ordenes_envio ADD COLUMN IF NOT EXISTS refaccionaria_id   BIGINT REFERENCES public.refaccionarias(id) ON DELETE SET NULL;
ALTER TABLE public.sub_ordenes_envio ADD COLUMN IF NOT EXISTS establecimiento_id BIGINT REFERENCES public.establecimientos_servicio(id) ON DELETE SET NULL;
ALTER TABLE public.sub_ordenes_envio ADD COLUMN IF NOT EXISTS origen_lat         DOUBLE PRECISION;
ALTER TABLE public.sub_ordenes_envio ADD COLUMN IF NOT EXISTS origen_lng         DOUBLE PRECISION;
ALTER TABLE public.pedido_items      ADD COLUMN IF NOT EXISTS tipo_item          TEXT NOT NULL DEFAULT 'refaccion';
ALTER TABLE public.pedido_items      ADD COLUMN IF NOT EXISTS establecimiento_id BIGINT REFERENCES public.establecimientos_servicio(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'sub_ordenes_tipo_chk'
                    AND conrelid = 'public.sub_ordenes_envio'::regclass) THEN
    ALTER TABLE public.sub_ordenes_envio
      ADD CONSTRAINT sub_ordenes_tipo_chk
      CHECK (tipo_suborden IN ('refacciones', 'servicio')) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'pedido_items_tipo_chk'
                    AND conrelid = 'public.pedido_items'::regclass) THEN
    ALTER TABLE public.pedido_items
      ADD CONSTRAINT pedido_items_tipo_chk
      CHECK (tipo_item IN ('refaccion', 'servicio_grua', 'servicio_diagnostico_movil', 'servicio_vulcanizadora_movil')) NOT VALID;
  END IF;
END;
$$;

ALTER TABLE public.sub_ordenes_envio VALIDATE CONSTRAINT sub_ordenes_tipo_chk;
ALTER TABLE public.pedido_items      VALIDATE CONSTRAINT pedido_items_tipo_chk;


-- ── 8. FIN DE LA TRANSACCIÓN ────────────────────────────────────────────────
-- Pide a la API REST recargar su caché de esquema al confirmar, para que las
-- columnas nuevas queden visibles sin esperar.
NOTIFY pgrst, 'reload schema';

COMMIT;


-- ── 9. PROPUESTAS POR VALIDAR (COMENTADAS: NO SE APLICAN) ───────────────────
-- Mejoras no solicitadas detectadas en el diseño. Cada propuesta va en su
-- propio bloque de comentario: valídala, copia su contenido y ejecútalo por
-- separado, entre BEGIN y COMMIT si tiene varias sentencias. Las propuestas
-- (h) e (i) son los hallazgos de seguridad del Plan Maestro, apartado 6.5.
-- Los nombres de políticas son los de supabase_schema.sql; si A3 muestra otros
-- en vivo, ALTER POLICY falla con "does not exist" y no cambia nada.

-- (a) PROPUESTA POR VALIDAR: política UPDATE de refaccionarias.
--     "Propietarios editan su refaccionaria" usa
--     USING (propietario_id = auth.uid() OR propietario_id IS NULL) sin
--     WITH CHECK: cualquier usuario con sesión puede editar las sucursales sin
--     propietario e incluso asignarse como propietario. Propuesta: solo el
--     propietario, también en WITH CHECK; las sucursales sin propietario se
--     editan desde el SQL Editor. El propietario seguiría pudiendo editar
--     calificacion_promedio y total_resenas de su sucursal; protegerlas
--     requiere privilegios por columna o un trigger.
/*
ALTER POLICY "Propietarios editan su refaccionaria" ON public.refaccionarias
  TO authenticated
  USING (propietario_id = auth.uid())
  WITH CHECK (propietario_id = auth.uid());
*/

-- (b) PROPUESTA POR VALIDAR: mensajes_chat.
--     "Acceso a mensajes_chat" es FOR ALL para usuarios con y sin sesión, con
--     USING (true) y WITH CHECK (true): sin iniciar sesión se pueden leer,
--     editar y borrar los chats de cualquier usuario. Propuesta: solo usuarios
--     con sesión y solo sus filas. Compatible con app.js: el chat exige sesión
--     y lee y escribe con user_id = currentUser.id.
/*
ALTER POLICY "Acceso a mensajes_chat" ON public.mensajes_chat
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());
*/

-- (c) PROPUESTA POR VALIDAR: rol taller_afiliado en el CHECK de profiles.rol.
--     El Plan Maestro (apartado 1.2) lo lista entre los roles soportados, pero
--     el CHECK solo admite cliente, empleado, admin_refaccionaria y superadmin.
--     profiles_rol_check es el nombre que PostgreSQL asigna al CHECK en línea de
--     supabase_schema.sql; confírmalo con A5 (si es otro, el CHECK anterior
--     seguiría rechazando el rol nuevo).
/*
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_rol_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_rol_check
  CHECK (rol IN ('cliente', 'empleado', 'admin_refaccionaria', 'superadmin', 'taller_afiliado')) NOT VALID;
ALTER TABLE public.profiles VALIDATE CONSTRAINT profiles_rol_check;
*/

-- (d) PROPUESTA POR VALIDAR: default de carrito_items.destino_tipo.
--     El default 'envio_directo' es una modalidad, no un destino, y viola el
--     CHECK de la propia columna (gps, direccion_guardada, recoger_tienda): un
--     INSERT que omita destino_tipo falla con 23514. La tabla no se usa hoy (el
--     carrito vive en localStorage). Propuesta: 'direccion_guardada', el mismo
--     default de sub_ordenes_envio.destino_tipo.
/*
ALTER TABLE public.carrito_items ALTER COLUMN destino_tipo SET DEFAULT 'direccion_guardada';
*/

-- (e) PROPUESTA POR VALIDAR: RPC transaccional crear_pedido_multidestino(jsonb).
--     El checkout de la Fase 4 inserta en secuencia (pedido, sub-órdenes y
--     partidas) y compensa borrando el pedido si algo falla (design.md, D9).
--     Esta función hace lo mismo en una sola transacción y revalida en el
--     servidor cantidades, subtotales, precios vigentes de las refacciones y la
--     suma del total. Recibe el objeto { pedido, grupos: [{ subOrden, items }] }
--     de construirPayloadPedido() con las columnas extendidas. Las tarifas de
--     envío y de servicio y el IVA se siguen calculando en logistics-core.js.
--     Requiere esta migración aplicada. Uso desde JS:
--     supabaseClient.rpc('crear_pedido_multidestino', { p_payload: payload }).
/*
CREATE OR REPLACE FUNCTION public.crear_pedido_multidestino(p_payload JSONB)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_uid       UUID := auth.uid();
  v_pedido    public.pedidos;
  v_pedido_id BIGINT;
  v_sub_id    BIGINT;
  v_grupo     JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Se requiere una sesión iniciada' USING ERRCODE = '42501';
  END IF;

  IF jsonb_typeof(p_payload -> 'pedido') IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_payload -> 'grupos') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_payload -> 'grupos') = 0 THEN
    RAISE EXCEPTION 'Estructura de pedido inválida' USING ERRCODE = '22023';
  END IF;

  v_pedido := jsonb_populate_record(NULL::public.pedidos, p_payload -> 'pedido');

  -- Total = refacciones + envíos + servicios + IVA
  IF COALESCE(v_pedido.total, 0) <> COALESCE(v_pedido.subtotal_productos, 0)
                                    + COALESCE(v_pedido.subtotal_envios, 0)
                                    + COALESCE(v_pedido.subtotal_servicios, 0)
                                    + COALESCE(v_pedido.impuestos, 0) THEN
    RAISE EXCEPTION 'El total no coincide con los subtotales y el IVA' USING ERRCODE = '22023';
  END IF;

  -- Partidas: cantidad positiva, subtotal = cantidad x precio y, en
  -- refacciones, producto activo con su precio vigente (Precio_Efectivo).
  IF EXISTS (
    SELECT 1
      FROM jsonb_array_elements(p_payload -> 'grupos') AS g(grupo)
     CROSS JOIN LATERAL jsonb_populate_recordset(NULL::public.pedido_items, g.grupo -> 'items') AS i
      LEFT JOIN public.productos p ON p.id = i.producto_id
     WHERE i.cantidad IS NULL
        OR i.cantidad <= 0
        OR i.subtotal IS DISTINCT FROM ROUND(i.cantidad * i.precio_unitario, 2)
        OR (i.producto_id IS NOT NULL
            AND (p.id IS NULL
                 OR p.activo IS NOT TRUE
                 OR i.precio_unitario IS DISTINCT FROM
                    CASE WHEN p.precio_venta_publico > 0 THEN p.precio_venta_publico ELSE p.precio END))
  ) THEN
    RAISE EXCEPTION 'Hay partidas con cantidad, subtotal o precio no vigentes' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.pedidos (user_id, estado, metodo_pago, metodo_entrega, direccion, notas_cliente,
                              subtotal_productos, subtotal_envios, subtotal_servicios, impuestos, total, items)
  VALUES (v_uid, 'Confirmado', COALESCE(v_pedido.metodo_pago, 'Tarjeta'), v_pedido.metodo_entrega,
          v_pedido.direccion, v_pedido.notas_cliente,
          COALESCE(v_pedido.subtotal_productos, 0), COALESCE(v_pedido.subtotal_envios, 0),
          COALESCE(v_pedido.subtotal_servicios, 0), COALESCE(v_pedido.impuestos, 0),
          COALESCE(v_pedido.total, 0), v_pedido.items)
  RETURNING id INTO v_pedido_id;

  FOR v_grupo IN SELECT g.grupo FROM jsonb_array_elements(p_payload -> 'grupos') AS g(grupo) LOOP
    INSERT INTO public.sub_ordenes_envio (pedido_id, destino_tipo, destino_direccion_id, destino_gps_lat,
                                          destino_gps_lng, destino_texto, modalidad_entrega, costo_envio,
                                          distancia_km, estado, tipo_suborden, refaccionaria_id,
                                          establecimiento_id, origen_lat, origen_lng)
    SELECT v_pedido_id, COALESCE(s.destino_tipo, 'direccion_guardada'), s.destino_direccion_id, s.destino_gps_lat,
           s.destino_gps_lng, s.destino_texto, COALESCE(s.modalidad_entrega, 'envio_directo'), COALESCE(s.costo_envio, 0),
           s.distancia_km, 'Pendiente', COALESCE(s.tipo_suborden, 'refacciones'), s.refaccionaria_id,
           s.establecimiento_id, s.origen_lat, s.origen_lng
      FROM jsonb_populate_record(NULL::public.sub_ordenes_envio, v_grupo -> 'subOrden') AS s
    RETURNING id INTO v_sub_id;

    INSERT INTO public.pedido_items (pedido_id, sub_orden_id, producto_id, nombre_producto, sku, cantidad,
                                     precio_unitario, subtotal, tipo_item, establecimiento_id)
    SELECT v_pedido_id, v_sub_id, i.producto_id, i.nombre_producto, i.sku, i.cantidad,
           i.precio_unitario, i.subtotal, COALESCE(i.tipo_item, 'refaccion'), i.establecimiento_id
      FROM jsonb_populate_recordset(NULL::public.pedido_items, v_grupo -> 'items') AS i;
  END LOOP;

  RETURN v_pedido_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.crear_pedido_multidestino(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crear_pedido_multidestino(JSONB) TO authenticated;
*/

-- (f) PROPUESTA POR VALIDAR: una reseña por usuario y destino.
--     Evita que un mismo usuario infle una calificación con varias reseñas.
--     Antes, A12 debe devolver 0 filas. El front tendría que tratar el código
--     23505 (reseña duplicada) al publicar.
/*
CREATE UNIQUE INDEX IF NOT EXISTS uq_resenas_usuario_establecimiento
  ON public.resenas_ecosistema (user_id, establecimiento_id)
  WHERE user_id IS NOT NULL AND establecimiento_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_resenas_usuario_refaccionaria
  ON public.resenas_ecosistema (user_id, refaccionaria_id)
  WHERE user_id IS NOT NULL AND refaccionaria_id IS NOT NULL;
*/

-- (g) PROPUESTA POR VALIDAR: retirar políticas previas permisivas de reseñas y
--     establecimientos. Si A3 muestra en resenas_ecosistema o en
--     establecimientos_servicio políticas previas con USING (true) o
--     WITH CHECK (true), siguen vigentes junto a las de la Fase 4 (se combinan
--     con OR); por ejemplo, una lectura con USING (true) mostraría negocios sin
--     verificar. Este bloque elimina solo esas políticas y no toca las fase4_*.
/*
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT tablename, policyname
      FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename IN ('resenas_ecosistema', 'establecimientos_servicio')
       AND policyname NOT LIKE 'fase4\_%'
       AND (qual = 'true' OR with_check = 'true')
  LOOP
    RAISE NOTICE 'Se elimina la política previa % de %', r.policyname, r.tablename;
    EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, r.tablename);
  END LOOP;
END;
$$;
*/

-- (h) PROPUESTA POR VALIDAR (Plan Maestro 6.5): roles sin respaldo en RLS.
--     Las políticas de productos (INSERT, UPDATE y DELETE), productos_costos,
--     lotes_importacion_excel, movimientos_inventario y el INSERT de
--     refaccionarias aceptan cualquier sesión, incluido el rol cliente: los
--     costos mayoristas son legibles para cualquier usuario con sesión y la
--     verificación de rol del ERP ocurre solo en el navegador. Además, cada
--     usuario puede cambiar su propio profiles.rol: lo permiten las políticas
--     INSERT y UPDATE del propio perfil, que usa el upsert de syncUserProfile().
--     Orden obligatorio dentro del bloque:
--       h.1 proteger profiles.rol (sin esto, exigir rol no sirve: cada quien
--           se lo asignaría);
--       h.2 función fase4_tiene_rol();
--       h.3 exigir rol de personal en las políticas.
--     Antes: revisa A11 y corrige a mano los roles que no correspondan.
--     Después: los roles distintos de cliente solo se asignan desde el SQL
--     Editor o el backend; el registro ya no puede autoasignarse "empleado".
--     auth.js decide qué panel mostrar con user_metadata, pero las escrituras
--     del ERP quedarán sujetas al rol de profiles. Si existe un trigger en
--     auth.users que crea el perfil con el rol de user_metadata, también debe
--     forzar 'cliente'.
/*
-- h.1 El rol solo cambia sin usuario final en la sesión (SQL Editor o backend).
--     Con usuario final, un INSERT nace como cliente y un UPDATE conserva el
--     rol anterior en silencio, para que el upsert de syncUserProfile() no falle.
CREATE OR REPLACE FUNCTION public.fase4_proteger_rol_perfil()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.rol := 'cliente';
  ELSIF NEW.rol IS DISTINCT FROM OLD.rol THEN
    NEW.rol := OLD.rol;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fase4_proteger_rol_perfil ON public.profiles;
CREATE TRIGGER trg_fase4_proteger_rol_perfil
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.fase4_proteger_rol_perfil();

-- h.2 Consulta del rol de quien llama. SECURITY DEFINER evita depender de las
--     políticas de profiles; las políticas la envuelven en (SELECT ...) para
--     evaluarla una vez por consulta.
CREATE OR REPLACE FUNCTION public.fase4_tiene_rol(p_roles TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.profiles
     WHERE id = auth.uid()
       AND rol = ANY (p_roles)
  );
$$;

REVOKE EXECUTE ON FUNCTION public.fase4_tiene_rol(TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fase4_tiene_rol(TEXT[]) TO authenticated;

-- h.3 Rol de personal (empleado, admin_refaccionaria o superadmin) en el ERP;
--     crear refaccionarias, solo admin_refaccionaria o superadmin.
ALTER POLICY "Insertar productos autenticado" ON public.productos
  TO authenticated
  WITH CHECK ((SELECT public.fase4_tiene_rol(ARRAY['empleado', 'admin_refaccionaria', 'superadmin'])));

ALTER POLICY "Actualizar productos autenticado" ON public.productos
  TO authenticated
  USING ((SELECT public.fase4_tiene_rol(ARRAY['empleado', 'admin_refaccionaria', 'superadmin'])))
  WITH CHECK ((SELECT public.fase4_tiene_rol(ARRAY['empleado', 'admin_refaccionaria', 'superadmin'])));

ALTER POLICY "Eliminar productos autenticado" ON public.productos
  TO authenticated
  USING ((SELECT public.fase4_tiene_rol(ARRAY['empleado', 'admin_refaccionaria', 'superadmin'])));

ALTER POLICY "Ver costos autenticado" ON public.productos_costos
  TO authenticated
  USING ((SELECT public.fase4_tiene_rol(ARRAY['empleado', 'admin_refaccionaria', 'superadmin'])));

ALTER POLICY "Gestionar costos autenticado" ON public.productos_costos
  TO authenticated
  USING ((SELECT public.fase4_tiene_rol(ARRAY['empleado', 'admin_refaccionaria', 'superadmin'])))
  WITH CHECK ((SELECT public.fase4_tiene_rol(ARRAY['empleado', 'admin_refaccionaria', 'superadmin'])));

ALTER POLICY "Gestionar lotes excel" ON public.lotes_importacion_excel
  TO authenticated
  USING ((SELECT public.fase4_tiene_rol(ARRAY['empleado', 'admin_refaccionaria', 'superadmin'])))
  WITH CHECK ((SELECT public.fase4_tiene_rol(ARRAY['empleado', 'admin_refaccionaria', 'superadmin'])));

ALTER POLICY "Gestionar movimientos inventario" ON public.movimientos_inventario
  TO authenticated
  USING ((SELECT public.fase4_tiene_rol(ARRAY['empleado', 'admin_refaccionaria', 'superadmin'])))
  WITH CHECK ((SELECT public.fase4_tiene_rol(ARRAY['empleado', 'admin_refaccionaria', 'superadmin'])));

ALTER POLICY "Admins crean refaccionarias" ON public.refaccionarias
  TO authenticated
  WITH CHECK ((SELECT public.fase4_tiene_rol(ARRAY['admin_refaccionaria', 'superadmin'])));
*/

-- (i) PROPUESTA POR VALIDAR (Plan Maestro 6.5): vistas sin security_invoker.
--     vista_productos_marketplace y vista_dashboard_refaccionaria leen las
--     tablas con los permisos de su dueño, no con el RLS de quien consulta. Si
--     el rol sin sesión conserva SELECT sobre ellas (A10, privilegio
--     predeterminado de Supabase en public), la inversión y el margen por
--     sucursal quedarían visibles sin iniciar sesión. Confírmalo antes con un
--     GET sin sesión a /rest/v1/vista_dashboard_refaccionaria. Requiere
--     PostgreSQL 15 o superior (A1). Ningún JS de la app consulta estas vistas.
/*
ALTER VIEW public.vista_productos_marketplace   SET (security_invoker = true);
ALTER VIEW public.vista_dashboard_refaccionaria SET (security_invoker = true);
REVOKE SELECT ON public.vista_dashboard_refaccionaria FROM anon;
*/

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const leer = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const migracion = leer('supabase/migrations/20261117_demo_y_publicacion.sql');
const reversion = leer('supabase/operaciones/reversion_demo_publicacion_20261117.sql');
const funcion = (s,n) => s.slice(s.indexOf('FUNCTION '+n+'('),s.indexOf('$$;',s.indexOf('FUNCTION '+n+'('))+3);

test('AUTO-1 resolución conserva exactamente su cuerpo salvo herencia DEMO', () => {
  const original = funcion(leer('supabase/migrations/20261115_alta_comercial.sql'),'public.admin_resolver_alta');
  const esperado = original.replace('true,false,0,0,0,0)','true,v.es_demo,0,0,0,0)')
    .replace('v.telefono_contacto,true,true,false,','v.telefono_contacto,NOT v.es_demo,true,v.es_demo,');
  assert.equal(funcion(migracion,'public.admin_resolver_alta'),esperado);
  assert.equal(funcion(reversion,'public.admin_resolver_alta'),original);
  assert.doesNotMatch(migracion,/CREATE(?: OR REPLACE)? FUNCTION privado\.(?:alta_cambiar_vigencia|proteger_columnas_refaccionaria|proteger_columnas_establecimiento)/);
});
test('AUTO-1 checkout conserva cálculo e idempotencia; SRV conserva reglas originales', () => {
  const demo = leer('supabase/migrations/20261103_modo_demo.sql');
  const cambios = [
    ['privado.checkout_calcular', demo, s => s.replace('r.activa AS sucursal_activa',"privado.negocio_publico(r.id,'refaccionaria') AS sucursal_activa")
      .replace('AND e.activo AND (e.verificado OR (e.es_demo AND v_modo_demo))',"AND privado.negocio_publico(e.id,'establecimiento')")],
    ['privado.checkout_resolver_destino', demo, s => s.replace('e.id = v_id AND e.activo AND e.recibe_piezas_autotech',"e.id = v_id AND privado.negocio_publico(e.id,'establecimiento') AND e.recibe_piezas_autotech")],
    ['privado.proveedor_elegible_punto', leer('supabase/migrations/20261111_solicitudes_servicio.sql'), s => s.replace('e.id = p_est AND e.activo',"e.id = p_est AND privado.negocio_publico(e.id,'establecimiento')")],
    ['public.proveedores_en_cobertura', leer('supabase/migrations/20261110_proveedores_auxilio.sql'), s => s.replace('WHERE e.activo AND',"WHERE privado.negocio_publico(e.id,'establecimiento') AND")],
  ];
  for (const [nombre, origen, transformar] of cambios) {
    assert.equal(funcion(migracion,nombre),transformar(funcion(origen,nombre)),nombre);
    assert.equal(funcion(reversion,nombre),funcion(origen,nombre),nombre+' reversión');
  }
  assert.doesNotMatch(migracion,/CREATE(?: OR REPLACE)? FUNCTION public\.checkout_(?:cotizar|crear_pedido)/);
});

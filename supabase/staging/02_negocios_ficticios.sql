-- Negocios y catálogo FICTICIOS para STAGING. Todo es DEMO: nombres inventados, teléfonos no marcables (0000000xxx),
-- sin RFC, sin correos y sin propietarios. Las coordenadas son puntos genéricos del área de Monterrey.
BEGIN;
INSERT INTO public.refaccionarias(id,nombre_comercial,direccion_base,latitud,longitud,telefono,activa,abierto_24h,es_demo,zona_horaria,publicado_en)
VALUES
 (1,'DEMO · Refacciones Norte Staging','Dirección ficticia 100, Monterrey, N.L.',25.6866,-100.3161,'0000000101',true,true,true,'America/Monterrey',now()),
 (2,'DEMO · Autopartes Sur Staging','Dirección ficticia 200, San Pedro, N.L.',25.6517,-100.3790,'0000000102',true,true,true,'America/Monterrey',now());
SELECT setval(pg_get_serial_sequence('public.refaccionarias','id'),2);

INSERT INTO public.productos(refaccionaria_id,sku,numero_parte,nombre,marca_pieza,categoria_id,marca_vehiculo,modelo_vehiculo,anos_compatible,modelo_ano,precio,precio_venta_publico,stock,stock_actual,stock_minimo,descripcion,activo,es_demo)
SELECT r, sku, sku, 'DEMO · '||nombre, marca, cat, mv, mo, anos, anos, precio, precio, stock, stock, 2,
       'Producto ficticio de pruebas (staging).', true, true
FROM (VALUES
 (1,'STG-FRE-001','Balatas delanteras cerámicas','Marca Ficticia',1,'Nissan','Versa','2015-2020',650,12),
 (1,'STG-FRE-002','Disco de freno ventilado','Marca Ficticia',1,'Chevrolet','Aveo','2012-2018',980,8),
 (1,'STG-SUS-001','Amortiguador delantero','Marca Ficticia',2,'Volkswagen','Jetta','2011-2018',1450,6),
 (1,'STG-MOT-001','Kit de afinación','Marca Ficticia',3,'Toyota','Corolla','2014-2019',1200,10),
 (1,'STG-ELE-001','Batería 12 V 45 Ah','Marca Ficticia',4,'Nissan','Tsuru','2005-2017',2350,5),
 (2,'STG-COM-001','Bomba de gasolina','Marca Ficticia',5,'Ford','Focus','2012-2018',1890,4),
 (2,'STG-ELE-002','Alternador remanufacturado','Marca Ficticia',4,'Chevrolet','Spark','2016-2021',3200,3),
 (2,'STG-FRE-003','Balatas traseras','Marca Ficticia',1,'Honda','Civic','2016-2021',720,9)
) v(r,sku,nombre,marca,cat,mv,mo,anos,precio,stock);

INSERT INTO public.productos_costos(producto_id,precio_compra_mayorista,proveedor)
SELECT id, round(precio*0.62,2), 'Proveedor ficticio' FROM public.productos WHERE sku LIKE 'STG-%';

INSERT INTO public.establecimientos_servicio(id,tipo,nombre,especialidades,direccion,latitud,longitud,telefono,abierto_24h,servicio_a_domicilio_auxilio,activo,verificado,es_demo,publicado_en)
VALUES
 (1,'taller_mecanico','DEMO · Taller Móvil Staging','Batería, mecánica menor','Dirección ficticia 300, Monterrey, N.L.',25.6750,-100.3100,'0000000201',true,true,true,false,true,now()),
 (2,'vulcanizadora','DEMO · Llantera Staging','Cambio de llanta','Dirección ficticia 400, Guadalupe, N.L.',25.6770,-100.2560,'0000000202',true,true,true,false,true,now());
SELECT setval(pg_get_serial_sequence('public.establecimientos_servicio','id'),2);

INSERT INTO public.capacidades_proveedor(establecimiento_id,categoria,activa) VALUES
 (1,'bateria',true),(1,'mecanica_movil_menor',true),(2,'cambio_llanta',true);
INSERT INTO public.cobertura_proveedor(establecimiento_id,centro_lat,centro_lng,radio_km) VALUES
 (1,25.6750,-100.3100,15),(2,25.6770,-100.2560,15);
COMMIT;

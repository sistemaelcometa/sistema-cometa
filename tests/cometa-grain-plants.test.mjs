import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const read=name=>readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8');

test('plant deliveries credit net received kilos by truck and plant; sales and corrections preserve stock',async t=>{
 const db=new PGlite(),org=randomUUID(),other=randomUUID(),actor=randomUUID();
 t.after(()=>db.close());
 const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
 const schema=await read('001_initial_rentals_schema.sql');
 await db.exec("create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid;$$;create schema storage;create table storage.objects(bucket_id text,name text);");
 await db.exec(schema.match(/create type \w+ as enum \([\s\S]*?\);/g).join('\n'));
 await db.exec(schema.match(/create table \w+ \([\s\S]*?\r?\n\);/g).join('\n'));
 for(const name of ['is_org_member','has_org_role']){
  const start=schema.indexOf('create or replace function '+name+'(');
  await db.exec(schema.slice(start,schema.indexOf('$$;',schema.indexOf('as $$',start))+3));
 }
 await q("select set_config('test.actor',$1,false)",[actor]);
 await q('insert into auth.users values($1)',[actor]);
 await q("insert into profiles(id,email) values($1,'test@local')",[actor]);
 await q("insert into organizations(id,name,slug) values($1,'Campo','campo'),($2,'Otro','otro')",[org,other]);
 await q("insert into organization_members(organization_id,user_id,role,status) values($1,$3,'owner','active'),($2,$3,'viewer','active')",[org,other,actor]);
 for(const name of ['074_cometa_agricultural_movements','078_cometa_harvest_and_grain','079_cometa_harvest_seasons_and_fields','080_cometa_field_hectares_and_yield','081_cometa_multi_source_extractions','083_cometa_clear_stock','084_cometa_bag_numbers','085_cometa_archive_empty_bags','086_cometa_delete_empty_bags','088_cometa_truck_unloadings','090_cometa_truck_shrinkage','091_cometa_grain_plants']){
  await db.exec(await read(name+'.sql'));
 }
 const field=(await q("select save_cometa_field($1,'Lote',25) as id",[org]))[0].id;
 const silo=(await q("select id from cometa_grain_stores where organization_id=$1 and kind='silo' limit 1",[org]))[0].id;
 async function addPlant(name,area=name){
  return (await q("select save_cometa_grain_store($1,'plant',$2,$3,null,null,$4) as plant",[org,name,area,randomUUID()]))[0].plant.id;
 }
 const plant=await addPlant('Planta Norte','Luxardo'),second=await addPlant('Planta Sur');
 await assert.rejects(addPlant('planta norte','Otra localidad'),/Ya existe una planta/);
 const date='2026-01-10';
 async function harvest(allocations,total,id=randomUUID(),crop='Maíz'){
  await q("select register_cometa_harvest_with_season($1,$2,$3,$4,'2025/26',$7,$5,$6,'gruesa')",[org,id,date,field,total,JSON.stringify(allocations),crop]);
  return id;
 }
 const dispatch=(store_id,tonnes,reference)=>({kind:'delivery',store_id,tonnes,reference});
 const foreign=(await q("insert into cometa_grain_stores(organization_id,location,name,kind) values($1,'Otro','Otra planta','plant') returning id",[other]))[0].id;
 for(const invalid of [dispatch(plant,1,''),dispatch(silo,1,'A'),dispatch(foreign,1,'A')]){
  await assert.rejects(harvest([invalid],1),/planta activa/);
 }
 await assert.rejects(harvest([{kind:'deposit',store_id:plant,tonnes:1}],1),/recepcion de una entrega/);
 const allocations=[dispatch(plant,22,'AA 000 AA'),dispatch(second,15,'BB 111 BB'),{kind:'deposit',store_id:silo,tonnes:8},{kind:'direct_sale',tonnes:4}];
 const batch=await harvest(allocations,49);
 await harvest(allocations,49,batch);
 const report=async()=>(await q('select get_cometa_grain($1) as data',[org]))[0].data;
 async function stock(id){
  return (await report()).balances.find(row=>row.store_id===id)?.tonnes??0;
 }
 const first=(await report()).events.find(event=>event.delivery_plant_id===plant).id;
 const next=(await report()).events.find(event=>event.delivery_plant_id===second).id;
 async function receive(event,kg,shrinkage,expected=null,day=date,organization=org){
  return (await q('select * from save_cometa_plant_receipt($1,$2,$3,$4,$5,$6)',[organization,event,day,kg,shrinkage,expected]))[0];
 }
 async function exit(store,tonnes,kind='sale',destination=null){
  const id=randomUUID(),sources=[{source_id:store,harvest_id:batch,tonnes}];
  await q("select register_cometa_grain_batch($1,$2,$3,$4,$5,$6,'Comprador','CC 222 CC')",[org,id,date,kind,JSON.stringify(sources),destination]);
  return id;
 }
 assert.equal(await stock(plant),0);
 await assert.rejects(exit(silo,1,'transfer',plant),/recepcion de una entrega/);
 await assert.rejects(receive(first,20000,2000,null,'2026-01-09'),/fecha de recepcion/);
 await assert.rejects(receive(first,20000,2000,null,'3000-01-01'),/fecha de recepcion/);
 await assert.rejects(receive(first,20000,2000,null,date,other),/permisos/);
 await assert.rejects(receive(first,20000,20001),/merma/);
 const pending=await receive(first,20000,null);
 assert.equal(await stock(plant),0);
 const confirmed=await receive(first,20000,2000,pending.updated_at);
 assert.equal(await stock(plant),18);
 assert.equal(await stock(second),0);
 assert.deepEqual(await receive(first,20000,2000,pending.updated_at),confirmed);
 await assert.rejects(receive(first,20000,1000,pending.updated_at),/otra pantalla/);
 await assert.rejects(exit(plant,18.001),/saldo disponible/);
 const sale=await exit(plant,7);
 assert.equal(await stock(plant),11);
 await receive(next,14000,0);
 assert.equal(await stock(second),14);
 await assert.rejects(receive(first,20000,2500,confirmed.updated_at),/Anula las ventas/);
 const cancel=id=>q('select void_cometa_grain_operation($1,$2)',[org,id]);
 await assert.rejects(cancel(batch),/operaciones posteriores/);
 await cancel(sale);
 assert.equal(await stock(plant),18);
 await receive(first,20000,2500,confirmed.updated_at);
 assert.equal(await stock(plant),17.5);
 const data=await report(),truck=data.events.find(event=>event.id===first);
 assert.equal(truck.tonnes,22);
 assert.equal(truck.unloaded_kg,20000);
 assert.equal(truck.shrinkage_kg,2500);
 assert.equal(truck.received_on,date);
 assert.ok(truck.unloading_updated_at);
 assert.equal(data.events.filter(event=>event.receipt_for_event_id===first).length,1);
 assert.equal(data.harvests.find(row=>row.id===batch).tonnes,49);
 assert.equal(await stock(silo),8);
 await db.exec(await read('091_cometa_grain_plants.sql'));
 assert.deepEqual(await report(),data);
 await cancel(batch);
 assert.deepEqual((await report()).balances,[]);
 await assert.rejects(receive(first,20000,2000),/no esta vigente/);
 assert.deepEqual(await q('select id from cometa_movements'),[]);

 await t.test('a truck from a silo and a bag debits both origins and credits one net weight by harvest',async()=>{
  const oldData=await report(),migration=await read('092_cometa_store_plant_deliveries.sql');
  await db.exec(migration);
  assert.deepEqual(await report(),oldData);
  const bag=(await q("select save_cometa_grain_store($1,'bag','Bolsa','Campo',null,null,$2) as store",[org,randomUUID()]))[0].store.id;
  const h1=await harvest([{kind:'deposit',store_id:silo,tonnes:10}],10);
  const h2=await harvest([{kind:'deposit',store_id:bag,tonnes:20}],20);
  const differentCrop=await harvest([{kind:'deposit',store_id:silo,tonnes:1}],1,randomUUID(),'Soja');
  const dispatchDate='2026-01-11',receiptDate='2026-01-12',operation=randomUUID();
  const sources=[{source_id:silo,harvest_id:h1,tonnes:10},{source_id:bag,harvest_id:h2,tonnes:20}];
  async function send(rows,id=randomUUID(),to=plant,reference='DD 333 DD'){
   await q("select register_cometa_grain_batch($1,$2,$3,'delivery',$4,$5,'',$6)",[org,id,dispatchDate,JSON.stringify(rows),to,reference]);
  }
  await assert.rejects(send(sources,randomUUID(),foreign),/planta de destino activa/);
  await assert.rejects(send(sources,randomUUID(),plant,''),/Identifica el camion/);
  const optionalReference=await read('095_cometa_optional_plant_delivery_reference.sql');
  await db.exec(optionalReference);
  await assert.rejects(send(sources,randomUUID(),plant,'a'.repeat(201)),/200 caracteres/);
  await assert.rejects(send([...sources,{source_id:silo,harvest_id:differentCrop,tonnes:1}]),/un solo cultivo/);
  await assert.rejects(send([sources[0],{...sources[1],tonnes:20.001}]),/saldo disponible/);
  const pendingId=randomUUID();
  await send([sources[0]],pendingId,plant,null);
  await cancel(pendingId);
  await send(sources,operation,plant,'');
  await send(sources,operation,plant,'');
  await assert.rejects(send([sources[0]],operation,plant,''),/existe con otros datos/);
  const dispatched=await report();
  assert.equal(await stock(plant),0);
  assert.equal(await stock(bag),0);
  assert.ok(!dispatched.balances.some(row=>row.harvest_id===h1||row.harvest_id===h2));
  assert.equal(dispatched.stores.find(store=>store.id===bag).archived,true);
  assert.equal(dispatched.harvests.find(h=>h.id===h1).tonnes,10);
  const [secondPart,firstPart]=dispatched.events.filter(event=>event.operation_id===operation);
  assert.equal(firstPart.reference,'');
  assert.equal(secondPart.reference,'');
  await assert.rejects(receive(secondPart.id,29001,1000,null,date),/fecha de recepcion/);
  const weighed=await receive(secondPart.id,29001,null,null,receiptDate);
  assert.equal(weighed.event_id,firstPart.id);
  assert.equal(await stock(plant),0);
  const net=await receive(firstPart.id,29001,1000,weighed.updated_at,receiptDate);
  assert.deepEqual(await receive(secondPart.id,29001,1000,weighed.updated_at,receiptDate),net);
  await send(sources,operation,plant,'');
  let state=await report();
  assert.deepEqual(state.balances.filter(row=>row.store_id===plant).map(row=>row.tonnes).sort((a,b)=>a-b),[9.334,18.667]);
  assert.equal(state.events.filter(event=>event.operation_id===operation&&event.receipt_for_event_id).length,2);
  assert.ok(state.events.filter(event=>event.operation_id===operation&&event.kind==='delivery').every(event=>event.unloaded_kg===29001&&event.shrinkage_kg===1000));
  await assert.rejects(send([{source_id:plant,harvest_id:h1,tonnes:1}],randomUUID(),second),/silo fijo o silo bolsa/);
  const plantSale=randomUUID();
  await q("select register_cometa_grain_batch($1,$2,$3,'sale',$4,null,'Comprador','')",[org,plantSale,receiptDate,JSON.stringify([{source_id:plant,harvest_id:h1,tonnes:9}])]);
  await assert.rejects(cancel(operation),/operaciones posteriores/);
  await assert.rejects(receive(secondPart.id,29001,1001,net.updated_at,receiptDate),/Anula las ventas/);
  await cancel(plantSale);
  const noDiscount=await receive(secondPart.id,29001,0,net.updated_at,receiptDate);
  state=await report();
  assert.deepEqual(state.balances.filter(row=>row.store_id===plant).map(row=>row.tonnes).sort((a,b)=>a-b),[9.667,19.334]);
  await receive(firstPart.id,29001,null,noDiscount.updated_at,receiptDate);
  assert.equal(await stock(plant),0);
  await db.exec(migration);
  await db.exec(optionalReference);
  await cancel(operation);
  assert.equal(await stock(plant),0);
  state=await report();
  assert.equal(state.stores.find(store=>store.id===bag).archived,false);
  assert.equal(state.balances.find(row=>row.harvest_id===h1&&row.store_id===silo).tonnes,10);
  assert.equal(await stock(bag),20);
  const sellTruck=(id,store,harvest,amount,reference)=>q(
   "select register_cometa_grain_batch($1,$2,$3,'sale',$4,null,'Comprador',$5)",
   [org,id,receiptDate,JSON.stringify([{source_id:store,harvest_id:harvest,tonnes:amount}]),reference]
  );
  const fixedTruck=randomUUID(),bagTruck=randomUUID();
  const bagHarvest=state.balances.find(row=>row.store_id===bag).harvest_id;
  await sellTruck(fixedTruck,silo,h1,4,'AA 111 AA');
  await sellTruck(bagTruck,bag,bagHarvest,6,'BB 222 BB');
  await sellTruck(bagTruck,bag,bagHarvest,6,'BB 222 BB');
  state=await report();
  assert.deepEqual(state.events.filter(event=>[fixedTruck,bagTruck].includes(event.operation_id)).map(event=>event.reference).sort(),['AA 111 AA','BB 222 BB']);
  assert.equal(state.balances.find(row=>row.harvest_id===h1&&row.store_id===silo).tonnes,6);
  assert.equal(await stock(bag),14);
  await assert.rejects(sellTruck(randomUUID(),bag,bagHarvest,15,'CC 333 CC'),/supera el saldo/);
  await cancel(bagTruck);
  assert.equal(await stock(bag),20);
  assert.equal((await report()).events.find(event=>event.operation_id===fixedTruck).voided_at,null);
  const truckMigration=await read('097_cometa_acopio_trucks.sql');
  await db.exec(truckMigration);
  await db.exec(truckMigration);
  const salePlateMigration=await read('098_cometa_require_acopio_sale_plate.sql');
  await db.exec(salePlateMigration);
  await db.exec(salePlateMigration);
  const createTruck=(source_id,harvest_id,tonnes,reference)=>({operation_id:randomUUID(),reference,sources:[{source_id,harvest_id,tonnes}]});
  const registerTrucks=(kind,trucks,destination=null,organization=org)=>q(
   'select register_cometa_grain_trucks($1,$2,$3,$4,$5,$6) as ids',
   [organization,receiptDate,kind,destination,'Comprador',JSON.stringify(trucks)]
  );
  const invalidBatch=[createTruck(silo,h1,1,'PRIMERO'),createTruck(bag,bagHarvest,21,'SIN SALDO')];
  await assert.rejects(registerTrucks('sale',invalidBatch),/supera el saldo/);
  assert.ok(!(await report()).events.some(event=>invalidBatch.some(truck=>truck.operation_id===event.operation_id)));
  const sales=[createTruck(silo,h1,1,'VENTA A'),createTruck(bag,bagHarvest,2,'VENTA B')];
  for(const [store,lot] of [[silo,h1],[bag,bagHarvest]]){
   const missing=randomUUID();
   await assert.rejects(sellTruck(missing,store,lot,1,' \t \n'),/patente/);
   assert.ok(!(await report()).events.some(event=>event.operation_id===missing));
  }
  await assert.rejects(registerTrucks('sale',[sales[0],{...sales[1],reference:''}]),/patente/);
  assert.ok(!(await report()).events.some(event=>event.operation_id===sales[0].operation_id));
  const saleIds=sales.map(truck=>truck.operation_id);
  assert.deepEqual((await registerTrucks('sale',sales))[0].ids,saleIds);
  assert.deepEqual((await registerTrucks('sale',sales))[0].ids,saleIds);
  assert.equal(await stock(bag),18);
  await assert.rejects(registerTrucks('sale',[sales[0],sales[0]]),/identificador distinto/);
  await assert.rejects(registerTrucks('sale',sales,null,other),/permisos/);
  const deliveries=[createTruck(silo,h1,1,''),createTruck(bag,bagHarvest,3,'ENTREGA B')];
  await registerTrucks('delivery',deliveries,plant);
  state=await report();
  assert.equal(await stock(plant),0,'Delivery remains pending until each truck is received');
  for(const truck of deliveries){
   const events=state.events.filter(event=>event.operation_id===truck.operation_id);
   assert.equal(events.length,1);
   assert.equal(events[0].kind,'delivery');
   assert.equal(events[0].delivery_plant_id,plant);
   assert.equal(events[0].reference,truck.reference);
  }
  await cancel(deliveries[1].operation_id);
  assert.equal(await stock(bag),18);
  assert.equal((await report()).events.find(event=>event.operation_id===deliveries[0].operation_id).voided_at,null);
  assert.deepEqual(await q('select id from cometa_movements'),[]);
 });

 await t.test('the first registration fixes future dates and individual destinations can be canceled safely',async()=>{
  const startDate='2026-02-12',legacyDate='2026-02-10',laterDate='2026-02-13',campaign='2026/27';
  const save=async(rows,day,crop='Maíz',id=randomUUID(),season='gruesa')=>{
   const total=rows.reduce((sum,row)=>sum+row.tonnes,0);
   await q('select register_cometa_harvest_with_season($1,$2,$3,$4,$5,$6,$7,$8,$9)',[org,id,day,field,campaign,crop,total,JSON.stringify(rows),season]);
   return id;
  };
  const destinations=[{kind:'deposit',store_id:silo,tonnes:8},{kind:'direct_sale',tonnes:2},dispatch(plant,4,'EE 555 EE')];
  const first=await save(destinations,startDate),olderDate=await save([{kind:'direct_sale',tonnes:3}],legacyDate);
  await q("update cometa_harvests set created_at='2026-02-12T12:00:00Z' where id=$1",[first]);
  await q("update cometa_harvests set created_at='2026-02-13T12:00:00Z' where id=$1",[olderDate]);
  const migration=await read('094_cometa_harvest_date_and_history_void.sql');
  await db.exec(migration);
  const laterRows=[{kind:'direct_sale',tonnes:1}],later=await save(laterRows,laterDate,'MAIZ');
  await save(laterRows,laterDate,'MAIZ',later);
  const wheat=await save(laterRows,laterDate,'Trigo',randomUUID(),'fina');
  let state=await report();
  const recordedDay=id=>state.harvests.find(harvest=>harvest.id===id).harvest_date;
  assert.equal(recordedDay(olderDate),legacyDate);
  assert.equal(recordedDay(later),startDate);
  assert.equal(recordedDay(wheat),laterDate);
  assert.equal(state.events.find(event=>event.harvest_id===later).event_date,startDate);

  const part=kind=>state.events.find(event=>event.harvest_id===first&&event.kind===kind&&!event.receipt_for_event_id);
  const cancelLine=(id,organization=org)=>q('select void_cometa_harvest_history_movement($1,$2)',[organization,id]);
  const stockFor=(state,store)=>state.balances.find(row=>row.harvest_id===first&&row.store_id===store)?.tonnes??0;
  const delivery=part('delivery'),direct=part('direct_sale'),deposit=part('deposit');
  await receive(delivery.id,3900,100,null,laterDate);
  await assert.rejects(cancelLine(direct.id,other),/permisos/);
  await cancelLine(direct.id);
  await cancelLine(direct.id);
  await save(destinations,startDate,'Maíz',first);
  state=await report();
  assert.equal(state.harvests.find(row=>row.id===first).tonnes,12);
  assert.equal(stockFor(state,silo),8);
  assert.equal(stockFor(state,plant),3.8);
  assert.ok(part('direct_sale').voided_at);
  assert.equal(part('delivery').voided_at,null);
  const receipt=state.events.find(event=>event.receipt_for_event_id===delivery.id);
  await assert.rejects(cancelLine(receipt.id),/No se encontro/);

  const sale=randomUUID();
  await q("select register_cometa_grain_batch($1,$2,$3,'sale',$4,null,'Comprador','')",[org,sale,laterDate,JSON.stringify([{source_id:plant,harvest_id:first,tonnes:1}])]);
  await assert.rejects(cancelLine(delivery.id),/salidas posteriores/);
  const exitEvent=(await report()).events.find(event=>event.operation_id===sale);
  await cancelLine(exitEvent.id);
  await cancelLine(delivery.id);
  state=await report();
  assert.equal(stockFor(state,plant),0);
  assert.equal(stockFor(state,silo),8);
  assert.ok(state.events.find(event=>event.id===receipt.id).voided_at);
  assert.equal(state.harvests.find(row=>row.id===first).tonnes,8);
  await cancelLine(deposit.id);
  await db.exec(migration);
  state=await report();
  assert.equal(stockFor(state,silo),0);
  assert.equal(state.harvests.find(row=>row.id===first).voided,true);
  assert.equal((await q("select count(*)::int as n from audit_logs where action='cometa_harvest_destination_voided' and operation_id=$1",[first]))[0].n,3);
  assert.deepEqual(await q('select id from cometa_movements'),[]);

  const requirePlate=await read('096_cometa_require_direct_sale_plate.sql');
  await db.exec(requirePlate);
  await db.exec(requirePlate);
  const trucks=[{kind:'direct_sale',tonnes:30,reference:'AA 123 BB'},{kind:'direct_sale',tonnes:30,reference:'AB 456 CD'}];
  for(const reference of [undefined,'',' \t \n ']){
   const rejected=randomUUID();
   await assert.rejects(save([trucks[0],{...trucks[1],reference}],laterDate,'Maíz',rejected),/patente/);
   assert.deepEqual(await q('select id from cometa_harvests where id=$1',[rejected]),[]);
  }
  const withPlates=await save(trucks,laterDate);
  await save(trucks,laterDate,'Maíz',withPlates);
  state=await report();
  assert.deepEqual(state.events.filter(event=>event.harvest_id===withPlates).map(event=>event.reference).sort(),['AA 123 BB','AB 456 CD']);
  assert.equal(await save(laterRows,laterDate,'MAIZ',later),later);
  await cancelLine(state.events.find(event=>event.harvest_id===later).id);
  assert.ok((await report()).harvests.find(harvest=>harvest.id===later).voided);
 });
});

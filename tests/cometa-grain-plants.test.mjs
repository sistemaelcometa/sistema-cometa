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
  await assert.rejects(send([...sources,{source_id:silo,harvest_id:differentCrop,tonnes:1}]),/un solo cultivo/);
  await assert.rejects(send([sources[0],{...sources[1],tonnes:20.001}]),/saldo disponible/);
  const pendingId=randomUUID();
  await send([sources[0]],pendingId);
  await cancel(pendingId);
  await send(sources,operation);
  await send(sources,operation);
  await assert.rejects(send([sources[0]],operation),/existe con otros datos/);
  const dispatched=await report();
  assert.equal(await stock(plant),0);
  assert.equal(await stock(bag),0);
  assert.ok(!dispatched.balances.some(row=>row.harvest_id===h1||row.harvest_id===h2));
  assert.equal(dispatched.stores.find(store=>store.id===bag).archived,true);
  assert.equal(dispatched.harvests.find(h=>h.id===h1).tonnes,10);
  const [secondPart,firstPart]=dispatched.events.filter(event=>event.operation_id===operation);
  await assert.rejects(receive(secondPart.id,29001,1000,null,date),/fecha de recepcion/);
  const weighed=await receive(secondPart.id,29001,null,null,receiptDate);
  assert.equal(weighed.event_id,firstPart.id);
  assert.equal(await stock(plant),0);
  const net=await receive(firstPart.id,29001,1000,weighed.updated_at,receiptDate);
  assert.deepEqual(await receive(secondPart.id,29001,1000,weighed.updated_at,receiptDate),net);
  await send(sources,operation);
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
  await cancel(operation);
  assert.equal(await stock(plant),0);
  state=await report();
  assert.equal(state.stores.find(store=>store.id===bag).archived,false);
  assert.equal(state.balances.find(row=>row.harvest_id===h1&&row.store_id===silo).tonnes,10);
  assert.equal(await stock(bag),20);
  assert.deepEqual(await q('select id from cometa_movements'),[]);
 });
});

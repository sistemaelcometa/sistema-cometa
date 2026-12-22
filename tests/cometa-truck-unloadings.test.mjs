import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {groupGrainEvents,isTruckEvent,loadedKilograms,parseKilograms} from '../lib/cometa-grain.ts';
const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
function fn(source,name){const start=source.indexOf('create or replace function '+name+'(');return source.slice(start,source.indexOf('$$;',source.indexOf('as $$',start))+3)}

test('truck weight entry handles Argentine thousands and preserves one truck across multiple sources',()=>{
 assert.equal(parseKilograms('30.000'),30000);assert.equal(parseKilograms('29000'),29000);assert.equal(parseKilograms('0'),0);
 for(const input of ['', '-1','29,5','29.5','NaN','Infinity','1e3','1.00','100000000000000'])assert.equal(parseKilograms(input),null);
 const events=[{id:'a',operation_id:'truck',tonnes:10.001,kind:'sale',request:{batch_exit:true}},{id:'b',operation_id:'truck',tonnes:19.999,kind:'sale',request:{batch_exit:true}}];
 const group=groupGrainEvents(events)[0];assert.equal(loadedKilograms(group.events),30000);assert.ok(group.events.every(event=>isTruckEvent(event)));
 assert.equal(isTruckEvent({kind:'sale',request:{stock_clear:true}}),false);assert.equal(isTruckEvent({kind:'transfer'}),false);assert.equal(isTruckEvent({kind:'direct_sale'}),true);
 assert.equal(isTruckEvent({kind:'sale'},{kind:'plant'}),false);
 assert.equal(isTruckEvent({kind:'sale'},{kind:'silo'}),true);
 assert.equal(isTruckEvent({kind:'delivery'},{kind:'plant'}),true);
});

test('unloading is independent of stock and cash; one weighing per truck, separate direct-sale trucks, safe retries, correction and role enforcement',async()=>{
 const db=new PGlite(),org=randomUUID(),other=randomUUID(),actor=randomUUID();
 const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
 try{
  const schema=await read('supabase/migrations/001_initial_rentals_schema.sql');
  await db.exec("create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid;$$;grant usage on schema auth to authenticated;create schema storage;create table storage.objects(bucket_id text,name text);");
  await db.exec(schema.match(/create type \w+ as enum \([\s\S]*?\);/g).join('\n'));
  await db.exec(schema.match(/create table \w+ \([\s\S]*?\r?\n\);/g).join('\n'));
  for(const name of ['is_org_member','has_org_role'])await db.exec(fn(schema,name));
  await q("select set_config('test.actor',$1,false)",[actor]);
  await q('insert into auth.users values($1)',[actor]);await q("insert into profiles(id,email) values($1,'test@local')",[actor]);
  await q("insert into organizations(id,name,slug) values($1,'Campo','campo'),($2,'Otro','otro')",[org,other]);
  await q("insert into organization_members(organization_id,user_id,role,status) values($1,$2,'owner','active')",[org,actor]);
  for(const path of ['074_cometa_agricultural_movements.sql','078_cometa_harvest_and_grain.sql','079_cometa_harvest_seasons_and_fields.sql','080_cometa_field_hectares_and_yield.sql','081_cometa_multi_source_extractions.sql','083_cometa_clear_stock.sql','084_cometa_bag_numbers.sql','085_cometa_archive_empty_bags.sql','086_cometa_delete_empty_bags.sql'])await db.exec(await read('supabase/migrations/'+path));
  const migration=await read('supabase/migrations/088_cometa_truck_unloadings.sql');await db.exec(migration);await db.exec(migration);
  const field=(await q("select save_cometa_field($1,'Lote',25) as id",[org]))[0].id;
  const stores=await q('select id from cometa_grain_stores where organization_id=$1 order by id',[org]),a=stores[0].id,b=stores[1].id,dest=stores[2].id;
  const harvest=async(allocations,total)=>{const id=randomUUID();await q("select register_cometa_harvest_with_season($1,$2,'2026-11-01',$3,'2026/27','Maíz',$4,$5,'gruesa')",[org,id,field,total,JSON.stringify(allocations)]);return id};
  const h1=await harvest([{kind:'deposit',store_id:a,tonnes:50}],50),h2=await harvest([{kind:'deposit',store_id:b,tonnes:60}],60);
  const direct=await harvest([{kind:'direct_sale',tonnes:30,reference:'Directo 1'},{kind:'direct_sale',tonnes:30,reference:'Directo 2'}],60);
  const truck=randomUUID();await q("select register_cometa_grain_batch($1,$2,'2026-11-02','sale',$3,null,'Puerto','Camión 30 t')",[org,truck,JSON.stringify([{source_id:a,harvest_id:h1,tonnes:10},{source_id:b,harvest_id:h2,tonnes:20}])]);
  const report=async()=>(await q('select get_cometa_grain($1) as data',[org]))[0].data;
  const save=async(id,kg,expected=null,organization=org)=>(await q('select * from save_cometa_grain_unloading($1,$2,$3,$4)',[organization,id,kg,expected]))[0];
  const physical=async()=>Promise.all(['cometa_grain_events','cometa_harvests','cometa_grain_stores','cometa_movements'].map(table=>q('select * from '+table+' order by id')));
  const before=await report(),beforePhysical=await physical(),parts=before.events.filter(e=>e.operation_id===truck),directs=before.events.filter(e=>e.operation_id===direct);
  const saved=await save(parts[0].id,29000);assert.equal(Number(saved.unloaded_kg),29000);
  const secondOrigin=await save(parts[1].id,29000);assert.equal(secondOrigin.event_id,saved.event_id);
  assert.equal((await q('select count(*)::int as n from cometa_grain_unloadings'))[0].n,1);
  assert.equal((await q("select count(*)::int as n from audit_logs where action='cometa_grain_unloading_saved'"))[0].n,1);
  let after=await report();assert.ok(after.events.filter(e=>e.operation_id===truck).every(e=>Number(e.unloaded_kg)===29000));
  assert.deepEqual(after.balances,before.balances);assert.deepEqual(await physical(),beforePhysical);
  await assert.rejects(save(parts[0].id,28000),/cambio en otra pantalla/);
  await save(parts[0].id,28500,29000);await assert.rejects(save(parts[1].id,27000,29000),/cambio en otra pantalla/);
  await save(parts[0].id,31000,28500); // A destination scale can report more; preserve the signed difference.
  await save(directs[0].id,29000);await save(directs[1].id,28000);
  after=await report();assert.equal(Number(after.events.find(e=>e.id===directs[0].id).unloaded_kg),29000);assert.equal(Number(after.events.find(e=>e.id===directs[1].id).unloaded_kg),28000);
  await save(directs[1].id,0,28000);assert.equal(Number((await report()).events.find(e=>e.id===directs[1].id).unloaded_kg),0);
  for(const amount of [null,-1,29.5,'NaN','Infinity',1e14])await assert.rejects(save(parts[0].id,amount,31000),/kilogramos/);
  assert.deepEqual((await report()).balances,before.balances);assert.deepEqual(await physical(),beforePhysical);
  const deposit=before.events.find(e=>e.kind==='deposit');await assert.rejects(save(deposit.id,1),/solo se registra/);await assert.rejects(save(randomUUID(),1),/solo se registra/);await assert.rejects(save(parts[0].id,1,null,other),/permisos/);
  // Neither transfers nor stock liquidation are truck deliveries.
  const transfer=randomUUID();await q("select register_cometa_grain_batch($1,$2,'2026-11-03','transfer',$3,$4,'Traslado','')",[org,transfer,JSON.stringify([{source_id:a,harvest_id:h1,tonnes:1}]),dest]);
  const transferEvent=(await report()).events.find(e=>e.operation_id===transfer);await assert.rejects(save(transferEvent.id,1000),/solo se registra/);
  const clear=randomUUID();await q("select clear_cometa_grain_store($1,$2,$3,'2026-11-04',$4,'Remanente')",[org,clear,dest,JSON.stringify([{harvest_id:h1,tonnes:1}])]);
  const clearEvent=(await report()).events.find(e=>e.operation_id===clear);await assert.rejects(save(clearEvent.id,1000),/solo se registra/);
  await q('select void_cometa_grain_operation($1,$2)',[org,direct]);await assert.rejects(save(directs[0].id,1,29000),/solo se registra/);
  assert.equal(Number((await report()).events.find(e=>e.id===directs[0].id).unloaded_kg),29000);
  // A second organization cannot be read or mutated even with a known event id.
  const foreignField=randomUUID(),foreignHarvest=randomUUID(),foreignEvent=randomUUID();
  await q("insert into cometa_fields(id,organization_id,name) values($1,$2,'Ajeno')",[foreignField,other]);
  await q("insert into cometa_harvests(id,organization_id,field_id,harvest_date,campaign,crop,tonnes,request) values($1,$2,$3,'2026-11-01','2026/27','Soja',1,'{}')",[foreignHarvest,other,foreignField]);
  await q("insert into cometa_grain_events(id,operation_id,organization_id,harvest_id,event_date,kind,tonnes) values($1,$2,$3,$2,'2026-11-01','direct_sale',1)",[foreignEvent,foreignHarvest,other]);
  await q('insert into cometa_grain_unloadings(event_id,organization_id,unloaded_kg) values($1,$2,900)',[foreignEvent,other]);await assert.rejects(save(foreignEvent,1),/solo se registra/);
  const stored=await q('select * from cometa_grain_unloadings order by event_id');await db.exec(migration);assert.deepEqual(await q('select * from cometa_grain_unloadings order by event_id'),stored);

  const shrinkageMigration=await read('supabase/migrations/090_cometa_truck_shrinkage.sql');
  await db.exec(shrinkageMigration);
  const withShrinkage=async(id,unloaded,shrinkage,expectedUnloaded,expectedShrinkage)=>(await q(
   'select * from save_cometa_grain_unloading($1,$2,$3,$4,$5,$6)',[org,id,unloaded,expectedUnloaded,shrinkage,expectedShrinkage]
  ))[0];
  const previousTruck=(await report()).events.find(e=>e.id===parts[0].id);
  assert.equal(Number(previousTruck.unloaded_kg),31000);
  assert.equal(previousTruck.shrinkage_kg,null);
  await save(parts[0].id,20000,31000);
  const beforeShrinkage=await report(),beforeShrinkagePhysical=await physical();
  const received=await withShrinkage(parts[1].id,20000,2000,20000,null);
  assert.equal(received.event_id,saved.event_id);
  assert.equal(Number(received.unloaded_kg)-Number(received.shrinkage_kg),18000);
  const auditCount=await q("select count(*)::int as n from audit_logs where action='cometa_grain_unloading_saved'");
  assert.deepEqual(await withShrinkage(parts[0].id,20000,2000,20000,null),received);
  assert.deepEqual(await q("select count(*)::int as n from audit_logs where action='cometa_grain_unloading_saved'"),auditCount);
  await assert.rejects(withShrinkage(parts[0].id,20000,1500,20000,null),/cambio en otra pantalla/);
  await assert.rejects(save(parts[0].id,20000,20000),/cambio en otra pantalla/);
  for(const invalid of [-1,20001,2000.5,'NaN','Infinity','-Infinity']){
   await assert.rejects(withShrinkage(parts[0].id,20000,invalid,20000,2000),/merma/);
  }
  const withoutDiscount=await withShrinkage(parts[0].id,20000,0,20000,2000);
  assert.equal(Number(withoutDiscount.shrinkage_kg),0);
  const pending=await withShrinkage(parts[0].id,20000,null,20000,0);
  assert.equal(pending.shrinkage_kg,null);
  await withShrinkage(parts[0].id,20000,2000,20000,null);
  const afterShrinkage=await report();
  assert.ok(afterShrinkage.events.filter(event=>event.operation_id===truck).every(event=>Number(event.shrinkage_kg)===2000));
  assert.equal(afterShrinkage.events.find(event=>event.id===directs[0].id).shrinkage_kg,null);
  assert.deepEqual(afterShrinkage.balances,beforeShrinkage.balances);
  assert.deepEqual(await physical(),beforeShrinkagePhysical);
  await db.exec(shrinkageMigration);
  assert.deepEqual(await report(),afterShrinkage);
  await q("update organization_members set role='viewer' where organization_id=$1",[org]);await assert.rejects(save(parts[0].id,29000,31000),/permisos/);await report();
  await assert.rejects(withShrinkage(parts[0].id,20000,0,20000,2000),/permisos/);
  await db.exec('set role authenticated');assert.equal((await q('select count(*)::int as n from cometa_grain_unloadings where organization_id=$1',[other]))[0].n,0);
  await assert.rejects(q('update cometa_grain_unloadings set unloaded_kg=1'),/permission denied/);await assert.rejects(q('delete from cometa_grain_unloadings'),/permission denied/);await db.exec('reset role');
  assert.equal((await q('select count(*)::int as n from cometa_movements'))[0].n,0);
 }finally{await db.close()}
});

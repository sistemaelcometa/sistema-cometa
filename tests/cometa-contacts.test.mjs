import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {contactsForMovement} from '../lib/cometa-contacts.ts';
const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
function fn(source,name){const start=source.indexOf('create or replace function '+name+'(');return source.slice(start,source.indexOf('$$;',source.indexOf('as $$',start))+3)}

test('cash suggestions share dual-role contacts and distinguish buyers from suppliers',()=>{
 const contacts=[{id:'s',party_role:'supplier'},{id:'b',party_role:'buyer'},{id:'both',party_role:'both'}];
 assert.deepEqual(contactsForMovement(contacts,'expense').map(row=>row.id),['s','both']);
 assert.deepEqual(contactsForMovement(contacts,'income').map(row=>row.id),['b','both']);
 assert.equal(contacts.length,3);
});

async function cashDatabase(t){
 const db=new PGlite(),org=randomUUID(),other=randomUUID(),actor=randomUUID();
 t.after(()=>db.close());
 const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
 const schema=await read('supabase/migrations/001_initial_rentals_schema.sql');
 await db.exec("create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid;$$;grant usage on schema auth to authenticated;create schema storage;create table storage.objects(bucket_id text,name text);");
 await db.exec(schema.match(/create type \w+ as enum \([\s\S]*?\);/g).join('\n'));
 await db.exec(schema.match(/create table \w+ \([\s\S]*?\r?\n\);/g).join('\n'));
 for(const name of ['is_org_member','has_org_role'])await db.exec(fn(schema,name));
 await q("select set_config('test.actor',$1,false)",[actor]);
 await q('insert into auth.users values($1)',[actor]);await q("insert into profiles(id,email) values($1,'test@local')",[actor]);
 await q("insert into organizations(id,name,slug) values($1,'Campo','campo'),($2,'Otro','otro')",[org,other]);
 await q("insert into organization_members(organization_id,user_id,role,status) values($1,$2,'owner','active')",[org,actor]);
 return {db,org,other,actor,q};
}

test('contacts migrate existing suppliers, share one identity, enforce roles and preserve historical cash',async t=>{
 const {db,org,other,q}=await cashDatabase(t);
 await db.exec(await read('supabase/migrations/074_cometa_agricultural_movements.sql'));
 await db.exec(await read('supabase/migrations/077_cometa_suppliers.sql'));
 const legacy=(await q("select * from save_cometa_supplier($1,'Deliar','30-123','555')",[org]))[0];
 const category=(await q("select id from cometa_categories where organization_id=$1 and name='Insumos'",[org]))[0].id;
 const movement=(await q("select * from register_cometa_movement($1,'expense','2026-11-05',$2,123.45,'ARS','Semillas','Deliar',null,null,null,null,$3)",[org,category,randomUUID()]))[0];
 const migration=await read('supabase/migrations/082_cometa_contacts.sql');await db.exec(migration);await db.exec(migration);
 const migrated=(await q('select * from cometa_suppliers where id=$1',[legacy.id]))[0];
 assert.equal(migrated.party_role,'supplier');assert.equal(migrated.name,legacy.name);assert.equal(migrated.tax_id,legacy.tax_id);
 const save=async({name='Deliar',role='both',id=null,organization=org,tax='',details=''}={})=>(await q('select * from save_cometa_contact($1,$2,$3,$4,$5,$6)',[organization,name,tax,details,role,id]))[0];
 const both=await save({id:legacy.id});assert.equal(both.id,legacy.id);assert.equal(both.party_role,'both');
 await db.exec(migration);assert.equal((await q('select party_role from cometa_suppliers where id=$1',[both.id]))[0].party_role,'both');
 await assert.rejects(save({name:'  DELIAR  ',role:'buyer'}),/Ya existe un contacto/);
 const buyer=await save({name:'  Acopio   Centro ',role:'buyer'});assert.equal(buyer.name,'Acopio Centro');
 await assert.rejects(save({name:'acopio centro',role:'supplier'}),/Ya existe/);
 for(const role of ['bad','',null])await assert.rejects(q('select save_cometa_contact($1,$2,$3,$4,$5)',[org,'Invalido','','',role]),/proveedor, comprador/);
 for(const name of ['',null,'a'.repeat(201)])await assert.rejects(save({name}),/nombre/);
 await assert.rejects(save({tax:'1'.repeat(31)}),/CUIT/);await assert.rejects(save({details:'a'.repeat(201)}),/contacto/);
 const foreign=randomUUID();await q("insert into cometa_suppliers(id,organization_id,name,party_role) values($1,$2,'Ajeno','buyer')",[foreign,other]);
 await assert.rejects(save({organization:other}),/permisos/);await assert.rejects(save({id:foreign}),/disponible/);
 // Old clients remain compatible and cannot silently reset a contact's role.
 await q("select save_cometa_supplier($1,'Deliar actualizado','','',$2)",[org,both.id]);
 assert.equal((await q('select party_role from cometa_suppliers where id=$1',[both.id]))[0].party_role,'both');
 await q('select archive_cometa_supplier($1,$2)',[org,both.id]);
 await assert.rejects(save({id:both.id}),/disponible/);
 const historical=(await q('select * from cometa_movements where id=$1',[movement.id]))[0];
 assert.equal(historical.counterparty,'Deliar');assert.equal(Number(historical.amount),123.45);assert.equal(historical.status,'valid');
 assert.equal((await q('select count(*)::int as n from cometa_movements'))[0].n,1);
 await q("update organization_members set role='viewer' where organization_id=$1",[org]);
 await assert.rejects(save({name:'No permitido'}),/permisos/);
 await db.exec('set role authenticated');
 assert.equal((await q('select count(*)::int as n from cometa_suppliers where organization_id=$1',[other]))[0].n,0);
 await assert.rejects(q("update cometa_suppliers set party_role='both' where id=$1",[buyer.id]),/permission denied/);
 await assert.rejects(q('select save_cometa_contact($1,$2)',[org,'Viewer']),/permisos/);
});

test('cash history binds contacts by id, recovers unambiguous names and permits linking old rows safely',async t=>{
 const {db,org,other,actor,q}=await cashDatabase(t);
 for(const file of ['074_cometa_agricultural_movements.sql','075_cometa_receipt_archives.sql','077_cometa_suppliers.sql','082_cometa_contacts.sql']){
  await db.exec(await read('supabase/migrations/'+file));
 }
 async function add(name){
  return (await q("select * from save_cometa_contact($1,$2,'','','both')",[org,name]))[0].id;
 }
 const contact=await add('Deliar Campo'),archived=await add('Nombre repetido'),offered=await add('Otro contacto');
 await q('select archive_cometa_supplier($1,$2)',[org,archived]);
 const duplicate=await add('Nombre repetido');
 const foreign=(await q("insert into cometa_suppliers(organization_id,name,party_role) values($1,'Deliar Campo','both') returning id",[other]))[0].id;
 const categories=await q("select * from cometa_categories where organization_id=$1",[org]);
 async function register({contactId=null,party=null,kind='expense',currency='ARS',operation=randomUUID(),legacy=false,concept='Semillas',date='2026-02-03'}={}){
  const category=categories.find(row=>row.kind===kind).id;
  const args=[org,kind,date,category,123.45,currency,concept,party,'A-001',null,null,null,operation];
  if(!legacy)args.push(contactId);
  const rpc=legacy?'register_cometa_movement':'register_cometa_movement_with_contact';
  return (await q('select * from '+rpc+'('+args.map((_,index)=>'$'+(index+1)).join(',')+')',args))[0];
 }
 const previousArgs={party:'  DELIAR   Campo ',legacy:true,operation:randomUUID()};
 const prior=await register(previousArgs);
 const ambiguous=await register({party:'Nombre repetido',legacy:true});
 const noMatch=await register({party:'Texto sin coincidencia',legacy:true});
 const migration=await read('supabase/migrations/093_cometa_cash_contact_history.sql');
 await db.exec(migration);
 const legacyRetry=await register(previousArgs);
 assert.equal(legacyRetry.id,prior.id);
 assert.equal(legacyRetry.contact_id,contact);
 assert.equal(legacyRetry.receipt_number,prior.receipt_number);
 async function history(id){
  return q('select m.id,m.counterparty,m.kind,m.status,m.currency,m.amount,c.name as category from cometa_movements m join cometa_categories c on c.id=m.category_id where m.organization_id=$1 and m.contact_id=$2 order by m.movement_date desc,m.created_at desc,m.id',[org,id]);
 }
 assert.deepEqual((await history(contact)).map(row=>row.id),[prior.id]);
 assert.deepEqual(await history(duplicate),[]);
 assert.deepEqual(await history(archived),[]);
 const incomeArgs={contactId:contact,party:'Deliar Campo',kind:'income',currency:'USD',operation:randomUUID(),date:'2026-02-04'};
 const income=await register(incomeArgs);
 assert.equal((await register(incomeArgs)).id,income.id);
 await assert.rejects(register({...incomeArgs,contactId:offered}),/operacion/);
 await assert.rejects(register({contactId:foreign}),/contacto ya no esta disponible/);
 await assert.rejects(register({contactId:archived}),/contacto ya no esta disponible/);
 await q("select save_cometa_contact($1,'Empresa nueva','','','both',$2)",[org,contact]);
 assert.equal((await register(incomeArgs)).contact_id,contact);
 const newer=await register({party:'empresa nueva',legacy:true,date:'2026-02-05'});
 assert.equal(newer.contact_id,contact);
 await q("select void_cometa_movement($1,$2)",[org,income.id]);
 const link=(move,person)=>q("select link_cometa_movement_contact($1,$2,$3)",[org,move,person]);
 await assert.rejects(link(noMatch.id,foreign),/contacto ya no esta disponible/);
 await link(noMatch.id,contact);
 await link(noMatch.id,contact);
 await assert.rejects(link(noMatch.id,offered),/ya tiene un contacto/);
 await db.exec(migration);
 const rows=await history(contact);
 assert.deepEqual(new Set(rows.map(row=>row.id)),new Set([prior.id,noMatch.id,income.id,newer.id]));
 assert.equal(rows[0].id,newer.id);
 assert.equal(rows.find(row=>row.id===noMatch.id).counterparty,'Texto sin coincidencia');
 assert.equal(rows.find(row=>row.id===income.id).status,'voided');
 assert.equal(rows.find(row=>row.id===income.id).currency,'USD');
 assert.ok(rows.every(row=>Number(row.amount)===123.45&&row.category));
 assert.equal((await q("select contact_id from cometa_movements where id=$1",[ambiguous.id]))[0].contact_id,null);
 assert.equal((await q("select count(*)::int as n from audit_logs where action='cometa_movement_contact_linked'"))[0].n,1);
 const report=(await q("select get_cometa_report($1) as report",[org]))[0].report;
 assert.equal(report.total,4);
 assert.ok(!report.rows.some(row=>row.id===income.id));
 assert.equal(report.rows.find(row=>row.id===prior.id).contact_id,contact);
 await q("update organization_members set role='viewer' where organization_id=$1 and user_id=$2",[org,actor]);
 await db.exec('set role authenticated');
 assert.equal((await history(contact)).length,4);
 await assert.rejects(link(ambiguous.id,contact),/permisos/);
 await db.exec('reset role');
 await q("select set_config('test.actor','',false)");
 await db.exec('set role authenticated');
 assert.deepEqual(await history(contact),[]);
 await assert.rejects(link(ambiguous.id,contact),/permisos/);
});

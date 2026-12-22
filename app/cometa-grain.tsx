"use client";
import * as React from "react";
import {CometaExtraction} from "./cometa-extraction";
import {CometaClearStock} from "./cometa-clear-stock";
import {CometaDeleteBag} from "./cometa-delete-bag";
import {CometaStorage} from "./cometa-storage";
import {CometaGrainHistory} from "./cometa-grain-history";
import {CometaHarvestHistory} from "./cometa-harvest-history";
import {CometaGrainUnloading} from "./cometa-grain-unloading";
import {CometaFieldManager} from "./cometa-field-manager";
import {CometaContactInput} from "./cometa-contact-input";
import {supabase} from "@/lib/supabase/client";
import {realtimeChannelName} from "@/lib/realtime-channel";
import {argentinaDay} from "@/lib/argentina-day";
import {emptyGrain,availableGrainStores,parseTonnes,tonnes,storeOptionLabel,storeStockDescription,bagNumberLabel,grainLocationKey,hectaresLabel,yieldLabel,harvestCropTotals,harvestLotKey,harvestLotTotals,storageCropTotals} from "@/lib/cometa-grain";
import type {GrainData,GrainStore,GrainField,GrainEvent,Harvest} from "@/lib/cometa-grain";
import {contactsForMovement} from "@/lib/cometa-contacts";
import type {CometaContact} from "@/lib/cometa-contacts";

const message=(error:unknown)=>(error as {message?:string})?.message||'No se pudo guardar. Podés reintentar.';
type Load={key:string;tonnes:string;reference:string};
type Split={key:string;kind:GrainStore['kind']|'direct_sale';store_id:string;recipient:string;loads:Load[]};
const newLoad=():Load=>({key:crypto.randomUUID(),tonnes:'',reference:''});
const split=(previous?:Split):Split=>({key:crypto.randomUUID(),kind:previous?.kind||'silo',store_id:previous?.store_id||'',recipient:previous?.recipient||'',loads:[newLoad()]});
const usesTrucks=(kind:Split['kind'])=>kind==='direct_sale'||kind==='plant';
const harvestAllocationLimit=100;
const harvestCrops=['Maíz','Soja','Trigo'];

function seasonForCrop(crop:string){
 const key=crop.trim().toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
 if(key==='trigo')return 'fina';
 return key==='maiz'||key==='soja'?'gruesa':'';
}


export function CometaGrain({organization,canWrite,view,contacts=[],contactError=""}:{organization:string;canWrite:boolean;view:'harvest'|'storage';contacts?:CometaContact[];contactError?:string}){
 const [data,setData]=React.useState<GrainData>(emptyGrain),[loading,setLoading]=React.useState(true),[error,setError]=React.useState(''),[version,setVersion]=React.useState(0);
 const [form,setForm]=React.useState<'harvest'|'field'|'store'|null>(null),[editing,setEditing]=React.useState<GrainStore|GrainField|null>(null),[voiding,setVoiding]=React.useState<string|null>(null),[busy,setBusy]=React.useState(false);
 const [storageTab,setStorageTab]=React.useState<'stock'|'history'>('stock');
 const [history,setHistory]=React.useState({filter:'',page:1});
 const [extracting,setExtracting]=React.useState<'move'|GrainStore|null>(null);
 const [storeStart,setStoreStart]=React.useState<GrainStore['kind']>();
 const [clearing,setClearing]=React.useState(false);
 const [removingBag,setRemovingBag]=React.useState<GrainStore|null>(null);
 const [bagLocationFilter,setBagLocationFilter]=React.useState('');
 const collapsedGroupsKey='cometa:collapsed-storage:'+organization;
 const [collapsedGroups,setCollapsedGroups]=React.useState<GrainStore['kind'][]>(()=>{
  if(view!=='storage'||typeof window==='undefined')return [];
  try{
   const saved=window.sessionStorage.getItem(collapsedGroupsKey)?.split(',')??[];
   return saved.filter(group=>group==='silo'||group==='bag'||group==='plant');
  }catch{return []}
 });
 const [showFields,setShowFields]=React.useState(false);
 const [campaignFilter,setCampaignFilter]=React.useState<string|null>(null);
 const [harvestStart,setHarvestStart]=React.useState<Harvest|null>(null);
 const [lotHistory,setLotHistory]=React.useState<Harvest|null>(null);
 const [unloading,setUnloading]=React.useState<GrainEvent[]|null>(null);
 const fields=data.fields.filter(row=>!row.deleted_at);
 const working=React.useRef(false);
 React.useEffect(()=>{
  let cancelled=false;setLoading(true);setError('');
  Promise.resolve(supabase?.rpc('get_cometa_grain',{target_organization_id:organization})).then(result=>{if(cancelled)return;if(!result||result.error)throw result?.error||new Error('Sin conexión.');setData(result.data as GrainData)}).catch(err=>{if(!cancelled)setError(message(err))}).finally(()=>{if(!cancelled)setLoading(false)});
  return()=>{cancelled=true};
 },[organization,version]);
 React.useEffect(()=>{
  if(!supabase)return;
  const channel=supabase.channel(realtimeChannelName('grain-unloadings:'+organization)).on('postgres_changes',{event:'*',schema:'public',table:'cometa_grain_unloadings',filter:'organization_id=eq.'+organization},()=>setVersion(value=>value+1)).subscribe();
  return()=>{void supabase!.removeChannel(channel)};
 },[organization]);
 function open(kind:typeof form,item:GrainStore|GrainField|null=null,initialStoreKind?:GrainStore['kind']){setStoreStart(initialStoreKind);setEditing(item);setForm(kind)}
 function openHarvest(harvest:Harvest|null=null){setHarvestStart(harvest);open('harvest')}
 function toggleStorageGroup(kind:GrainStore['kind']){
  const next=collapsedGroups.includes(kind)?collapsedGroups.filter(group=>group!==kind):[...collapsedGroups,kind];
  setCollapsedGroups(next);
  try{window.sessionStorage.setItem(collapsedGroupsKey,next.join(','))}catch{/* El plegado funciona durante la visita si el almacenamiento está bloqueado. */}
 }
 function saved(){
  setForm(null);
  setVersion(value=>value+1);
 }
 async function voidOperation(){
  if(!supabase||!voiding||working.current)return;working.current=true;setBusy(true);setError('');
  try{const result=await supabase.rpc('void_cometa_grain_operation',{target_organization_id:organization,target_operation_id:voiding});if(result.error)throw result.error;setVoiding(null);setVersion(value=>value+1)}catch(err){setError(message(err))}finally{working.current=false;setBusy(false)}
 }
 const currentYear=Number(argentinaDay().slice(0,4));
 const campaignOptions=Array.from(new Set([currentYear+'/'+String(currentYear+1).slice(-2),...data.harvests.map(row=>row.campaign)])).sort().reverse();
 const latestCampaign=data.harvests.filter(row=>!row.voided).map(row=>row.campaign).sort((a,b)=>b.localeCompare(a,'es',{numeric:true}))[0]||'';
 const selectedCampaign=campaignFilter??latestCampaign;
 const visibleHarvests=data.harvests.filter(row=>!selectedCampaign||row.campaign===selectedCampaign);
 const cropTotals=harvestCropTotals({...data,harvests:visibleHarvests}),
  localStores=new Set(data.stores.filter(store=>store.kind!=='plant').map(store=>store.id)),
  stock=data.balances.reduce((sum,row)=>localStores.has(row.store_id)?sum+Number(row.tonnes):sum,0);
 const storageTotals=storageCropTotals(data);
 const showStorage=view==='storage'&&storageTab==='stock';
 return <div className="page-stack cometa-grain">
  {view==='storage'&&<nav className="segmented-control cometa-acopio-tabs" aria-label="Vistas de Acopio">
   <button type="button" className={showStorage?'active':''} aria-pressed={showStorage} onClick={()=>setStorageTab('stock')}>Acopio</button>
   <button type="button" className={showStorage?'':'active'} aria-pressed={!showStorage} onClick={()=>setStorageTab('history')}>Historial de grano</button>
  </nav>}
  {(view==='harvest'||showStorage)&&<section className="panel"><div className="section-title"><h3>{view==='harvest'?'Cosecha':'Acopio'}</h3>{canWrite&&<div className="inline-actions">{view==='harvest'?<><button className="secondary-button" disabled={loading} onClick={()=>setShowFields(true)}>Lotes</button><button className="primary-button" disabled={loading||!!error||!fields.length} onClick={()=>openHarvest()}>Registrar cosecha</button></>:<><button className="secondary-button" onClick={()=>open('store')}>Agregar silo / silo bolsa</button><button className="primary-button" disabled={loading||!!error||stock<=0} onClick={()=>setExtracting('move')}>Mover mercadería</button><button className="secondary-button" disabled={loading||!!error||stock<=0} onClick={()=>setClearing(true)}>Liquidar stock</button></>}</div>}</div>
   {view==='harvest'&&<div className="cometa-harvest-filter"><label className="field">Campaña<select aria-label="Filtrar por campaña" value={selectedCampaign} onChange={event=>setCampaignFilter(event.target.value)}><option value="">Todas las campañas</option>{campaignOptions.map(value=><option key={value} value={value}>{value}</option>)}</select></label></div>}
   {view==='storage'?<div className="cometa-harvest-crops cometa-storage-crops">{storageTotals.map(crop=><article className={"cometa-harvest-crop crop-"+crop.key} aria-label={"Almacenado de "+crop.name} key={crop.key}><h4>{crop.name}</h4><div className="cometa-storage-crop-total"><span>Almacenado</span><strong>{tonnes(crop.stored)}</strong></div><div className="cometa-crop-figures"><div><span>En silos fijos</span><strong>{tonnes(crop.fixed)}</strong></div><div><span>En silos bolsa</span><strong>{tonnes(crop.bags)}</strong></div><div><span>En plantas</span><strong>{tonnes(crop.plants)}</strong></div></div></article>)}</div>:<div className="cometa-harvest-crops cometa-harvest-only">{cropTotals.map(crop=><article className={"cometa-harvest-crop crop-"+crop.key} aria-label={"Resumen de "+crop.name} key={crop.key}><h4>{crop.name}</h4><div className="cometa-crop-figures"><div><span>Cosechado</span><strong>{tonnes(crop.harvested)}</strong></div></div></article>)}</div>}
   {view==='storage'&&<small>Toneladas con hasta 3 decimales, sin separador de miles (ej.: 1250,500). Los cobros se cargan en Caja.</small>}
  </section>}
  {error&&<p className="warning-box" role="alert">{error} <button className="small-button" onClick={()=>setVersion(value=>value+1)}>Reintentar</button></p>}
  {loading&&<p role="status">Cargando cosechas y existencias...</p>}
  {!loading&&!error&&view==='harvest'&&<>
   {!fields.length&&<p className="empty-state">Agregá un lote desde el botón Lotes para comenzar.</p>}
   <HarvestLotSummary harvests={visibleHarvests} fields={fields} campaign={selectedCampaign} canWrite={canWrite} onAdd={openHarvest} onHistory={setLotHistory}/>
  </>}
  {!loading&&!error&&showStorage&&<CometaStorage data={data} canWrite={canWrite} bagLocation={bagLocationFilter} onBagLocationChange={setBagLocationFilter} onEdit={store=>open('store',store)} onRemove={setRemovingBag} onAddPlant={()=>open('store',null,'plant')} onSellFromPlant={setExtracting} collapsedGroups={collapsedGroups} onToggleGroup={toggleStorageGroup}/>}
  {!loading&&!error&&view==='storage'&&storageTab==='history'&&<CometaGrainHistory data={data} canWrite={canWrite}
   filter={history.filter} page={history.page} onFilter={filter=>setHistory({filter,page:1})}
   onPageChange={page=>setHistory(current=>({...current,page}))} onVoid={id=>{setError('');setVoiding(id)}} onUnload={setUnloading}/>}
  {lotHistory&&<CometaHarvestHistory data={data} lot={lotHistory} organization={organization} canWrite={canWrite}
   onClose={()=>setLotHistory(null)} onChanged={()=>setVersion(value=>value+1)}/>}
  {unloading&&<CometaGrainUnloading organization={organization} events={unloading} plantName={data.stores.find(store=>store.id===unloading[0].delivery_plant_id)?.name} onClose={()=>setUnloading(null)} onSaved={weights=>{const ids=new Set(unloading.map(row=>row.id));setData(current=>({...current,events:current.events.map(row=>ids.has(row.id)?{...row,...weights}:row)}));setUnloading(null);setVersion(value=>value+1)}}/>}
  {extracting&&<CometaExtraction sourcePlant={extracting==='move'?undefined:extracting} organization={organization} data={data} contacts={contacts} contactError={contactError} onStockRefresh={setData} onClose={()=>setExtracting(null)} onSaved={()=>{setExtracting(null);setVersion(value=>value+1)}}/>}
  {clearing&&<CometaClearStock organization={organization} data={data} onClose={()=>{setClearing(false);setVersion(value=>value+1)}} onSaved={()=>{setClearing(false);setVersion(value=>value+1)}} onReload={()=>setVersion(value=>value+1)}/>}
  {removingBag&&<CometaDeleteBag organization={organization} store={removingBag} onClose={()=>{setRemovingBag(null);setVersion(value=>value+1)}} onSaved={()=>{setRemovingBag(null);setVersion(value=>value+1)}}/>}
  {showFields&&<CometaFieldManager organization={organization} fields={fields} canWrite={canWrite} loading={loading} onAdd={()=>open('field')} onEdit={field=>open('field',field)} onChanged={()=>setVersion(value=>value+1)} onClose={()=>setShowFields(false)}/>}
  {form&&<GrainForm key={form+(editing?.id||'')} form={form} editing={editing} harvestStart={form==='harvest'?harvestStart:null} initialCampaign={selectedCampaign} initialStoreKind={storeStart} data={data} organization={organization} contacts={contacts} contactError={contactError} onClose={()=>setForm(null)} onSaved={saved} onStoreCreated={store=>setData(current=>({...current,stores:[...current.stores.filter(row=>row.id!==store.id),store]}))}/>}
  {voiding&&<div className="modal-backdrop stacked-modal"><section className="modal" role="dialog" aria-modal="true" aria-label="Anular operación de grano"><h3>Anular operación</h3><p>Se recalcularán las existencias y la operación quedará en el historial. Si tiene operaciones posteriores, hay que anularlas primero.</p>{error&&<p role="alert" className="warning-box">{error}</p>}<div className="modal-actions"><button className="secondary-button" disabled={busy} onClick={()=>{setVoiding(null);setError('')}}>Cancelar</button><button className="primary-button" disabled={busy} onClick={voidOperation}>{busy?'Anulando...':'Confirmar anulación'}</button></div></section></div>}
 </div>;
}

function HarvestLotSummary({harvests,fields,campaign,canWrite,onAdd,onHistory}:{
 harvests:Harvest[];fields:GrainField[];campaign:string;canWrite:boolean;
 onAdd:(harvest:Harvest)=>void;onHistory:(harvest:Harvest)=>void;
}){
 const lots=harvestLotTotals(harvests);
 const fieldsById=new Map(fields.map(field=>[field.id,field]));
 return <section className="panel">
  <h4>Cosechado por lote</h4>
  {!lots.length?<p className="empty-state">{campaign?'No hay cosechas registradas para esta campaña.':'Todavía no hay cosechas registradas.'}</p>:
   <div className="responsive-table"><table className="cometa-grain-table" aria-label="Cosechado por lote">
    <thead><tr><th>Lote</th><th>Campaña</th><th>Cultivo</th><th>Superficie</th><th>Total cosechado</th><th>Rendimiento</th><th className="cometa-harvest-lot-actions">Acciones</th></tr></thead>
    <tbody>{lots.map(({key,latest,kilograms})=>{
     const field=fieldsById.get(latest.field_id);
     const area=latest.field_hectares??field?.hectares;
     const total=kilograms/1000;
     return <tr key={key}>
      <td>{latest.field_name}</td><td>{latest.campaign}</td><td>{latest.crop}</td>
      <td>{hectaresLabel(area)}</td><td>{tonnes(total)}</td><td>{yieldLabel(total,area)}</td>
      <td className="cometa-harvest-lot-actions"><div className="inline-actions">
       {canWrite&&field&&<button className="small-button" type="button" onClick={()=>onAdd(latest)}>Agregar carga</button>}
       <button className="small-button" type="button" onClick={()=>onHistory(latest)}>Historial</button>
      </div></td>
     </tr>;
    })}</tbody>
   </table></div>}
 </section>;
}

function GrainForm({form,editing,data,organization,onClose,onSaved,onStoreCreated,initialStoreKind,initialBagField,harvestStart,initialCampaign,contacts=[],contactError=""}:{form:'harvest'|'field'|'store';editing:GrainStore|GrainField|null;data:GrainData;organization:string;onClose:()=>void;onSaved:(store?:GrainStore)=>void;onStoreCreated?:(store:GrainStore)=>void;initialStoreKind?:GrainStore['kind'];initialBagField?:string;harvestStart?:Harvest|null;initialCampaign?:string;contacts?:CometaContact[];contactError?:string}){
 const [hectares,setHectares]=React.useState(editing&&'hectares' in editing&&editing.hectares?String(editing.hectares).replace('.',','):'');
 const [scope]=React.useState(()=>crypto.randomUUID()),[name,setName]=React.useState(editing?.name||''),[location,setLocation]=React.useState(editing&&'location' in editing&&!(editing.kind==='plant'&&editing.location===editing.name)?editing.location:''),[storeKind,setStoreKind]=React.useState(editing&&'kind' in editing?editing.kind:initialStoreKind||'silo'),[capacity,setCapacity]=React.useState(editing&&'capacity' in editing&&editing.capacity?String(editing.capacity).replace('.',','):''),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
 const fields=data.fields.filter(row=>!row.deleted_at);
 const [bagLocation,setBagLocation]=React.useState(()=>{
  if(editing&&'kind' in editing&&editing.kind==='bag'){
   return fields.find(row=>row.name===editing.location)?.id
    || fields.find(row=>grainLocationKey(row.name)===grainLocationKey(editing.location))?.id
    || 'other';
  }
  return fields.find(row=>row.id===initialBagField)?.id||'';
 });
 const [date,setDate]=React.useState(argentinaDay);
 const [field,setField]=React.useState(harvestStart?.field_id||'');
 const [crop,setCrop]=React.useState(harvestStart?.crop||'');
 const [season,setSeason]=React.useState(harvestStart?.season||seasonForCrop(harvestStart?.crop||''));
 const [campaign,setCampaign]=React.useState(()=>{
  const year=Number(argentinaDay().slice(0,4));
  return harvestStart?.campaign||initialCampaign||year+'/'+String(year+1).slice(-2);
 });
 const [splits,setSplits]=React.useState<Split[]>(()=>[split()]);
 const [creatingBag,setCreatingBag]=React.useState<string|null>(null);
 const working=React.useRef(false),attempt=React.useRef<{signature:string;id:string}|null>(null);
 const nextTruck=React.useRef<string|null>(null);
 const title=form==='harvest'?'Registrar cosecha':form==='field'?(editing?'Editar lote':'Agregar lote'):(storeKind==='plant'?(editing?'Editar planta':'Agregar planta'):editing?'Editar almacenamiento':initialStoreKind==='bag'?'Crear silo bolsa':'Agregar silo / silo bolsa');
 const year=Number(argentinaDay().slice(0,4));
 const campaigns=Array.from(new Set([...Array.from({length:Math.max(year+2,2025)-2025+1},(_,index)=>{const start=2025+index;return start+'/'+String(start+1).slice(-2)}),...data.harvests.map(row=>row.campaign).filter(value=>/^\d{4}\/\d{2,4}$/.test(value)&&Number(value.slice(0,4))>=2025)])).sort().reverse();
 const stores=availableGrainStores(data);
 const buyers=contactsForMovement(contacts,'income');
 const allocations=splits.flatMap(row=>{
  const loads=usesTrucks(row.kind)?row.loads:row.loads.slice(0,1);
  return loads.map(load=>({
   kind:row.kind==='plant'?'delivery':row.kind==='direct_sale'?'direct_sale':'deposit',
   store_id:row.kind==='direct_sale'?null:row.store_id,
   tonnes:parseTonnes(load.tonnes),recipient:row.recipient.trim(),reference:load.reference.trim(),
  }));
 });
 const total=allocations.reduce((sum,row)=>sum+Math.round((row.tonnes??0)*1000),0)/1000;
 const atAllocationLimit=allocations.length>=harvestAllocationLimit;
 const lots=React.useMemo(()=>harvestLotTotals(data.harvests),[data.harvests]);
 const lotKey=harvestLotKey(field,campaign,crop);
 const lot=lots.find(row=>row.key===lotKey);
 const lockedDate=lot?.first.harvest_date;
 const loadDate=lockedDate||date;
 const accumulated=field&&crop?(lot?.kilograms||0)/1000:null;
 React.useEffect(()=>{
  if(!nextTruck.current)return;
  document.getElementById('harvest-truck-'+nextTruck.current)?.focus();
  nextTruck.current=null;
 },[splits]);
 function changeCrop(value:string){setCrop(value);setSeason(seasonForCrop(value))}
 function updateSplit(key:string,update:Partial<Split>){setSplits(rows=>rows.map(row=>row.key===key?{...row,...update}:row))}
 function updateLoad(row:Split,key:string,update:Partial<Load>){
  updateSplit(row.key,{loads:row.loads.map(load=>load.key===key?{...load,...update}:load)});
 }
 function addTruck(row:Split){
  const load=newLoad();
  nextTruck.current=load.key;
  updateSplit(row.key,{loads:[...row.loads,load]});
 }
 async function save(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();if(working.current||!supabase)return;setError('');
  let rpc:string,args:Record<string,unknown>;
  if(form==='field'){
   const area=hectares.trim()?parseTonnes(hectares):null;
   if(hectares.trim()&&(area===null||area>=1e9)){setError('Ingresá hectáreas positivas con hasta 3 decimales, sin separador de miles.');return}
   rpc='save_cometa_field';args={target_organization_id:organization,entry_name:name.trim(),entry_hectares:area,target_field_id:editing?.id||null};
  }else if(form==='store'){
   const cap=storeKind==='silo'&&capacity.trim()?parseTonnes(capacity):null;if(storeKind==='silo'&&capacity.trim()&&cap===null){setError('Revisá la capacidad: usá toneladas positivas, con hasta 3 decimales.');return}
   const selectedLocation=storeKind==='bag'&&bagLocation!=='other'
    ? fields.find(row=>row.id===bagLocation)?.name.trim()
    : location.trim();
   if(storeKind!=='plant'&&!selectedLocation){setError('Completá la ubicación del almacenamiento.');return}
   rpc='save_cometa_grain_store';args={target_organization_id:organization,entry_kind:storeKind,entry_name:name.trim(),entry_location:storeKind==='plant'?(selectedLocation||name.trim()):selectedLocation,entry_capacity:cap,target_id:editing?.id||null};
  }else{
   if(!loadDate||!field||!crop||!['fina','gruesa'].includes(season)){
    setError('Completá la fecha, el lote, el cultivo y el tipo de cosecha.');return;
   }
   if(allocations.length>harvestAllocationLimit){
    setError('Podés guardar hasta 100 destinos o camiones en una carga.');return;
   }
   if(allocations.some(row=>row.tonnes===null)){
    setError('Ingresá toneladas mayores a cero en cada destino o camión, con hasta 3 decimales y sin separador de miles.');return;
   }
   if(splits.some(row=>row.kind!=='direct_sale'&&!stores.some(store=>store.id===row.store_id&&store.kind===row.kind))){
    setError('Elegí un almacenamiento disponible para cada destino.');return;
   }
   if(allocations.some(row=>row.kind==='direct_sale'&&!row.reference)){
    setError('Ingresá la patente de cada camión de venta directa.');return;
   }
   if(allocations.some(row=>row.kind==='delivery'&&!row.reference)){
    setError('Identificá cada camión con su patente, remito o referencia.');return;
   }
   if(total>=1e11){setError('El total de toneladas supera el máximo admitido por carga.');return}
   rpc='register_cometa_harvest_with_season';
   args={target_organization_id:organization,entry_date:loadDate,entry_field_id:field,entry_campaign:campaign.trim(),entry_season:season,entry_crop:crop.trim(),entry_tonnes:total,allocations};
  }
  if(form==='harvest'||form==='store'&&!editing){
   const signature=JSON.stringify(args);if(attempt.current?.signature!==signature)attempt.current={signature,id:crypto.randomUUID()};args.operation_id=attempt.current.id;
  }
  working.current=true;setBusy(true);
  try{
   const result=await supabase.rpc(rpc,args);
   if(result.error)throw result.error;
   attempt.current=null;
   onSaved(form==='store'?result.data as GrainStore:undefined);
  }catch(err){setError(message(err))}finally{working.current=false;setBusy(false)}
 }
 return <><div className="modal-backdrop stacked-modal"><section className={"modal wide-modal cometa-grain-modal"+(form==='field'?' cometa-field-modal':'')} role="dialog" aria-modal="true" aria-label={title}><div className="section-title"><h3>{title}</h3><button className="icon-button" disabled={busy} onClick={onClose} aria-label="Cerrar">X</button></div><form autoComplete="off" className="modal-form" onSubmit={save}><fieldset disabled={busy} className="cometa-form-fields"><div className={"form-grid compact-form-grid"+(form==='field'?' cometa-field-grid':'')}>
  {(form==='field'||form==='store')&&<label>Nombre<input autoComplete="off" required maxLength={120} value={name} placeholder={form==='field'?'Ej.: Lote 1':undefined} onChange={event=>setName(event.target.value)}/></label>}
  {form==='store'&&editing&&'kind' in editing&&bagNumberLabel(editing)&&<p className="form-wide">Número interno: <strong>{bagNumberLabel(editing)}</strong></p>}
  {form==='field'&&<><label>Superficie (hectáreas)<input autoComplete="off" inputMode="decimal" value={hectares} onChange={event=>setHectares(event.target.value)} placeholder="Ej.: 25,5" aria-describedby={scope+'-area-help'}/></label><small id={scope+'-area-help'} className="form-wide cometa-field-help">La superficie es opcional. Permite calcular el rendimiento en quintales por hectárea (qq/ha).</small></>}
  {form==='store'&&storeKind==='plant'&&<label>Localidad (opcional)<input autoComplete="off" maxLength={120} value={location} onChange={event=>setLocation(event.target.value)}/></label>}
  {form==='store'&&storeKind!=='plant'&&<>
   <label>Tipo<select aria-label="Tipo" disabled={!!editing||initialStoreKind==='bag'} value={storeKind} onChange={event=>setStoreKind(event.target.value as 'silo'|'bag')}><option value="silo">Silo</option><option value="bag">Silo bolsa</option></select></label>
   {storeKind==='bag'?<>
    <label>Ubicación<select aria-label="Ubicación" required value={bagLocation} onChange={event=>setBagLocation(event.target.value)}>
     <option value="">Elegir lote</option>
     {fields.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
     <option value="other">Otro</option>
    </select></label>
    {bagLocation==='other'&&<label>Otra ubicación<input autoComplete="off" required maxLength={120} value={location} onChange={event=>setLocation(event.target.value)} placeholder="Escribí la ubicación"/></label>}
    <p className="form-wide">Cada bolsa nueva recibe un número interno propio, aunque uses un nombre repetido. El 100% se calcula con la mercadería que cargues.</p>
   </>:<>
    <label>Ubicación<input autoComplete="off" required maxLength={120} value={location} onChange={event=>setLocation(event.target.value)} placeholder="Casa, Fenoglio, Freyre..."/></label>
    <label>Capacidad en toneladas (opcional)<input autoComplete="off" inputMode="decimal" value={capacity} onChange={event=>setCapacity(event.target.value)} placeholder="Sin definir"/></label>
   </>}
  </>}
  {form==='harvest'&&<>
   <label>Lote<select aria-label="Lote" required value={field} onChange={event=>setField(event.target.value)}><option value="">Elegir lote</option>{fields.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
   <label>Campaña<select aria-label="Campaña" required value={campaign} onChange={event=>setCampaign(event.target.value)}>{campaign&&!campaigns.includes(campaign)&&<option value={campaign}>{campaign}</option>}{campaigns.map(value=><option key={value} value={value}>{value}</option>)}</select></label>
   <label>Cultivo<select aria-label="Cultivo" required value={crop} onChange={event=>changeCrop(event.target.value)}><option value="">Elegir cultivo</option>{crop&&!harvestCrops.includes(crop)&&<option value={crop}>{crop}</option>}{harvestCrops.map(value=><option key={value} value={value}>{value}</option>)}</select></label>
   <label>Tipo de cosecha<select aria-label="Tipo de cosecha" required value={season} onChange={event=>setSeason(event.target.value)}><option value="">Elegí un cultivo</option><option value="fina">Fina</option><option value="gruesa">Gruesa</option></select></label>
   <label>Fecha de carga<input aria-label="Fecha de carga" aria-describedby={lockedDate?scope+'-harvest-date-help':undefined}
    type="date" required disabled={!!lockedDate} value={loadDate} onChange={event=>setDate(event.target.value)}/>
    {lockedDate&&<small id={scope+'-harvest-date-help'}>Fecha de la primera carga del lote.</small>}</label>
  </>}
 </div>
 {form==='harvest'&&<div className="cometa-split-list">
  <div className="section-title">
   <h4>Destinos de la carga</h4>
   <button className="secondary-button" type="button" disabled={atAllocationLimit} onClick={()=>setSplits(rows=>[...rows,split(rows.at(-1))])}>Agregar destino</button>
  </div>
  {splits.map((row,index)=>{
   const byTruck=usesTrucks(row.kind),plantDelivery=row.kind==='plant',first=row.loads[0];
   return <div className="cometa-split" key={row.key}>
   <strong>Destino {index+1}</strong>
   <div className="form-grid">
    <label>Tipo de destino<select aria-label={'Tipo de destino '+(index+1)} value={row.kind} onChange={event=>updateSplit(row.key,{kind:event.target.value as Split['kind'],store_id:'',recipient:''})}>
     <option value="silo">Silo fijo</option><option value="bag">Silo bolsa</option><option value="plant">Entrega desde cosecha</option><option value="direct_sale">Venta directa desde cosecha</option>
    </select></label>
    {plantDelivery?<label>Planta de destino<select aria-label={'Planta de destino '+(index+1)} required value={row.store_id} onChange={event=>updateSplit(row.key,{store_id:event.target.value})}>
     <option value="">Elegir planta</option>{stores.filter(store=>store.kind==='plant').map(store=><option key={store.id} value={store.id}>{store.location===store.name?store.name:store.name+' · '+store.location}</option>)}
    </select>{!stores.some(store=>store.kind==='plant')&&<small>Podés agregar plantas en Acopio.</small>}</label>:row.kind!=='direct_sale'?<div className="cometa-storage-picker">
     <label>Almacenamiento<select aria-label={'Almacenamiento '+(index+1)} required value={row.store_id} onChange={event=>updateSplit(row.key,{store_id:event.target.value})}>
      <option value="">Elegir almacenamiento</option>{stores.filter(store=>store.kind===row.kind).map(store=><option key={store.id} value={store.id}>{storeOptionLabel(store,data)}</option>)}
     </select>{row.store_id&&<small className="cometa-store-option-detail">{storeStockDescription(data.stores.find(store=>store.id===row.store_id),data)}</small>}</label>
     {row.kind==='bag'&&<button className="small-button" type="button" onClick={()=>setCreatingBag(row.key)}>+ Crear silo bolsa</button>}
    </div>:<CometaContactInput id={'harvest-buyer-'+row.key} label="Comprador / destino" value={row.recipient} contacts={buyers} onChange={value=>updateSplit(row.key,{recipient:value})}/>}
    {!byTruck&&<>
     <label>Toneladas del destino<input autoComplete="off" inputMode="decimal" required value={first.tonnes} onChange={event=>updateLoad(row,first.key,{tonnes:event.target.value})}/></label>
     <label>Camión / remito / referencia<input autoComplete="off" maxLength={200} value={first.reference} onChange={event=>updateLoad(row,first.key,{reference:event.target.value})}/></label>
    </>}
   </div>
   {byTruck&&<div className="cometa-harvest-trucks">
    {row.loads.map((load,truckIndex)=><div key={load.key} className="cometa-harvest-truck" role="group" aria-label={'Camión '+(truckIndex+1)}>
     <div className="cometa-harvest-truck-title">
      <strong>Camión {truckIndex+1}</strong>
      {row.loads.length>1&&<button className="circle-icon-button danger-outline-button" type="button" aria-label={'Quitar camión '+(truckIndex+1)}
       onClick={()=>updateSplit(row.key,{loads:row.loads.filter(item=>item.key!==load.key)})}>×</button>}
     </div>
     <div className="form-grid">
      <label>{plantDelivery?'Patente o referencia':'Patente'}<input id={'harvest-truck-'+load.key} autoComplete="off" required maxLength={200} value={load.reference}
       onChange={event=>updateLoad(row,load.key,{reference:event.target.value})}/></label>
      <label>Toneladas cargadas<input autoComplete="off" inputMode="decimal" required value={load.tonnes}
       onChange={event=>updateLoad(row,load.key,{tonnes:event.target.value})}/></label>
     </div>
    </div>)}
    <button className="small-button" type="button" disabled={atAllocationLimit} onClick={()=>addTruck(row)}>Agregar camión</button>
   </div>}
   {splits.length>1&&<button className="small-button" type="button" onClick={()=>setSplits(rows=>rows.filter(item=>item.key!==row.key))}>Quitar destino</button>}
  </div>})}
  <div className="cometa-extraction-total" aria-live="polite">
   <strong>Total de esta carga: {tonnes(total)}</strong>
   {accumulated!==null&&<p>Acumulado del lote en la campaña: <strong>{tonnes(accumulated)}</strong></p>}
  </div>
 </div>}
 {form==='harvest'&&contactError&&<p className="warning-box">No se pudieron cargar los compradores. Podés escribir el destino manualmente.</p>}
 </fieldset>
 {error&&<p className="warning-box" role="alert">{error}</p>}
 <div className="modal-actions">
  <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancelar</button>
  <button type="submit" className="primary-button" disabled={busy}>{busy?'Guardando...':'Guardar'}</button>
 </div></form></section></div>{creatingBag&&<GrainForm form="store" editing={null} data={data} organization={organization} initialStoreKind="bag" initialBagField={field} onClose={()=>setCreatingBag(null)} onSaved={store=>{if(store){onStoreCreated?.(store);updateSplit(creatingBag,{kind:'bag',store_id:store.id});setCreatingBag(null)}}}/>}</>;
}

"use client";
import * as React from "react";
import {CometaExtraction} from "./cometa-extraction";
import {CometaClearStock} from "./cometa-clear-stock";
import {CometaDeleteBag} from "./cometa-delete-bag";
import {CometaStorage} from "./cometa-storage";
import {CometaGrainHistory} from "./cometa-grain-history";
import {CometaGrainUnloading} from "./cometa-grain-unloading";
import {CometaFieldManager} from "./cometa-field-manager";
import {supabase} from "@/lib/supabase/client";
import {realtimeChannelName} from "@/lib/realtime-channel";
import {argentinaDay} from "@/lib/argentina-day";
import {emptyGrain,availableGrainStores,parseTonnes,tonnes,storeOptionLabel,storeStockDescription,bagNumberLabel,hectaresLabel,yieldLabel,harvestCropTotals,storageCropTotals} from "@/lib/cometa-grain";
import type {GrainData,GrainStore,GrainField,GrainEvent} from "@/lib/cometa-grain";
import type {CometaContact} from "@/lib/cometa-contacts";

const dateLabel=(value:string)=>value.split('-').reverse().join('/');
const message=(error:unknown)=>(error as {message?:string})?.message||'No se pudo guardar. Podés reintentar.';
type Split={key:string;kind:'silo'|'bag'|'direct_sale';store_id:string;tonnes:string;recipient:string;reference:string};
const split=():Split=>({key:crypto.randomUUID(),kind:'silo',store_id:'',tonnes:'',recipient:'',reference:''});


export function CometaGrain({organization,canWrite,view,contacts=[],contactError=""}:{organization:string;canWrite:boolean;view:'harvest'|'storage';contacts?:CometaContact[];contactError?:string}){
 const [data,setData]=React.useState<GrainData>(emptyGrain),[loading,setLoading]=React.useState(true),[error,setError]=React.useState(''),[version,setVersion]=React.useState(0);
 const [form,setForm]=React.useState<'harvest'|'field'|'store'|null>(null),[editing,setEditing]=React.useState<GrainStore|GrainField|null>(null),[voiding,setVoiding]=React.useState<string|null>(null),[busy,setBusy]=React.useState(false),[filter,setFilter]=React.useState('');
 const [extracting,setExtracting]=React.useState<'sale'|'transfer'|null>(null);
 const [clearing,setClearing]=React.useState(false);
 const [removingBag,setRemovingBag]=React.useState<GrainStore|null>(null);
 const [showFields,setShowFields]=React.useState(false);
 const [campaignFilter,setCampaignFilter]=React.useState<string|null>(null);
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
 function open(kind:typeof form,item:GrainStore|GrainField|null=null){setEditing(item);setForm(kind)}
 function saved(){setForm(null);setVersion(value=>value+1)}
 async function voidOperation(){
  if(!supabase||!voiding||working.current)return;working.current=true;setBusy(true);setError('');
  try{const result=await supabase.rpc('void_cometa_grain_operation',{target_organization_id:organization,target_operation_id:voiding});if(result.error)throw result.error;setVoiding(null);setVersion(value=>value+1)}catch(err){setError(message(err))}finally{working.current=false;setBusy(false)}
 }
 const currentYear=Number(argentinaDay().slice(0,4));
 const campaignOptions=Array.from(new Set([currentYear+'/'+String(currentYear+1).slice(-2),...data.harvests.map(row=>row.campaign)])).sort().reverse();
 const latestCampaign=data.harvests.filter(row=>!row.voided).map(row=>row.campaign).sort((a,b)=>b.localeCompare(a,'es',{numeric:true}))[0]||'';
 const selectedCampaign=campaignFilter??latestCampaign;
 const visibleHarvests=data.harvests.filter(row=>!selectedCampaign||row.campaign===selectedCampaign);
 const cropTotals=harvestCropTotals({...data,harvests:visibleHarvests}),stock=data.balances.reduce((sum,row)=>sum+Number(row.tonnes),0);
 const storageTotals=storageCropTotals(data);
 return <div className="page-stack cometa-grain">
  <section className="panel"><div className="section-title"><h3>{view==='harvest'?'Cosecha':'Acopio'}</h3>{canWrite&&<div className="inline-actions">{view==='harvest'?<><button className="secondary-button" disabled={loading} onClick={()=>setShowFields(true)}>Lotes</button><button className="primary-button" disabled={loading||!!error||!fields.length} onClick={()=>open('harvest')}>Registrar cosecha</button></>:<><button className="secondary-button" onClick={()=>open('store')}>Agregar silo / silo bolsa</button><button className="secondary-button" disabled={loading||!!error||stock<=0} onClick={()=>setExtracting('transfer')}>Trasladar mercadería</button><button className="primary-button" disabled={loading||!!error||stock<=0} onClick={()=>setExtracting('sale')}>Extraer mercadería</button><button className="secondary-button" disabled={loading||!!error||stock<=0} onClick={()=>setClearing(true)}>Liquidar stock</button></>}</div>}</div>
   {view==='harvest'&&<div className="cometa-harvest-filter"><label className="field">Campaña<select aria-label="Filtrar por campaña" value={selectedCampaign} onChange={event=>setCampaignFilter(event.target.value)}><option value="">Todas las campañas</option>{campaignOptions.map(value=><option key={value} value={value}>{value}</option>)}</select></label></div>}
   {view==='storage'?<div className="cometa-harvest-crops cometa-storage-crops">{storageTotals.map(crop=><article className={"cometa-harvest-crop crop-"+crop.key} aria-label={"Almacenado de "+crop.name} key={crop.key}><h4>{crop.name}</h4><div className="cometa-storage-crop-total"><span>Almacenado</span><strong>{tonnes(crop.stored)}</strong></div><div className="cometa-crop-figures"><div><span>En silos fijos</span><strong>{tonnes(crop.fixed)}</strong></div><div><span>En silos bolsa</span><strong>{tonnes(crop.bags)}</strong></div></div></article>)}</div>:<div className="cometa-harvest-crops cometa-harvest-only">{cropTotals.map(crop=><article className={"cometa-harvest-crop crop-"+crop.key} aria-label={"Resumen de "+crop.name} key={crop.key}><h4>{crop.name}</h4><div className="cometa-crop-figures"><div><span>Cosechado</span><strong>{tonnes(crop.harvested)}</strong></div></div></article>)}</div>}
   {view==='storage'&&<small>Toneladas con hasta 3 decimales, sin separador de miles (ej.: 1250,500). Los cobros se cargan en Caja.</small>}
  </section>
  {error&&<p className="warning-box" role="alert">{error} <button className="small-button" onClick={()=>setVersion(value=>value+1)}>Reintentar</button></p>}
  {loading&&<p role="status">Cargando cosechas y existencias...</p>}
  {!loading&&!error&&view==='harvest'&&<>
   {!fields.length&&<p className="empty-state">Agregá un lote desde el botón Lotes para comenzar.</p>}
   <section className="panel"><h4>Historial de cosechas</h4>{!visibleHarvests.length?<p className="empty-state">{selectedCampaign?'No hay cosechas registradas para esta campaña.':'Todavía no hay cosechas registradas.'}</p>:<div className="responsive-table"><table className="cometa-grain-table"><thead><tr>{['Fecha','Lote','Campaña','Tipo','Cultivo','Superficie','Cosechado','Rendimiento','Estado','Acciones'].map(label=><th key={label}>{label}</th>)}</tr></thead><tbody>{visibleHarvests.map(row=><tr key={row.id}><td>{dateLabel(row.harvest_date)}</td><td>{row.field_name}</td><td>{row.campaign}</td><td>{row.season==='fina'?'Fina':row.season==='gruesa'?'Gruesa':'Sin especificar'}</td><td>{row.crop}</td><td>{hectaresLabel(row.field_hectares)}</td><td>{tonnes(row.tonnes)}</td><td>{yieldLabel(row.tonnes,row.field_hectares)}</td><td>{row.voided?'Anulada':'Registrada'}</td><td>{canWrite&&!row.voided&&<button className="small-button" onClick={()=>{setError('');setVoiding(row.id)}}>Anular cosecha</button>}</td></tr>)}</tbody></table></div>}</section>
  </>}
  {!loading&&!error&&view==='storage'&&<CometaStorage data={data} canWrite={canWrite} onEdit={store=>open('store',store)} onRemove={setRemovingBag}/>}
  {!loading&&!error&&view==='storage'&&<CometaGrainHistory data={data} canWrite={canWrite} filter={filter} onFilter={setFilter} onVoid={id=>{setError('');setVoiding(id)}} onUnload={setUnloading}/>}
  {unloading&&<CometaGrainUnloading organization={organization} events={unloading} onClose={()=>setUnloading(null)} onSaved={kg=>{const ids=new Set(unloading.map(row=>row.id));setData(current=>({...current,events:current.events.map(row=>ids.has(row.id)?{...row,unloaded_kg:kg}:row)}));setUnloading(null);setVersion(value=>value+1)}}/>}
  {extracting&&<CometaExtraction initialKind={extracting} organization={organization} data={data} contacts={contacts} contactError={contactError} onClose={()=>setExtracting(null)} onSaved={()=>{setExtracting(null);setVersion(value=>value+1)}}/>}
  {clearing&&<CometaClearStock organization={organization} data={data} onClose={()=>{setClearing(false);setVersion(value=>value+1)}} onSaved={()=>{setClearing(false);setVersion(value=>value+1)}} onReload={()=>setVersion(value=>value+1)}/>}
  {removingBag&&<CometaDeleteBag organization={organization} store={removingBag} onClose={()=>{setRemovingBag(null);setVersion(value=>value+1)}} onSaved={()=>{setRemovingBag(null);setVersion(value=>value+1)}}/>}
  {showFields&&<CometaFieldManager organization={organization} fields={fields} canWrite={canWrite} loading={loading} onAdd={()=>open('field')} onEdit={field=>open('field',field)} onChanged={()=>setVersion(value=>value+1)} onClose={()=>setShowFields(false)}/>}
  {form&&<GrainForm key={form+(editing?.id||'')} form={form} editing={editing} data={data} organization={organization} contacts={contacts} contactError={contactError} onClose={()=>setForm(null)} onSaved={saved} onStoreCreated={store=>setData(current=>({...current,stores:[...current.stores.filter(row=>row.id!==store.id),store]}))}/>}
  {voiding&&<div className="modal-backdrop stacked-modal"><section className="modal" role="dialog" aria-modal="true" aria-label="Anular operación de grano"><h3>Anular operación</h3><p>Se recalcularán las existencias y la operación quedará en el historial. Si tiene operaciones posteriores, hay que anularlas primero.</p>{error&&<p role="alert" className="warning-box">{error}</p>}<div className="modal-actions"><button className="secondary-button" disabled={busy} onClick={()=>{setVoiding(null);setError('')}}>Cancelar</button><button className="primary-button" disabled={busy} onClick={voidOperation}>{busy?'Anulando...':'Confirmar anulación'}</button></div></section></div>}
 </div>;
}

function GrainForm({form,editing,data,organization,onClose,onSaved,onStoreCreated,initialStoreKind,contacts=[],contactError=""}:{form:'harvest'|'field'|'store';editing:GrainStore|GrainField|null;data:GrainData;organization:string;onClose:()=>void;onSaved:(store?:GrainStore)=>void;onStoreCreated?:(store:GrainStore)=>void;initialStoreKind?:GrainStore['kind'];contacts?:CometaContact[];contactError?:string}){
 const [hectares,setHectares]=React.useState(editing&&'hectares' in editing&&editing.hectares?String(editing.hectares).replace('.',','):'');
 const [scope]=React.useState(()=>crypto.randomUUID()),[name,setName]=React.useState(editing?.name||''),[location,setLocation]=React.useState(editing&&'location' in editing?editing.location:''),[storeKind,setStoreKind]=React.useState(editing&&'kind' in editing?editing.kind:initialStoreKind||'silo'),[capacity,setCapacity]=React.useState(editing&&'capacity' in editing&&editing.capacity?String(editing.capacity).replace('.',','):''),[date,setDate]=React.useState(argentinaDay),[field,setField]=React.useState(''),[season,setSeason]=React.useState(''),[crop,setCrop]=React.useState(''),[campaign,setCampaign]=React.useState(()=>{const year=Number(argentinaDay().slice(0,4));return year+'/'+String(year+1).slice(-2)}),[amount,setAmount]=React.useState(''),[splits,setSplits]=React.useState<Split[]>([split()]),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
 const [creatingBag,setCreatingBag]=React.useState<string|null>(null);
 const working=React.useRef(false),attempt=React.useRef<{signature:string;id:string}|null>(null);
 const title=form==='harvest'?'Registrar cosecha':form==='field'?(editing?'Editar lote':'Agregar lote'):(editing?'Editar almacenamiento':initialStoreKind==='bag'?'Crear silo bolsa':'Agregar silo / silo bolsa');
 const fields=data.fields.filter(row=>!row.deleted_at),year=Number(argentinaDay().slice(0,4));
 const campaigns=Array.from(new Set([...Array.from({length:Math.max(year+2,2025)-2025+1},(_,index)=>{const start=2025+index;return start+'/'+String(start+1).slice(-2)}),...data.harvests.map(row=>row.campaign).filter(value=>/^\d{4}\/\d{2,4}$/.test(value)&&Number(value.slice(0,4))>=2025)])).sort().reverse();
 const total=splits.reduce((sum,row)=>sum+(parseTonnes(row.tonnes)||0),0);
 function changeCrop(value:string){const key=value.trim().toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');setCrop(value);setSeason(key==='trigo'?'fina':['maiz','soja'].includes(key)?'gruesa':'')}
 function updateSplit(key:string,update:Partial<Split>){setSplits(rows=>rows.map(row=>row.key===key?{...row,...update}:row))}
 async function save(event:React.FormEvent){
  event.preventDefault();if(working.current||!supabase)return;setError('');
  const parsed=parseTonnes(amount);let rpc:string,args:Record<string,unknown>;
  if(form==='field'){
   const area=hectares.trim()?parseTonnes(hectares):null;
   if(hectares.trim()&&(area===null||area>=1e9)){setError('Ingresá hectáreas positivas con hasta 3 decimales, sin separador de miles.');return}
   rpc='save_cometa_field';args={target_organization_id:organization,entry_name:name.trim(),entry_hectares:area,target_field_id:editing?.id||null};
  }else if(form==='store'){
   const cap=storeKind==='silo'&&capacity.trim()?parseTonnes(capacity):null;if(storeKind==='silo'&&capacity.trim()&&cap===null){setError('Revisá la capacidad: usá toneladas positivas, con hasta 3 decimales.');return}
   rpc='save_cometa_grain_store';args={target_organization_id:organization,entry_kind:storeKind,entry_name:name.trim(),entry_location:location.trim(),entry_capacity:cap,target_id:editing?.id||null};
  }else{
   if(parsed===null){setError('Ingresá toneladas mayores a cero, con hasta 3 decimales y sin separador de miles.');return}
   if(form==='harvest'){
    if(splits.some(row=>parseTonnes(row.tonnes)===null||row.kind!=='direct_sale'&&!availableGrainStores(data).some(store=>store.id===row.store_id&&store.kind===row.kind))||Math.round(total*1000)!==Math.round(parsed*1000)){setError('Completá cada destino. La suma debe coincidir con las toneladas cosechadas.');return}
    if(!field||!['fina','gruesa'].includes(season)){setError('Elegí lote y si la cosecha es fina o gruesa.');return}
    rpc='register_cometa_harvest_with_season';args={target_organization_id:organization,entry_date:date,entry_field_id:field,entry_campaign:campaign.trim(),entry_season:season,entry_crop:crop.trim(),entry_tonnes:parsed,allocations:splits.map(row=>({kind:row.kind==='direct_sale'?'direct_sale':'deposit',store_id:row.kind==='direct_sale'?null:row.store_id,tonnes:parseTonnes(row.tonnes),recipient:row.recipient.trim(),reference:row.reference.trim()}))};
   }
   const signature=JSON.stringify(args);if(attempt.current?.signature!==signature)attempt.current={signature,id:crypto.randomUUID()};args.operation_id=attempt.current.id;
  }
  if(form==='store'&&!editing){
   const signature=JSON.stringify(args);if(attempt.current?.signature!==signature)attempt.current={signature,id:crypto.randomUUID()};args.operation_id=attempt.current.id;
  }
  working.current=true;setBusy(true);
  try{const result=await supabase.rpc(rpc,args);if(result.error)throw result.error;onSaved(form==='store'?result.data as GrainStore:undefined)}catch(err){setError(message(err))}finally{working.current=false;setBusy(false)}
 }
 return <><div className="modal-backdrop stacked-modal"><section className={"modal wide-modal cometa-grain-modal"+(form==='field'?' cometa-field-modal':'')} role="dialog" aria-modal="true" aria-label={title}><div className="section-title"><h3>{title}</h3><button className="icon-button" disabled={busy} onClick={onClose} aria-label="Cerrar">X</button></div><form autoComplete="off" className="modal-form" onSubmit={save}><fieldset disabled={busy} className="cometa-form-fields"><div className={"form-grid compact-form-grid"+(form==='field'?' cometa-field-grid':'')}>
  {(form==='field'||form==='store')&&<label>Nombre<input autoComplete="off" required maxLength={120} value={name} placeholder={form==='field'?'Ej.: Lote 1':undefined} onChange={event=>setName(event.target.value)}/></label>}
  {form==='store'&&editing&&'kind' in editing&&bagNumberLabel(editing)&&<p className="form-wide">Número interno: <strong>{bagNumberLabel(editing)}</strong></p>}
  {form==='field'&&<><label>Superficie (hectáreas)<input autoComplete="off" inputMode="decimal" value={hectares} onChange={event=>setHectares(event.target.value)} placeholder="Ej.: 25,5" aria-describedby={scope+'-area-help'}/></label><small id={scope+'-area-help'} className="form-wide cometa-field-help">La superficie es opcional. Permite calcular el rendimiento en quintales por hectárea (qq/ha).</small></>}
  {form==='store'&&<><label>Ubicación<input autoComplete="off" required maxLength={120} value={location} onChange={event=>setLocation(event.target.value)} placeholder="Casa, Fenoglio, Freyre..."/></label><label>Tipo<select aria-label="Tipo" disabled={!!editing||initialStoreKind==='bag'} value={storeKind} onChange={event=>setStoreKind(event.target.value as 'silo'|'bag')}><option value="silo">Silo</option><option value="bag">Silo bolsa</option></select></label>{storeKind==='silo'&&<label>Capacidad en toneladas (opcional)<input autoComplete="off" inputMode="decimal" value={capacity} onChange={event=>setCapacity(event.target.value)} placeholder="Sin definir"/></label>}{storeKind==='bag'&&<p className="form-wide">Cada bolsa nueva recibe un número interno propio, aunque uses un nombre repetido. El 100% se calcula con la mercadería que cargues.</p>}</>}
  {form==='harvest'&&<><label>Lote<select aria-label="Lote" required value={field} onChange={event=>setField(event.target.value)}><option value="">Elegir lote</option>{fields.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label><label>Campaña<select aria-label="Campaña" required value={campaign} onChange={event=>setCampaign(event.target.value)}>{campaigns.map(value=><option key={value} value={value}>{value}</option>)}</select></label><label>Cultivo<select aria-label="Cultivo" required value={crop} onChange={event=>changeCrop(event.target.value)}><option value="">Elegir cultivo</option>{['Maíz','Soja','Trigo'].map(value=><option key={value} value={value}>{value}</option>)}</select></label><label>Tipo de cosecha<select aria-label="Tipo de cosecha" required value={season} onChange={event=>setSeason(event.target.value)}><option value="">Elegí un cultivo</option><option value="fina">Fina</option><option value="gruesa">Gruesa</option></select></label><label>Cantidad cosechada (toneladas)<input autoComplete="off" inputMode="decimal" required value={amount} onChange={event=>setAmount(event.target.value)} placeholder="Ej.: 25,500"/></label><label>Fecha<input type="date" required value={date} onChange={event=>setDate(event.target.value)}/></label></>}
  {form==='harvest'&&field&&<p className="form-wide">Superficie: {hectaresLabel(fields.find(row=>row.id===field)?.hectares)} · Rendimiento: {yieldLabel(parseTonnes(amount)||0,fields.find(row=>row.id===field)?.hectares)}</p>}
 </div>
 {form==='harvest'&&<div className="cometa-split-list"><div className="section-title"><h4>Destino de la cosecha</h4><button className="secondary-button" type="button" disabled={splits.length>=100} onClick={()=>setSplits(rows=>[...rows,split()])}>Agregar destino</button></div>{splits.map((row,index)=><div className="cometa-split" key={row.key}><strong>Destino {index+1}</strong><div className="form-grid"><label>Tipo de destino<select aria-label={'Tipo de destino '+(index+1)} value={row.kind} onChange={event=>updateSplit(row.key,{kind:event.target.value as Split['kind'],store_id:'',recipient:''})}><option value="silo">Silo fijo</option><option value="bag">Silo bolsa</option><option value="direct_sale">Venta directa desde cosecha</option></select></label>{row.kind!=='direct_sale'?<div className="cometa-storage-picker"><label>Almacenamiento<select aria-label={'Almacenamiento '+(index+1)} required value={row.store_id} onChange={event=>updateSplit(row.key,{store_id:event.target.value})}><option value="">Elegir almacenamiento</option>{availableGrainStores(data).filter(store=>store.kind===row.kind).map(store=><option key={store.id} value={store.id}>{storeOptionLabel(store,data)}</option>)}</select>{row.store_id&&<small className="cometa-store-option-detail">{storeStockDescription(data.stores.find(store=>store.id===row.store_id),data)}</small>}</label>{row.kind==='bag'&&<button className="small-button" type="button" onClick={()=>setCreatingBag(row.key)}>+ Crear silo bolsa</button>}</div>:<label>Comprador / destino<input autoComplete="off" list={scope+"-contacts"} placeholder="Elegí un contacto o escribí el destino" maxLength={200} value={row.recipient} onChange={event=>updateSplit(row.key,{recipient:event.target.value})}/></label>}<label>Toneladas del destino<input autoComplete="off" inputMode="decimal" required value={row.tonnes} onChange={event=>updateSplit(row.key,{tonnes:event.target.value})}/></label><label>Camión / remito / referencia<input autoComplete="off" maxLength={200} value={row.reference} onChange={event=>updateSplit(row.key,{reference:event.target.value})}/></label></div>{splits.length>1&&<button className="small-button" type="button" onClick={()=>setSplits(rows=>rows.filter(item=>item.key!==row.key))}>Quitar destino</button>}</div>)}<strong>Distribuido: {tonnes(total)} · Cosechado: {tonnes(parseTonnes(amount)||0)}</strong></div>}
 {form==='harvest'&&<><datalist id={scope+"-contacts"}>{contacts.map(contact=><option key={contact.id} value={contact.name}>{contact.tax_id||contact.contact}</option>)}</datalist>{contactError&&<p className="warning-box">No se pudieron cargar los contactos. Podés escribir el destino manualmente.</p>}</>}
 </fieldset>{error&&<p className="warning-box" role="alert">{error}</p>}<div className="modal-actions"><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancelar</button><button type="submit" className="primary-button" disabled={busy}>{busy?'Guardando...':'Guardar'}</button></div></form></section></div>{creatingBag&&<GrainForm form="store" editing={null} data={data} organization={organization} initialStoreKind="bag" onClose={()=>setCreatingBag(null)} onSaved={store=>{if(store){onStoreCreated?.(store);updateSplit(creatingBag,{kind:'bag',store_id:store.id});setCreatingBag(null)}}}/>}</>;
}

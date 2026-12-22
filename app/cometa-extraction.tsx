"use client";
import * as React from "react";
import {supabase} from "@/lib/supabase/client";
import {argentinaDay} from "@/lib/argentina-day";
import {availableGrainStores,grainStockByStore,grainStockSources,parseTonnes,storeLabel,storeOptionLabel,tonnes} from "@/lib/cometa-grain";
import type {GrainData,GrainSource,GrainStore} from "@/lib/cometa-grain";
import {contactsForMovement,type CometaContact} from "@/lib/cometa-contacts";
import {CometaContactInput} from "@/app/cometa-contact-input";
type ExtractionKind='sale'|'transfer'|'delivery';
type Source={key:string;source_id:string;cropKey:string;amount:string};

export function CometaExtraction({organization,data,onClose,onSaved,onStockRefresh,contacts=[],contactError="",sourcePlant}:{sourcePlant?:GrainStore;organization:string;data:GrainData;onClose:()=>void;onSaved:()=>void;onStockRefresh:(data:GrainData)=>void;contacts?:CometaContact[];contactError?:string}){
 const stock=React.useMemo(()=>grainStockByStore(data),[data]);
 function soleCrop(storeId:string){
  const crops=stock.get(storeId);
  return crops?.size===1?crops.keys().next().value??'':'';
 }
 function newOrigin():Source{
  const source_id=sourcePlant?.id??'';
  return {key:crypto.randomUUID(),source_id,cropKey:soleCrop(source_id),amount:''};
 }
 const [date,setDate]=React.useState(argentinaDay),[kind,setKind]=React.useState<ExtractionKind>('sale'),[destination,setDestination]=React.useState(''),[detail,setDetail]=React.useState(''),[reference,setReference]=React.useState(''),[rows,setRows]=React.useState<Source[]>(()=>[newOrigin()]),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
 const delivery=kind==='delivery',transfer=kind==='transfer';
 const truckSale=kind==='sale'&&!sourcePlant;
 const [savedTrucks,setSavedTrucks]=React.useState(0),[stockRefreshPending,setStockRefreshPending]=React.useState(false);
 const title=sourcePlant?'Venta desde planta':'Mover mercadería';
 const submitLabel=delivery?'Registrar entrega':transfer?'Registrar traslado':truckSale?'Registrar camión':'Registrar venta';
 const activeStores=availableGrainStores(data);
 const plants=activeStores.filter(store=>store.kind==='plant');
 const contactId=React.useId();
 const working=React.useRef(false),attempt=React.useRef<{signature:string;id:string;sources:GrainSource[]}|null>(null);
 React.useEffect(()=>{setError('')},[rows,date,kind,destination,detail,reference]);
 const availableStores=activeStores.filter(store=>store.kind!=='plant'&&stock.has(store.id)),selectedStores=new Set(rows.map(row=>row.source_id));
 const fixedDestinations=activeStores.filter(store=>store.kind==='silo'&&!selectedStores.has(store.id));
 const total=rows.reduce((sum,row)=>sum+Math.round((parseTonnes(row.amount)||0)*1000),0)/1000;
 function change(key:string,values:Partial<Source>){setRows(current=>current.map(row=>row.key===key?{...row,...values}:row))}
 function selectStore(key:string,id:string){change(key,{source_id:id,cropKey:soleCrop(id),amount:''});if(id===destination)setDestination('')}
 function useWholeStore(key:string,id:string){
  const crops=Array.from(stock.get(id)?.values()??[]);
  const others=rows.filter(row=>row.source_id!==id);
  if(others.length+crops.length>100){setError('Dividí el traslado en varias operaciones para incluir todos los orígenes.');return}
  setRows([...others,...crops.map((crop,index)=>({key:index===0?key:crypto.randomUUID(),source_id:id,cropKey:crop.key,amount:String(crop.kilograms/1000).replace('.',',')}))]);
 }
 async function refreshAfterTruck(){
  const result=await supabase?.rpc('get_cometa_grain',{target_organization_id:organization});
  if(!result?.data||result.error)throw result?.error||new Error('No se pudo actualizar el stock.');
  const refreshed=result.data as GrainData;
  const freshStock=grainStockByStore(refreshed);
  const active=new Set(availableGrainStores(refreshed).map(store=>store.id));
  setRows(current=>current.map(row=>{
   const source_id=active.has(row.source_id)&&freshStock.has(row.source_id)?row.source_id:'';
   const crops=freshStock.get(source_id);
   const cropKey=crops?.has(row.cropKey)?row.cropKey:crops?.size===1?crops.keys().next().value??'':'';
   return {...row,source_id,cropKey,amount:''};
  }));
  onStockRefresh(refreshed);
  setReference('');
  setStockRefreshPending(false);
 }
 async function retryStockRefresh(){
  if(working.current)return;
  working.current=true;setBusy(true);setError('');
  try{await refreshAfterTruck()}
  catch{setError('El camión ya se guardó. No pude actualizar el stock para la próxima carga.')}
  finally{working.current=false;setBusy(false)}
 }
 function close(){if(savedTrucks)onSaved();else onClose()}
 async function save(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();if(working.current||stockRefreshPending||!supabase)return;setError('');
  const submitter=(event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null;
  const keepOpen=truckSale&&submitter?.value==='next-truck';
  const args={target_organization_id:organization,entry_date:date,entry_kind:kind,destination_store_id:kind==='sale'?null:destination,entry_detail:detail.trim(),entry_reference:reference.trim()};
  const selections=rows.map(({source_id,cropKey,amount})=>({source_id,cropKey,tonnes:parseTonnes(amount)}));
  const signature=JSON.stringify({args,selections});
  let operation=attempt.current;
  if(operation?.signature!==signature){
   const combined=new Map<string,{storeId:string;cropKey:string;kilograms:number}>();
   const sources:GrainSource[]=[];
   for(const row of selections){
    const crop=stock.get(row.source_id)?.get(row.cropKey);
    if(row.tonnes===null||!crop){
     setError('Completá el cultivo y las toneladas de cada origen.');return;
    }
    const key=JSON.stringify([row.source_id,row.cropKey]);
    const kilograms=(combined.get(key)?.kilograms??0)+Math.round(row.tonnes*1000);
    if(kilograms>crop.kilograms){setError(`Las cantidades de ${crop.name} superan el saldo de ${tonnes(crop.kilograms/1000)} disponible en ese origen.`);return}
    combined.set(key,{storeId:row.source_id,cropKey:row.cropKey,kilograms});
   }
   if(sourcePlant){
    if(!detail.trim()){setError('Completá el comprador.');return}
   }else if(delivery){
    if(!plants.some(plant=>plant.id===destination)){setError('Elegí la planta de destino.');return}
    if(new Set(selections.map(row=>row.cropKey)).size>1){setError('Elegí el mismo cultivo en todos los orígenes del camión.');return}
   }else if(!detail.trim()||transfer&&!fixedDestinations.some(store=>store.id===destination)){
    setError('Completá el detalle y revisá el destino del traslado.');return;
   }
   for(const {storeId,cropKey,kilograms} of combined.values()){
    const crop=stock.get(storeId)?.get(cropKey);
    const portions=crop&&grainStockSources(storeId,crop,kilograms);
    if(!portions){setError('Revisá las toneladas disponibles de cada cultivo.');return}
    sources.push(...portions);
   }
   if(sources.length>100){setError('La operación supera el límite de 100 partidas de origen. Dividí la cantidad en dos o más operaciones.');return}
   operation={signature,id:crypto.randomUUID(),sources};
   attempt.current=operation;
  }
  working.current=true;setBusy(true);
  try{
   const {error}=await supabase.rpc('register_cometa_grain_batch',{...args,sources:operation.sources,operation_id:operation.id});
   if(error)throw error;
   if(!keepOpen){onSaved();return}
   attempt.current=null;
   setSavedTrucks(count=>count+1);
   setStockRefreshPending(true);
   try{await refreshAfterTruck()}
   catch{setError('El camión ya se guardó. No pude actualizar el stock para la próxima carga.')}
  }
  catch(err){setError((err as {message?:string}).message||'No se pudo guardar. Podés reintentar sin duplicar la extracción.')}
  finally{working.current=false;setBusy(false)}
 }
 return <div className="modal-backdrop stacked-modal"><section className="modal wide-modal cometa-grain-modal" role="dialog" aria-modal="true" aria-label={title}><div className="section-title"><h3>{title}</h3><button className="icon-button" disabled={busy} onClick={close} aria-label="Cerrar">X</button></div><form autoComplete="off" className="modal-form" onSubmit={save}><fieldset disabled={busy||stockRefreshPending} className="cometa-form-fields">{truckSale&&<p role="status">{savedTrucks>0?`Camiones registrados: ${savedTrucks}. `:null}<strong>Camión {savedTrucks+1}</strong></p>}<div className="form-grid"><label>Fecha<input type="date" required value={date} onChange={event=>setDate(event.target.value)}/></label>{sourcePlant?<p>Planta de origen <strong>{storeLabel(sourcePlant)}</strong></p>:<label>Operación<select aria-label="Operación" value={kind} onChange={event=>{setKind(event.target.value as ExtractionKind);setDestination('')}}><option value="sale">Venta de mercadería</option><option value="delivery">Entrega de mercadería a planta de acopio</option><option value="transfer">Traslado de mercadería a silos fijos</option></select></label>}{kind==='sale'?<div className="form-wide">
  <CometaContactInput id={contactId} label={sourcePlant?'Comprador':'Detalle / destino de la mercadería'} value={detail}
   contacts={sourcePlant?contactsForMovement(contacts,'income'):contacts} onChange={setDetail} required/>
 </div>:<label className="form-wide">{delivery?'Detalle (opcional)':'Detalle / destino de la mercadería'}
  <input autoComplete="off" required={!delivery} maxLength={200} value={detail} onChange={event=>setDetail(event.target.value)}/>
 </label>}
 <label className="form-wide">{sourcePlant?'Referencia (opcional)':'Camión / remito / referencia (opcional)'}<input autoComplete="off" maxLength={200} value={reference} onChange={event=>setReference(event.target.value)}/></label>{delivery&&<label className="form-wide">Planta de destino<select required value={destination} onChange={event=>setDestination(event.target.value)}>
  <option value="">Elegir planta</option>{plants.map(plant=><option key={plant.id} value={plant.id}>{plant.location===plant.name?plant.name:plant.name+' · '+plant.location}</option>)}
 </select>{!plants.length&&<small>Agregá una planta desde Acopio para registrar la entrega.</small>}</label>}
 {transfer&&<label className="form-wide">Silo fijo de destino<select aria-label="Silo fijo de destino" required value={destination} onChange={event=>setDestination(event.target.value)}><option value="">Elegir silo fijo</option>{fixedDestinations.map(store=><option key={store.id} value={store.id}>{storeOptionLabel(store,data)}</option>)}</select></label>}</div>
 {kind==='sale'&&contactError&&<p className="warning-box">No se pudieron cargar los contactos. Podés escribir el destino manualmente.</p>}
 <div className="section-title"><h4>{sourcePlant?'Mercadería a vender':'Orígenes de la mercadería'}</h4><button className="secondary-button" type="button" disabled={rows.length>=100} onClick={()=>setRows(current=>[...current,newOrigin()])}>{sourcePlant?'Agregar cultivo':'Agregar origen'}</button></div>
 <div className="cometa-split-list">{rows.map((row,index)=>{
  const crops=stock.get(row.source_id);
  const options=Array.from(crops?.values()??[]).sort((first,second)=>first.name.localeCompare(second.name,'es'));
  const selected=crops?.get(row.cropKey);
  return <section className="cometa-split" key={row.key} aria-label={(sourcePlant?'Cultivo ':'Origen ')+(index+1)}>
   {!sourcePlant&&<strong>Origen {index+1}</strong>}
   <div className="form-grid">
    {!sourcePlant&&<label>Almacenamiento de origen<select aria-label={'Almacenamiento de origen '+(index+1)} required value={row.source_id} onChange={event=>selectStore(row.key,event.target.value)}>
     <option value="">Elegir silo o silo bolsa</option>
     {([{kind:'silo',name:'Silos fijos'},{kind:'bag',name:'Silos bolsa'}] as const).map(group=><optgroup key={group.kind} label={group.name}>
      {availableStores.filter(store=>store.kind===group.kind).map(store=><option key={store.id} value={store.id}>{storeOptionLabel(store,data)}</option>)}
     </optgroup>)}
    </select></label>}
    <label>Cultivo<select aria-label={'Cultivo '+(index+1)} required value={row.cropKey} onChange={event=>change(row.key,{cropKey:event.target.value})}>
     <option value="">Elegir cultivo</option>
     {options.map(crop=><option key={crop.key} value={crop.key}>{crop.name} · {tonnes(crop.kilograms/1000)} disponibles</option>)}
    </select></label>
    <label>{delivery?'Toneladas cargadas':transfer?'Toneladas a trasladar':'Toneladas a vender'}<input autoComplete="off" inputMode="decimal" required value={row.amount} onChange={event=>change(row.key,{amount:event.target.value})} placeholder="Ej.: 10,500"/></label>
    {selected&&<p>Disponible: <strong>{tonnes(selected.kilograms/1000)}</strong></p>}
   </div>
   {transfer&&crops?.size&&<button type="button" className="small-button" onClick={()=>useWholeStore(row.key,row.source_id)}>Usar todo el stock del silo</button>}
   {rows.length>1&&<button className="small-button" type="button" onClick={()=>setRows(current=>current.filter(item=>item.key!==row.key))}>{sourcePlant?'Quitar cultivo':'Quitar origen'}</button>}
  </section>})}</div><strong className="cometa-extraction-total">{delivery?'Total cargado: ':transfer?'Total del traslado: ':'Total de la venta: '}{tonnes(total)}</strong><small>{delivery?'Cada camión admite un solo cultivo. En Historial de grano podés registrar la descarga y la merma para acreditar el saldo en la planta.':'Registra únicamente stock. Los ingresos de dinero se cargan manualmente en Caja.'}</small></fieldset>{error&&<p className="warning-box" role="alert">{error}</p>}<div className="modal-actions"><button className="secondary-button" type="button" disabled={busy} onClick={close}>{savedTrucks?'Cerrar':'Cancelar'}</button><button className="primary-button" type="submit" disabled={busy||stockRefreshPending}>{busy?'Guardando...':submitLabel}</button>{truckSale&&!stockRefreshPending&&<button className="secondary-button" type="submit" value="next-truck" disabled={busy}>Registrar y cargar otro camión</button>}{stockRefreshPending&&<button className="secondary-button" type="button" disabled={busy} onClick={retryStockRefresh}>Actualizar stock</button>}</div></form></section></div>;
}

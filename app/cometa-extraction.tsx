"use client";
import * as React from "react";
import {supabase} from "@/lib/supabase/client";
import {argentinaDay} from "@/lib/argentina-day";
import {availableGrainStores,grainStockByStore,grainStockSources,parseTonnes,storeLabel,storeOptionLabel,tonnes} from "@/lib/cometa-grain";
import type {GrainData,GrainSource,GrainStore} from "@/lib/cometa-grain";
import {contactsForMovement,type CometaContact} from "@/lib/cometa-contacts";
import {CometaContactInput} from "@/app/cometa-contact-input";
type ExtractionKind='sale'|'transfer'|'delivery';
type Truck={key:string;reference:string;rows:Source[]};
type TruckPayload={operation_id:string;reference:string;sources:GrainSource[]};
const truckLimit=100;
type Source={key:string;source_id:string;cropKey:string;amount:string};

export function CometaExtraction({organization,data,onClose,onSaved,contacts=[],contactError="",sourcePlant}:{sourcePlant?:GrainStore;organization:string;data:GrainData;onClose:()=>void;onSaved:()=>void;contacts?:CometaContact[];contactError?:string}){
 const stock=React.useMemo(()=>grainStockByStore(data),[data]);
 function soleCrop(storeId:string){
  const crops=stock.get(storeId);
  return crops?.size===1?crops.keys().next().value??'':'';
 }
 function newOrigin():Source{
  const source_id=sourcePlant?.id??'';
  return {key:crypto.randomUUID(),source_id,cropKey:soleCrop(source_id),amount:''};
 }
 const [date,setDate]=React.useState(argentinaDay),[kind,setKind]=React.useState<ExtractionKind>('sale'),[destination,setDestination]=React.useState(''),[detail,setDetail]=React.useState(''),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
 const newTruck=():Truck=>({key:crypto.randomUUID(),reference:'',rows:[newOrigin()]});
 const [trucks,setTrucks]=React.useState<Truck[]>(()=>[newTruck()]);
 const delivery=kind==='delivery',transfer=kind==='transfer',withTrucks=!sourcePlant&&!transfer;
 const groups=withTrucks?trucks:trucks.slice(0,1);
 const title=sourcePlant?'Venta desde planta':'Mover mercadería';
 const submitLabel=delivery?'Registrar entrega':transfer?'Registrar traslado':'Registrar venta';
 const activeStores=availableGrainStores(data);
 const plants=activeStores.filter(store=>store.kind==='plant');
 const contactId=React.useId();
 const working=React.useRef(false),attempt=React.useRef<{signature:string;trucks:TruckPayload[]}|null>(null);
 React.useEffect(()=>{setError('')},[trucks,date,kind,destination,detail]);
 const availableStores=activeStores.filter(store=>store.kind!=='plant'&&stock.has(store.id));
 const selectedStores=new Set(groups.flatMap(group=>group.rows.map(row=>row.source_id)));
 const fixedDestinations=activeStores.filter(store=>store.kind==='silo'&&!selectedStores.has(store.id));
 const truckTotal=(truck:Truck)=>truck.rows.reduce((sum,row)=>sum+Math.round((parseTonnes(row.amount)||0)*1000),0);
 const total=groups.reduce((sum,truck)=>sum+truckTotal(truck),0)/1000;
 function updateTruck(key:string,update:(truck:Truck)=>Truck){setTrucks(current=>current.map(truck=>truck.key===key?update(truck):truck))}
 function setReference(key:string,reference:string){updateTruck(key,truck=>({...truck,reference}))}
 function updateRows(key:string,update:(rows:Source[])=>Source[]){updateTruck(key,truck=>({...truck,rows:update(truck.rows)}))}
 function change(truckKey:string,key:string,values:Partial<Source>){updateRows(truckKey,rows=>rows.map(row=>row.key===key?{...row,...values}:row))}
 function selectStore(truckKey:string,key:string,id:string){change(truckKey,key,{source_id:id,cropKey:soleCrop(id),amount:''});if(id===destination)setDestination('')}
 function useWholeStore(truckKey:string,key:string,id:string){
  const crops=Array.from(stock.get(id)?.values()??[]);
  const others=trucks.find(truck=>truck.key===truckKey)!.rows.filter(row=>row.source_id!==id);
  if(others.length+crops.length>truckLimit){setError('Dividí el traslado en varias operaciones para incluir todos los orígenes.');return}
  updateRows(truckKey,()=>[...others,...crops.map((crop,index)=>({key:index===0?key:crypto.randomUUID(),source_id:id,cropKey:crop.key,amount:String(crop.kilograms/1000).replace('.',',')}))]);
 }
 async function save(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();if(working.current||!supabase)return;setError('');
  const args={target_organization_id:organization,entry_date:date,entry_kind:kind,destination_store_id:kind==='sale'?null:destination,entry_detail:detail.trim()};
  const selections=groups.map(truck=>({reference:truck.reference.trim(),rows:truck.rows.map(({source_id,cropKey,amount})=>({source_id,cropKey,tonnes:parseTonnes(amount)}))}));
  const signature=JSON.stringify({args,selections});
  let operation=attempt.current;
  if(operation?.signature!==signature){
   if(delivery&&!plants.some(plant=>plant.id===destination)){setError('Elegí la planta de destino.');return}
   if(!delivery&&(!detail.trim()||transfer&&!fixedDestinations.some(store=>store.id===destination))){
    setError(sourcePlant?'Completá el comprador.':'Completá el detalle y revisá el destino.');return;
   }
   // Share the remaining balance across trucks, preserving the original harvest of every portion.
   const remaining=new Map<string,number>();
   const payload:TruckPayload[]=[];
   for(const [index,truck] of selections.entries()){
    const prefix=withTrucks?`Camión ${index+1}: `:'';
    if(delivery&&new Set(truck.rows.map(row=>row.cropKey)).size>1){setError(prefix+'Elegí un solo cultivo.');return}
    const sources=new Map<string,GrainSource>();
    for(const row of truck.rows){
     const crop=stock.get(row.source_id)?.get(row.cropKey);
     if(row.tonnes===null||!crop){setError(prefix+'Completá el cultivo y las toneladas de cada origen.');return}
     const partKey=(id:string)=>JSON.stringify([row.source_id,id]);
     const parts=crop.parts.map(part=>({...part,kilograms:remaining.get(partKey(part.harvestId))??part.kilograms}));
     const kilograms=parts.reduce((sum,part)=>sum+part.kilograms,0);
     const portions=grainStockSources(row.source_id,{...crop,parts:parts.filter(part=>part.kilograms>0),kilograms},Math.round(row.tonnes*1000));
     if(!portions){setError(prefix+`Saldo insuficiente de ${crop.name}: quedan ${tonnes(kilograms/1000)} disponibles en ese origen.`);return}
     for(const part of portions){
      const key=partKey(part.harvest_id),used=Math.round(part.tonnes*1000);
      remaining.set(key,(remaining.get(key)??parts.find(item=>item.harvestId===part.harvest_id)!.kilograms)-used);
      const previous=sources.get(key);
      sources.set(key,{...part,tonnes:((previous?Math.round(previous.tonnes*1000):0)+used)/1000});
     }
    }
    if(sources.size>truckLimit){setError(prefix+'La operación supera el límite de 100 partidas de origen.');return}
    payload.push({operation_id:crypto.randomUUID(),reference:truck.reference,sources:[...sources.values()]});
   }
   operation={signature,trucks:payload};
   attempt.current=operation;
  }
  working.current=true;setBusy(true);
  try{
   const first=operation.trucks[0];
   const {error}=operation.trucks.length===1
    ?await supabase.rpc('register_cometa_grain_batch',{...args,sources:first.sources,operation_id:first.operation_id,entry_reference:first.reference})
    :await supabase.rpc('register_cometa_grain_trucks',{...args,trucks:operation.trucks});
   if(error)throw error;
   onSaved();
  }
  catch(err){setError((err as {message?:string}).message||'No se pudo guardar. Podés reintentar sin duplicar la carga.')}
  finally{working.current=false;setBusy(false)}
 }
 return <div className="modal-backdrop stacked-modal"><section className="modal wide-modal cometa-grain-modal" role="dialog" aria-modal="true" aria-label={title}><div className="section-title"><h3>{title}</h3><button className="icon-button" disabled={busy} onClick={onClose} aria-label="Cerrar">X</button></div><form autoComplete="off" className="modal-form" onSubmit={save}><fieldset disabled={busy} className="cometa-form-fields"><div className="form-grid"><label>Fecha<input type="date" required value={date} onChange={event=>setDate(event.target.value)}/></label>{sourcePlant?<p>Planta de origen <strong>{storeLabel(sourcePlant)}</strong></p>:<label>Operación<select aria-label="Operación" value={kind} onChange={event=>{setKind(event.target.value as ExtractionKind);setDestination('')}}><option value="sale">Venta de mercadería</option><option value="delivery">Entrega de mercadería a planta de acopio</option><option value="transfer">Traslado de mercadería a silos fijos</option></select></label>}{kind==='sale'?<div className="form-wide">
  <CometaContactInput id={contactId} label={sourcePlant?'Comprador':'Detalle / destino de la mercadería'} value={detail}
   contacts={sourcePlant?contactsForMovement(contacts,'income'):contacts} onChange={setDetail} required/>
 </div>:<label className="form-wide">{delivery?'Detalle (opcional)':'Detalle / destino de la mercadería'}
  <input autoComplete="off" required={!delivery} maxLength={200} value={detail} onChange={event=>setDetail(event.target.value)}/>
 </label>}
 {!withTrucks&&<label className="form-wide">Referencia (opcional)<input maxLength={200} value={groups[0].reference} onChange={event=>setReference(groups[0].key,event.target.value)}/></label>}{delivery&&<label className="form-wide">Planta de destino<select required value={destination} onChange={event=>setDestination(event.target.value)}>
  <option value="">Elegir planta</option>{plants.map(plant=><option key={plant.id} value={plant.id}>{plant.location===plant.name?plant.name:plant.name+' · '+plant.location}</option>)}
 </select>{!plants.length&&<small>Agregá una planta desde Acopio para registrar la entrega.</small>}</label>}
 {transfer&&<label className="form-wide">Silo fijo de destino<select aria-label="Silo fijo de destino" required value={destination} onChange={event=>setDestination(event.target.value)}><option value="">Elegir silo fijo</option>{fixedDestinations.map(store=><option key={store.id} value={store.id}>{storeOptionLabel(store,data)}</option>)}</select></label>}</div>
 {kind==='sale'&&contactError&&<p className="warning-box">No se pudieron cargar los contactos. Podés escribir el destino manualmente.</p>}
 {withTrucks&&<div className="section-title"><h4>Camiones</h4><button className="secondary-button" type="button" disabled={trucks.length>=truckLimit} onClick={()=>setTrucks(current=>[...current,newTruck()])}>Agregar camión</button></div>}
 {groups.map((truck,index)=><div className={withTrucks?'cometa-harvest-trucks':''} key={truck.key} role={withTrucks?'group':undefined} aria-label={withTrucks?'Camión '+(index+1):undefined}>
  {withTrucks&&<><div className="section-title"><strong>Camión {index+1} · {tonnes(truckTotal(truck)/1000)}</strong>{trucks.length>1&&<button className="circle-icon-button danger-outline-button" type="button" aria-label={'Quitar camión '+(index+1)} title="Quitar camión" onClick={()=>setTrucks(current=>current.filter(item=>item.key!==truck.key))}>×</button>}</div>
  <label className="field">Patente / remito (opcional)<input maxLength={200} value={truck.reference} onChange={event=>setReference(truck.key,event.target.value)}/></label></>}
  <div className="section-title"><h4>{sourcePlant?'Mercadería a vender':'Orígenes de la mercadería'}</h4><button className="small-button" type="button" disabled={truck.rows.length>=truckLimit} onClick={()=>updateRows(truck.key,rows=>[...rows,newOrigin()])}>{sourcePlant?'Agregar cultivo':'Agregar origen'}</button></div>
 <div className="cometa-split-list">{truck.rows.map((row,index)=>{
  const crops=stock.get(row.source_id);
  const options=Array.from(crops?.values()??[]).sort((first,second)=>first.name.localeCompare(second.name,'es'));
  const selected=crops?.get(row.cropKey);
  return <section className="cometa-split" key={row.key} aria-label={(sourcePlant?'Cultivo ':'Origen ')+(index+1)}>
   {!sourcePlant&&<strong>Origen {index+1}</strong>}
   <div className="form-grid">
    {!sourcePlant&&<label>Almacenamiento de origen<select aria-label={'Almacenamiento de origen '+(index+1)} required value={row.source_id} onChange={event=>selectStore(truck.key,row.key,event.target.value)}>
     <option value="">Elegir silo o silo bolsa</option>
     {([{kind:'silo',name:'Silos fijos'},{kind:'bag',name:'Silos bolsa'}] as const).map(group=><optgroup key={group.kind} label={group.name}>
      {availableStores.filter(store=>store.kind===group.kind).map(store=><option key={store.id} value={store.id}>{storeOptionLabel(store,data)}</option>)}
     </optgroup>)}
    </select></label>}
    <label>Cultivo<select aria-label={'Cultivo '+(index+1)} required value={row.cropKey} onChange={event=>change(truck.key,row.key,{cropKey:event.target.value})}>
     <option value="">Elegir cultivo</option>
     {options.map(crop=><option key={crop.key} value={crop.key}>{crop.name} · {tonnes(crop.kilograms/1000)} disponibles</option>)}
    </select></label>
    <label>{delivery?'Toneladas cargadas':transfer?'Toneladas a trasladar':'Toneladas a vender'}<input autoComplete="off" inputMode="decimal" required value={row.amount} onChange={event=>change(truck.key,row.key,{amount:event.target.value})} placeholder="Ej.: 10,500"/></label>
    {selected&&<p>Disponible: <strong>{tonnes(selected.kilograms/1000)}</strong></p>}
   </div>
   {transfer&&crops?.size&&<button type="button" className="small-button" onClick={()=>useWholeStore(truck.key,row.key,row.source_id)}>Usar todo el stock del silo</button>}
   {truck.rows.length>1&&<button className="small-button" type="button" onClick={()=>updateRows(truck.key,current=>current.filter(item=>item.key!==row.key))}>{sourcePlant?'Quitar cultivo':'Quitar origen'}</button>}
  </section>})}</div>
 </div>)}
 <strong className="cometa-extraction-total">{delivery?'Total cargado: ':transfer?'Total del traslado: ':'Total de la venta: '}{tonnes(total)}</strong><small>{delivery?'Cada camión admite un solo cultivo. En Historial de grano podés registrar la descarga y la merma para acreditar el saldo en la planta.':'Registra únicamente stock. Los ingresos de dinero se cargan manualmente en Caja.'}</small></fieldset>{error&&<p className="warning-box" role="alert">{error}</p>}<div className="modal-actions"><button className="secondary-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="primary-button" type="submit" disabled={busy}>{busy?'Guardando...':submitLabel}</button></div></form></section></div>;
}

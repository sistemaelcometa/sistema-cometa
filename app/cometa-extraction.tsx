"use client";
import * as React from "react";
import {supabase} from "@/lib/supabase/client";
import {argentinaDay} from "@/lib/argentina-day";
import {availableGrainStores,harvestLabel,parseTonnes,plantSaleLots,plantSaleSources,storeLabel,storeOptionLabel,tonnes} from "@/lib/cometa-grain";
import type {GrainData,GrainStore} from "@/lib/cometa-grain";
import {contactsForMovement,type CometaContact} from "@/lib/cometa-contacts";
import {CometaContactInput} from "@/app/cometa-contact-input";
type ExtractionKind='sale'|'transfer'|'delivery';
type Source={key:string;source_id:string;partId:string;amount:string};
type GrainSource={source_id:string;harvest_id:string;tonnes:number};
const newSource=():Source=>({key:crypto.randomUUID(),source_id:'',partId:'',amount:''});

export function CometaExtraction({organization,data,onClose,onSaved,contacts=[],contactError="",sourcePlant}:{sourcePlant?:GrainStore;organization:string;data:GrainData;onClose:()=>void;onSaved:()=>void;contacts?:CometaContact[];contactError?:string}){
 const balances=data.balances.filter(row=>Number(row.tonnes)>0);
 const plantLots=sourcePlant?plantSaleLots(data,sourcePlant.id):[];
 const plantLotsById=new Map(plantLots.map(lot=>[lot.id,lot]));
 function newOrigin(){
  if(!sourcePlant)return newSource();
  return {...newSource(),source_id:sourcePlant.id,partId:plantLots.length===1?plantLots[0].id:''};
 }
 const [date,setDate]=React.useState(argentinaDay),[kind,setKind]=React.useState<ExtractionKind>('sale'),[destination,setDestination]=React.useState(''),[detail,setDetail]=React.useState(''),[reference,setReference]=React.useState(''),[rows,setRows]=React.useState<Source[]>(()=>[newOrigin()]),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
 const delivery=kind==='delivery',transfer=kind==='transfer';
 const title=sourcePlant?'Venta desde planta':'Mover mercadería';
 const submitLabel=delivery?'Registrar entrega':transfer?'Registrar traslado':'Registrar venta';
 const activeStores=availableGrainStores(data);
 const plants=activeStores.filter(store=>store.kind==='plant');
 const contactId=React.useId();
 const working=React.useRef(false),attempt=React.useRef<{signature:string;id:string;sources:GrainSource[]}|null>(null);
 React.useEffect(()=>{setError('')},[rows,date,kind,destination,detail,reference]);
 const availableStores=data.stores.filter(store=>store.kind!=='plant'&&balances.some(row=>row.store_id===store.id)),selectedStores=new Set(rows.map(row=>row.source_id));
 const fixedDestinations=activeStores.filter(store=>store.kind==='silo'&&!selectedStores.has(store.id));
 const total=rows.reduce((sum,row)=>sum+Math.round((parseTonnes(row.amount)||0)*1000),0)/1000;
 function change(key:string,values:Partial<Source>){setRows(current=>current.map(row=>row.key===key?{...row,...values}:row))}
 function selectStore(key:string,id:string){const origins=balances.filter(row=>row.store_id===id);change(key,{source_id:id,partId:origins.length===1?origins[0].harvest_id:'',amount:''});if(id===destination)setDestination('')}
 function useWholeStore(key:string,id:string){
  const origins=balances.filter(row=>row.store_id===id),others=rows.filter(row=>row.key!==key&&row.source_id!==id);
  if(others.length+origins.length>100){setError('La operación admite hasta 100 partidas. Dividí el traslado en varias operaciones.');return}
  setRows([...others,...origins.map((row,index)=>({key:index===0?key:crypto.randomUUID(),source_id:id,partId:row.harvest_id,amount:String(Number(row.tonnes)).replace('.',',')}))]);setError('');
 }
 async function save(event:React.FormEvent){
  event.preventDefault();if(working.current||!supabase)return;setError('');
  const args={target_organization_id:organization,entry_date:date,entry_kind:kind,destination_store_id:kind==='sale'?null:destination,entry_detail:detail.trim(),entry_reference:reference.trim()};
  const selections=rows.map(({source_id,partId,amount})=>({source_id,partId,tonnes:parseTonnes(amount)}));
  const signature=JSON.stringify({args,selections});
  let operation=attempt.current;
  if(operation?.signature!==signature){
   const combined=new Map<string,number>();
   const sources:GrainSource[]=[];
   for(const row of selections){
    const balance=balances.find(item=>item.store_id===row.source_id&&item.harvest_id===row.partId);
    const available=sourcePlant?plantLotsById.get(row.partId)?.kilograms:balance&&Math.round(Number(balance.tonnes)*1000);
    if(row.tonnes===null||available===undefined){
     setError('Completá la partida y las toneladas de cada origen.');return;
    }
    const key=sourcePlant?row.partId:JSON.stringify([row.source_id,row.partId]);
    const used=(combined.get(key)||0)+Math.round(row.tonnes*1000);
    if(used>available){setError('Las cantidades seleccionadas superan las toneladas disponibles de una partida.');return}
    combined.set(key,used);
    if(!sourcePlant)sources.push({source_id:row.source_id,harvest_id:row.partId,tonnes:row.tonnes});
   }
   if(sourcePlant){
    if(!detail.trim()){setError('Completá el comprador.');return}
    for(const lot of plantLots){
     const amount=combined.get(lot.id);
     if(amount===undefined)continue;
     const portions=plantSaleSources(sourcePlant.id,lot.parts,amount);
     if(!portions){setError('Las cantidades seleccionadas superan las toneladas disponibles de una partida.');return}
     sources.push(...portions);
    }
    if(sources.length>100){setError('La venta admite hasta 100 partidas. Dividila en dos o más operaciones.');return}
   }else if(delivery){
    if(!plants.some(plant=>plant.id===destination)){setError('Elegí la planta de destino.');return}
   }else if(!detail.trim()||transfer&&!fixedDestinations.some(store=>store.id===destination)){
    setError('Completá el detalle y revisá el destino del traslado.');return;
   }
   operation={signature,id:crypto.randomUUID(),sources};
   attempt.current=operation;
  }
  working.current=true;setBusy(true);
  try{const {error}=await supabase.rpc('register_cometa_grain_batch',{...args,sources:operation.sources,operation_id:operation.id});if(error)throw error;onSaved()}
  catch(err){setError((err as {message?:string}).message||'No se pudo guardar. Podés reintentar sin duplicar la extracción.')}
  finally{working.current=false;setBusy(false)}
 }
 return <div className="modal-backdrop stacked-modal"><section className="modal wide-modal cometa-grain-modal" role="dialog" aria-modal="true" aria-label={title}><div className="section-title"><h3>{title}</h3><button className="icon-button" disabled={busy} onClick={onClose} aria-label="Cerrar">X</button></div><form autoComplete="off" className="modal-form" onSubmit={save}><fieldset disabled={busy} className="cometa-form-fields"><div className="form-grid"><label>Fecha<input type="date" required value={date} onChange={event=>setDate(event.target.value)}/></label>{sourcePlant?<p>Planta de origen <strong>{storeLabel(sourcePlant)}</strong></p>:<label>Operación<select aria-label="Operación" value={kind} onChange={event=>{setKind(event.target.value as ExtractionKind);setDestination('')}}><option value="sale">Venta de mercadería</option><option value="delivery">Entrega de mercadería a planta de acopio</option><option value="transfer">Traslado de mercadería a silos fijos</option></select></label>}{kind==='sale'?<div className="form-wide">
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
 <div className="section-title"><h4>Orígenes de la mercadería</h4><button className="secondary-button" type="button" disabled={rows.length>=100} onClick={()=>setRows(current=>[...current,newOrigin()])}>Agregar origen</button></div><div className="cometa-split-list">{rows.map((row,index)=>{const origins=sourcePlant
  ?plantLots.map(lot=>({id:lot.id,label:lot.label+' · '+tonnes(lot.kilograms/1000)+' disponibles',tonnes:lot.kilograms/1000}))
  :balances.filter(item=>item.store_id===row.source_id).map(item=>({id:item.harvest_id,label:harvestLabel(data.harvests.find(harvest=>harvest.id===item.harvest_id)),tonnes:item.tonnes}));
  const balance=origins.find(item=>item.id===row.partId);
  return <section className="cometa-split" key={row.key} aria-label={'Origen '+(index+1)}><strong>Origen {index+1}</strong><div className="form-grid">{!sourcePlant&&<label>Almacenamiento de origen<select aria-label={'Almacenamiento de origen '+(index+1)} required value={row.source_id} onChange={event=>selectStore(row.key,event.target.value)}><option value="">Elegir silo o silo bolsa</option>{([{kind:'silo',name:'Silos fijos'},{kind:'bag',name:'Silos bolsa'}] as const).map(group=><optgroup key={group.kind} label={group.name}>{availableStores.filter(store=>store.kind===group.kind).map(store=><option key={store.id} value={store.id}>{storeOptionLabel(store,data)}</option>)}</optgroup>)}</select></label>}<label>Cultivo / partida<select aria-label={'Cultivo / partida '+(index+1)} required value={row.partId} onChange={event=>change(row.key,{partId:event.target.value})}><option value="">Elegir cultivo, lote y campaña</option>{origins.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label><label>{delivery?'Toneladas cargadas':transfer?'Toneladas a trasladar':'Toneladas a vender'}<input autoComplete="off" inputMode="decimal" required value={row.amount} onChange={event=>change(row.key,{amount:event.target.value})} placeholder="Ej.: 10,500"/></label><p>Disponible: <strong>{balance?tonnes(balance.tonnes):'Elegí una partida'}</strong></p></div>{kind==='transfer'&&row.source_id&&<button type="button" className="small-button" onClick={()=>useWholeStore(row.key,row.source_id)}>Usar todo el stock del silo</button>}{rows.length>1&&<button className="small-button" type="button" onClick={()=>setRows(current=>current.filter(item=>item.key!==row.key))}>Quitar origen</button>}</section>})}</div><strong className="cometa-extraction-total">{delivery?'Total cargado: ':transfer?'Total del traslado: ':'Total de la venta: '}{tonnes(total)}</strong><small>{delivery?'Cada camión admite un solo cultivo. En Historial de grano podés registrar la descarga y la merma para acreditar el saldo en la planta.':'Registra únicamente stock. Los ingresos de dinero se cargan manualmente en Caja.'}</small></fieldset>{error&&<p className="warning-box" role="alert">{error}</p>}<div className="modal-actions"><button className="secondary-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="primary-button" type="submit" disabled={busy}>{busy?'Guardando...':submitLabel}</button></div></form></section></div>;
}

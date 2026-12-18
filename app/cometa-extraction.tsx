"use client";
import * as React from "react";
import {supabase} from "@/lib/supabase/client";
import {argentinaDay} from "@/lib/argentina-day";
import {availableGrainStores,harvestLabel,parseTonnes,storeLabel,storeOptionLabel,tonnes} from "@/lib/cometa-grain";
import type {GrainData,GrainStore} from "@/lib/cometa-grain";
import {contactsForMovement,type CometaContact} from "@/lib/cometa-contacts";
import {CometaContactInput} from "@/app/cometa-contact-input";
type ExtractionKind='sale'|'transfer'|'delivery';
type Source={key:string;source_id:string;harvest_id:string;amount:string};
const newSource=():Source=>({key:crypto.randomUUID(),source_id:'',harvest_id:'',amount:''});

export function CometaExtraction({organization,data,onClose,onSaved,contacts=[],contactError="",initialKind='sale',sourcePlant}:{initialKind?:ExtractionKind;sourcePlant?:GrainStore;organization:string;data:GrainData;onClose:()=>void;onSaved:()=>void;contacts?:CometaContact[];contactError?:string}){
 const balances=data.balances.filter(row=>Number(row.tonnes)>0);
 function newOrigin(){
  if(!sourcePlant)return newSource();
  const origins=balances.filter(row=>row.store_id===sourcePlant.id);
  return {...newSource(),source_id:sourcePlant.id,harvest_id:origins.length===1?origins[0].harvest_id:''};
 }
 const [date,setDate]=React.useState(argentinaDay),[kind,setKind]=React.useState<ExtractionKind>(initialKind),[destination,setDestination]=React.useState(''),[detail,setDetail]=React.useState(''),[reference,setReference]=React.useState(''),[rows,setRows]=React.useState<Source[]>(()=>[newOrigin()]),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
 const delivery=kind==='delivery',transfer=kind==='transfer';
 const title=sourcePlant?'Venta desde planta':delivery?'Entregar a planta':transfer?'Trasladar mercadería':'Extraer mercadería';
 const submitLabel=sourcePlant?'Registrar venta':delivery?'Registrar entrega':transfer?'Registrar traslado':'Registrar extracción';
 const plants=availableGrainStores(data).filter(store=>store.kind==='plant');
 const contactList=React.useId();
 const working=React.useRef(false),attempt=React.useRef<{signature:string;id:string}|null>(null);
 React.useEffect(()=>{setError('')},[rows,date,kind,destination,detail,reference]);
 const availableStores=data.stores.filter(store=>store.kind!=='plant'&&balances.some(row=>row.store_id===store.id)),selectedStores=new Set(rows.map(row=>row.source_id));
 const total=rows.reduce((sum,row)=>sum+Math.round((parseTonnes(row.amount)||0)*1000),0)/1000;
 function change(key:string,values:Partial<Source>){setRows(current=>current.map(row=>row.key===key?{...row,...values}:row))}
 function selectStore(key:string,id:string){const origins=balances.filter(row=>row.store_id===id);change(key,{source_id:id,harvest_id:origins.length===1?origins[0].harvest_id:'',amount:''});if(id===destination)setDestination('')}
 function useWholeStore(key:string,id:string){
  const origins=balances.filter(row=>row.store_id===id),others=rows.filter(row=>row.key!==key&&row.source_id!==id);
  if(others.length+origins.length>100){setError('La operación admite hasta 100 partidas. Dividí el traslado en varias operaciones.');return}
  setRows([...others,...origins.map((row,index)=>({key:index===0?key:crypto.randomUUID(),source_id:id,harvest_id:row.harvest_id,amount:String(Number(row.tonnes)).replace('.',',')}))]);setError('');
 }
 async function save(event:React.FormEvent){
  event.preventDefault();if(working.current||!supabase)return;setError('');
  const combined=new Map<string,number>();
  for(const row of rows){const amount=parseTonnes(row.amount),balance=balances.find(item=>item.store_id===row.source_id&&item.harvest_id===row.harvest_id);if(amount===null||!balance){setError('Completá el almacenamiento, la partida y las toneladas de cada origen.');return}const key=row.source_id+'/'+row.harvest_id,used=(combined.get(key)||0)+Math.round(amount*1000);combined.set(key,used);if(used>Math.round(Number(balance.tonnes)*1000)){setError('Las cantidades seleccionadas superan las toneladas disponibles de una partida.');return}}
  if(sourcePlant&&!detail.trim()){setError('Completá el comprador.');return}
  if(delivery){
   if(!plants.some(plant=>plant.id===destination)||!reference.trim()){setError('Elegí la planta e identificá el camión.');return}
  }else if(!detail.trim()||transfer&&(!destination||selectedStores.has(destination))){
   setError('Completá el detalle y revisá el destino del traslado.');return;
  }
  const args={target_organization_id:organization,entry_date:date,entry_kind:kind,sources:rows.map(row=>({source_id:row.source_id,harvest_id:row.harvest_id,tonnes:parseTonnes(row.amount)})),destination_store_id:kind==='sale'?null:destination,entry_detail:detail.trim(),entry_reference:reference.trim()};
  const signature=JSON.stringify(args);if(attempt.current?.signature!==signature)attempt.current={signature,id:crypto.randomUUID()};working.current=true;setBusy(true);
  try{const {error}=await supabase.rpc('register_cometa_grain_batch',{...args,operation_id:attempt.current.id});if(error)throw error;onSaved()}
  catch(err){setError((err as {message?:string}).message||'No se pudo guardar. Podés reintentar sin duplicar la extracción.')}
  finally{working.current=false;setBusy(false)}
 }
 return <div className="modal-backdrop stacked-modal"><section className="modal wide-modal cometa-grain-modal" role="dialog" aria-modal="true" aria-label={title}><div className="section-title"><h3>{title}</h3><button className="icon-button" disabled={busy} onClick={onClose} aria-label="Cerrar">X</button></div><form autoComplete="off" className="modal-form" onSubmit={save}><fieldset disabled={busy} className="cometa-form-fields"><div className="form-grid"><label>Fecha<input type="date" required value={date} onChange={event=>setDate(event.target.value)}/></label>{sourcePlant?<p>Planta de origen <strong>{storeLabel(sourcePlant)}</strong></p>:<label>Operación<select aria-label="Operación" value={kind} onChange={event=>{setKind(event.target.value as ExtractionKind);setDestination('')}}><option value="sale">Salida de mercadería</option><option value="transfer">Traslado entre silos</option><option value="delivery">Entrega a planta</option></select></label>}{sourcePlant?<div className="form-wide"><CometaContactInput id={contactList+'-buyer'} label="Comprador" value={detail} contacts={contactsForMovement(contacts,'income')} onChange={setDetail}/></div>:delivery?<label className="form-wide">Detalle (opcional)<input autoComplete="off" maxLength={200} value={detail} onChange={event=>setDetail(event.target.value)}/></label>:<label className="form-wide">Detalle / destino de la mercadería<input aria-label="Detalle / destino de la mercadería" autoComplete="off" list={kind==='sale'?contactList:undefined} required maxLength={200} value={detail} onChange={event=>setDetail(event.target.value)} placeholder="Contacto, entrega a proveedor o motivo de la salida"/></label>}<label className="form-wide">Camión / remito / referencia<input autoComplete="off" required={delivery} maxLength={200} value={reference} onChange={event=>setReference(event.target.value)}/></label>{delivery&&<label className="form-wide">Planta de destino<select required value={destination} onChange={event=>setDestination(event.target.value)}>
  <option value="">Elegir planta</option>{plants.map(plant=><option key={plant.id} value={plant.id}>{plant.location===plant.name?plant.name:plant.name+' · '+plant.location}</option>)}
 </select>{!plants.length&&<small>Agregá una planta desde Acopio para registrar la entrega.</small>}</label>}
 {transfer&&<label className="form-wide">Almacenamiento de destino<select aria-label="Almacenamiento de destino" required value={destination} onChange={event=>setDestination(event.target.value)}><option value="">Elegir destino</option>{availableGrainStores(data).filter(store=>store.kind!=='plant'&&!selectedStores.has(store.id)).map(store=><option key={store.id} value={store.id}>{storeOptionLabel(store,data)}</option>)}</select></label>}</div>
 {kind==='sale'&&<>{!sourcePlant&&<datalist id={contactList}>{contacts.map(contact=><option key={contact.id} value={contact.name}>{contact.tax_id||contact.contact}</option>)}</datalist>}{contactError&&<p className="warning-box">No se pudieron cargar los contactos. Podés escribir el destino manualmente.</p>}</>}
 <div className="section-title"><h4>Orígenes de la mercadería</h4><button className="secondary-button" type="button" disabled={rows.length>=100} onClick={()=>setRows(current=>[...current,newOrigin()])}>Agregar origen</button></div><div className="cometa-split-list">{rows.map((row,index)=>{const origins=balances.filter(item=>item.store_id===row.source_id),balance=origins.find(item=>item.harvest_id===row.harvest_id);return <section className="cometa-split" key={row.key} aria-label={'Origen '+(index+1)}><strong>Origen {index+1}</strong><div className="form-grid">{!sourcePlant&&<label>Almacenamiento de origen<select aria-label={'Almacenamiento de origen '+(index+1)} required value={row.source_id} onChange={event=>selectStore(row.key,event.target.value)}><option value="">Elegir silo o silo bolsa</option>{([{kind:'silo',name:'Silos fijos'},{kind:'bag',name:'Silos bolsa'}] as const).map(group=><optgroup key={group.kind} label={group.name}>{availableStores.filter(store=>store.kind===group.kind).map(store=><option key={store.id} value={store.id}>{storeOptionLabel(store,data)}</option>)}</optgroup>)}</select></label>}<label>Cultivo / partida<select aria-label={'Cultivo / partida '+(index+1)} required value={row.harvest_id} onChange={event=>change(row.key,{harvest_id:event.target.value})}><option value="">Elegir cultivo, lote y campaña</option>{origins.map(item=><option key={item.harvest_id} value={item.harvest_id}>{harvestLabel(data.harvests.find(harvest=>harvest.id===item.harvest_id))}</option>)}</select></label><label>{sourcePlant?'Toneladas a vender':delivery?'Toneladas cargadas':transfer?'Toneladas a trasladar':'Toneladas a extraer'}<input autoComplete="off" inputMode="decimal" required value={row.amount} onChange={event=>change(row.key,{amount:event.target.value})} placeholder="Ej.: 10,500"/></label><p>Disponible: <strong>{balance?tonnes(balance.tonnes):'Elegí una partida'}</strong></p></div>{kind==='transfer'&&row.source_id&&<button type="button" className="small-button" onClick={()=>useWholeStore(row.key,row.source_id)}>Usar todo el stock del silo</button>}{rows.length>1&&<button className="small-button" type="button" onClick={()=>setRows(current=>current.filter(item=>item.key!==row.key))}>Quitar origen</button>}</section>})}</div><strong className="cometa-extraction-total">{sourcePlant?'Total de la venta: ':delivery?'Total cargado: ':transfer?'Total del traslado: ':'Total de la extracción: '}{tonnes(total)}</strong><small>{delivery?'Cada camión admite un solo cultivo. En Historial de grano podés registrar la descarga y la merma para acreditar el saldo en la planta.':'Registra únicamente stock. Los ingresos de dinero se cargan manualmente en Caja.'}</small></fieldset>{error&&<p className="warning-box" role="alert">{error}</p>}<div className="modal-actions"><button className="secondary-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="primary-button" type="submit" disabled={busy}>{busy?'Guardando...':submitLabel}</button></div></form></section></div>;
}

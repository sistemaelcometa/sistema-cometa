"use client";

import * as React from "react";
import {supabase} from "@/lib/supabase/client";
import {grainEventName,groupGrainEvents,harvestLotKey,kilograms,loadedKilograms,storeLabel} from "@/lib/cometa-grain";
import type {GrainData,GrainEvent,GrainStore,Harvest} from "@/lib/cometa-grain";

const dateLabel=(date:string)=>date.slice(2).split('-').reverse().join('/');

function movementCode(event:GrainEvent,source?:GrainStore,destination?:GrainStore){
 if(event.request?.stock_clear)return 'LS';
 if(event.kind==='deposit')return destination?.kind==='bag'?'SB':'SF';
 if(event.kind==='sale')return source?.kind==='plant'?'VP':'EX';
 return {delivery:'EP',direct_sale:'VD',transfer:'TR'}[event.kind];
}

export function CometaHarvestHistory({data,lot,organization,canWrite,onClose,onChanged}:{
 data:GrainData;lot:Harvest;organization:string;canWrite:boolean;onClose:()=>void;onChanged:()=>void;
}){
 const dialog=React.useRef<HTMLDialogElement>(null);
 const cancelButton=React.useRef<HTMLButtonElement>(null);
 const working=React.useRef(false);
 const [selected,setSelected]=React.useState<GrainEvent|null>(null);
 const [saving,setSaving]=React.useState(false),[error,setError]=React.useState('');
 React.useEffect(()=>{
  const element=dialog.current;
  element?.showModal();
  return()=>{element?.close()};
 },[]);
 React.useEffect(()=>{if(selected)cancelButton.current?.focus()},[selected]);

 const lotKey=harvestLotKey(lot.field_id,lot.campaign,lot.crop);
 const ids=new Set(data.harvests.filter(row=>harvestLotKey(row.field_id,row.campaign,row.crop)===lotKey).map(row=>row.id));
 const events=data.events.filter(row=>ids.has(row.harvest_id));
 const receipts=new Map(events.flatMap(row=>row.receipt_for_event_id&&!row.voided_at?[[row.receipt_for_event_id,row] as const]:[]));
 const groups=groupGrainEvents(events.filter(row=>!row.receipt_for_event_id&&!row.voided_at));
 const stores=new Map(data.stores.map(store=>[store.id,store]));
 const storageLabel=(id:string)=>stores.has(id)?storeLabel(stores.get(id)):'Almacenamiento';
 const originalDestination=selected&&selected.operation_id===selected.harvest_id;
 const includesOtherLots=selected&&!originalDestination&&data.events.some(row=>
  row.operation_id===selected.operation_id&&!row.voided_at&&!ids.has(row.harvest_id));

 function cancelSelection(){
  setSelected(null);
  setError('');
 }
 async function voidMovement(){
  if(!supabase||!selected||working.current)return;
  working.current=true;
  setSaving(true);
  setError('');
  try{
   const result=await supabase.rpc('void_cometa_harvest_history_movement',{
    target_organization_id:organization,target_event_id:selected.id,
   });
   if(result.error)throw result.error;
   cancelSelection();
   onChanged();
  }catch(err){setError((err as {message?:string})?.message||'No se pudo anular el movimiento.')}
  finally{working.current=false;setSaving(false)}
 }

 return <dialog ref={dialog} className="modal wide-modal cometa-harvest-history-modal" aria-label="Historial del lote"
  onCancel={event=>{event.preventDefault();if(!working.current){if(selected)cancelSelection();else onClose()}}}>
  <div className="section-title">
   <div><h3>Historial del lote</h3><p>{lot.field_name} · {lot.campaign} · {lot.crop}</p></div>
   <button className="icon-button" type="button" disabled={saving} onClick={onClose} aria-label="Cerrar historial">X</button>
  </div>
  {selected&&<div className="warning-box" role="group" aria-label="Anular movimiento">
   <p>{originalDestination?'Se anulará el destino seleccionado de esta carga.':
    includesOtherLots?'Se anulará la operación completa, incluidas las partidas de los demás lotes de la carga.':
    'Se anulará la operación y se recalcularán las existencias.'}</p>
   {error&&<p role="alert">{error}</p>}
   <div className="inline-actions">
    <button ref={cancelButton} className="small-button" type="button" disabled={saving} onClick={cancelSelection}>Cancelar</button>
    <button className="small-button danger-outline-button" type="button" disabled={saving} onClick={voidMovement}>{saving?'Anulando…':'Confirmar anulación'}</button>
   </div>
  </div>}
  {!groups.length?<p className="empty-state">Este lote todavía no tiene movimientos de grano para esta campaña y cultivo.</p>:
   <div className="responsive-table"><table className="cometa-grain-table">
    <thead><tr>{['Fecha','Mov.','Desde','Destino','Kilos del lote','Camión / remito'].map(label=><th scope="col" key={label}>{label}</th>)}{canWrite&&<th scope="col" aria-label="Acciones"/>}</tr></thead>
    <tbody>{groups.map(group=>{
     const row=group.events[0],destination=row.destination_id||row.delivery_plant_id;
     const sourceStore=stores.get(row.source_id||''),destinationStore=stores.get(destination||'');
     const delivery=row.kind==='delivery',received=delivery&&row.unloaded_kg!=null&&row.shrinkage_kg!=null;
     const net=received?group.events.reduce((sum,event)=>sum+Math.round(Number(receipts.get(event.id)?.tonnes??0)*1000),0):0;
     const operation=row.kind==='deposit'&&destinationStore
      ?(destinationStore.kind==='bag'?'Silo bolsa':'Silo fijo'):grainEventName(row,sourceStore);
     return <tr key={group.id}>
      <td>{dateLabel(row.event_date)}</td>
      <td><abbr title={operation}>{movementCode(row,sourceStore,destinationStore)}</abbr></td>
      <td>{group.events.map(event=><span className="cometa-history-part" key={event.id}>
       {event.source_id?storageLabel(event.source_id):'Cosecha'}{group.events.length>1?' · '+kilograms(loadedKilograms([event])):''}
      </span>)}</td>
      <td>{destination?storageLabel(destination):row.recipient||'—'}{destination&&row.recipient&&<small className="cometa-history-part">{row.recipient}</small>}</td>
      <td className="cometa-grain-weight"><strong>{kilograms(loadedKilograms(group.events))}</strong>
       {received&&<small className="cometa-history-part">{kilograms(net)} acreditados{row.received_on?' · '+dateLabel(row.received_on):''}</small>}
      </td>
      <td>{row.reference||'—'}</td>
      {canWrite&&<td><button className="circle-icon-button danger-outline-button" type="button" disabled={saving}
       onClick={()=>{setSelected(row);setError('')}} aria-label={'Anular '+(row.reference||operation)}>×</button></td>}
     </tr>;
    })}</tbody>
   </table></div>}
 </dialog>;
}

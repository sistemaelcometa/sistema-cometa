"use client";

import * as React from "react";
import {grainEventName,groupGrainEvents,harvestLotKey,kilograms,loadedKilograms,storeLabel} from "@/lib/cometa-grain";
import type {GrainData,Harvest} from "@/lib/cometa-grain";

const dateLabel=(date:string)=>date.split('-').reverse().join('/');

export function CometaHarvestHistory({data,lot,onClose}:{data:GrainData;lot:Harvest;onClose:()=>void}){
 const dialog=React.useRef<HTMLDialogElement>(null);
 React.useEffect(()=>{
  const element=dialog.current;
  element?.showModal();
  return()=>{element?.close()};
 },[]);

 const lotKey=harvestLotKey(lot.field_id,lot.campaign,lot.crop);
 const ids=new Set(data.harvests.filter(row=>harvestLotKey(row.field_id,row.campaign,row.crop)===lotKey).map(row=>row.id));
 const events=data.events.filter(row=>ids.has(row.harvest_id));
 const receipts=new Map(events.flatMap(row=>row.receipt_for_event_id&&!row.voided_at?[[row.receipt_for_event_id,row] as const]:[]));
 const groups=groupGrainEvents(events.filter(row=>!row.receipt_for_event_id));
 const stores=new Map(data.stores.map(store=>[store.id,store]));
 const storageLabel=(id:string)=>stores.has(id)?storeLabel(stores.get(id)):'Almacenamiento';

 return <dialog ref={dialog} className="modal wide-modal cometa-harvest-history-modal" aria-label="Historial del lote"
  onCancel={event=>{event.preventDefault();onClose()}}>
  <div className="section-title">
   <div><h3>Historial del lote</h3><p>{lot.field_name} · {lot.campaign} · {lot.crop}</p></div>
   <button className="icon-button" type="button" onClick={onClose} aria-label="Cerrar historial">X</button>
  </div>
  {!groups.length?<p className="empty-state">Este lote todavía no tiene movimientos de grano para esta campaña y cultivo.</p>:
   <div className="responsive-table"><table className="cometa-grain-table">
    <thead><tr>{['Fecha','Movimiento','Desde','Destino','Kilos del lote','Camión / remito','Estado'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
    <tbody>{groups.map(group=>{
     const row=group.events[0],destination=row.destination_id||row.delivery_plant_id;
     const active=group.events.every(event=>!event.voided_at);
     const delivery=row.kind==='delivery',received=delivery&&row.unloaded_kg!=null&&row.shrinkage_kg!=null;
     const net=group.events.reduce((sum,event)=>sum+Math.round(Number(receipts.get(event.id)?.tonnes??0)*1000),0);
     return <tr key={group.id}>
      <td>{dateLabel(row.event_date)}</td>
      <td>{grainEventName(row,stores.get(row.source_id||''))}</td>
      <td>{group.events.map(event=><span className="cometa-history-part" key={event.id}>
       {event.source_id?storageLabel(event.source_id):'Cosecha'}{group.events.length>1?' · '+kilograms(loadedKilograms([event])):''}
      </span>)}</td>
      <td>{destination?storageLabel(destination):row.recipient||'—'}{destination&&row.recipient&&<small className="cometa-history-part">{row.recipient}</small>}</td>
      <td className="cometa-grain-weight"><strong>{kilograms(loadedKilograms(group.events))}</strong>
       {active&&received&&<small className="cometa-history-part">{kilograms(net)} acreditados</small>}
      </td>
      <td>{row.reference||'—'}</td>
      <td>{!active?'Anulado':delivery?(received?'Recibida':'Pendiente de recepción'):'Registrado'}
       {active&&received&&row.received_on&&<small className="cometa-history-part">{dateLabel(row.received_on)}</small>}
      </td>
     </tr>;
    })}</tbody>
   </table></div>}
 </dialog>;
}

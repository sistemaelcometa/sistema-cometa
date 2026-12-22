"use client";
import {ArrowDownToLine,Pencil,X} from "lucide-react";
import {grainEventName,grainHistoryDateLabel,groupGrainEvents,harvestLabel,isTruckEvent,kilograms,loadedKilograms,storeLabel,tonnes} from "@/lib/cometa-grain";
import type {GrainData,GrainEvent} from "@/lib/cometa-grain";

const pageSize=40;

export function CometaGrainHistory({data,canWrite,filter,page,onFilter,onPageChange,onVoid,onUnload}:{
 data:GrainData;canWrite:boolean;filter:string;page:number;onFilter:(value:string)=>void;onPageChange:(page:number)=>void;
 onVoid:(id:string)=>void;onUnload:(events:GrainEvent[])=>void;
}){
 const harvests=new Map(data.harvests.map(row=>[row.id,row])),stores=new Map(data.stores.map(row=>[row.id,row]));
 const query=filter.toLocaleLowerCase();
 const operationName=(row:GrainEvent)=>grainEventName(row,stores.get(row.source_id||''));
 const groups=groupGrainEvents(data.events.filter(row=>!row.receipt_for_event_id)).filter(group=>group.events.some(row=>!filter||[harvestLabel(harvests.get(row.harvest_id)),storeLabel(stores.get(row.source_id||'')),storeLabel(stores.get(row.destination_id||row.delivery_plant_id||'')),row.recipient,row.reference,operationName(row)].some(text=>text.toLocaleLowerCase().includes(query))));
 const pages=Math.max(1,Math.ceil(groups.length/pageSize));
 const currentPage=Math.min(page,pages);
 const first=(currentPage-1)*pageSize;
 const visibleGroups=groups.slice(first,first+pageSize);
 return <section className="panel"><div className="section-title"><h4>Historial de grano</h4><label className="field">Buscar<input autoComplete="off" type="search" value={filter} onChange={event=>onFilter(event.target.value)} placeholder="Lote, cultivo, silo, detalle o referencia"/></label></div>
  {!groups.length?<p className="empty-state">Sin operaciones para mostrar.</p>:<div className="responsive-table"><table className="cometa-grain-table" aria-label="Historial de grano"><thead><tr>{['Fecha','Operación','Origen de cosecha','Desde','Hasta / detalle','Toneladas','Kg cargados','Kg descargados','Diferencia (kg)','Kg disponibles','Referencia','Acciones'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{visibleGroups.map(group=>{
   const row=group.events[0],multiple=group.events.length>1,loaded=loadedKilograms(group.events),unloaded=row.unloaded_kg??null,valid=group.events.every(event=>!event.voided_at);
   const truck=group.events.every(event=>isTruckEvent(event,stores.get(event.source_id||'')));
   const shrinkage=row.shrinkage_kg??null;
   const available=unloaded!==null&&shrinkage!==null?Number(unloaded)-Number(shrinkage):null;
   const pending=valid&&truck&&available===null;
   const delivery=row.kind==='delivery',destination=row.destination_id||row.delivery_plant_id;
   const editWeight=delivery?available!==null:unloaded!==null;
   const weightAction=delivery?(editWeight?'Editar recepción':'Registrar recepción'):(editWeight?'Editar descarga':'Registrar descarga');
   const WeightIcon=editWeight?Pencil:ArrowDownToLine;
   return <tr key={group.id} className={pending?'cometa-grain-pending':undefined}>
    <td>{grainHistoryDateLabel(row.event_date)}</td>
    <td className="cometa-grain-operation">{operationName(row)}{!valid&&<small className="payment-allocation-detail">Anulada</small>}</td>
    <td>{group.events.map(event=><span className="cometa-history-part" key={event.id}>{harvestLabel(harvests.get(event.harvest_id))}{multiple?' · '+tonnes(event.tonnes):''}</span>)}</td>
    <td>{group.events.map(event=><span className="cometa-history-part" key={event.id}>{event.source_id?storeLabel(stores.get(event.source_id)):'Cosecha'}{multiple?' · '+tonnes(event.tonnes):''}</span>)}</td>
    <td>{destination&&<span className="cometa-history-part">{storeLabel(stores.get(destination))}</span>}{row.recipient||(!destination?(row.kind==='direct_sale'?'Venta directa desde cosecha':'Salida de mercadería'):'')}</td>
    <td>{tonnes(loaded/1000)}</td><td className="cometa-grain-weight cometa-grain-loaded">{truck?kilograms(loaded):'—'}</td>
    <td className="cometa-grain-weight">{truck?(unloaded===null?'Sin registrar':kilograms(Number(unloaded))):'—'}
     {valid&&row.received_on&&<small className="cometa-history-part">{grainHistoryDateLabel(row.received_on)}</small>}
    </td>
    <td className="cometa-grain-weight">{truck&&unloaded!==null?kilograms(loaded-Number(unloaded)):'—'}</td>
    <td className="cometa-grain-weight">{truck&&unloaded!==null
     ? available===null?'Merma pendiente':<><strong>{kilograms(available)}</strong><small className="cometa-history-part">Merma {kilograms(Number(shrinkage))}</small></>
     : '—'}</td>
    <td>{row.reference||'-'}</td>
    <td>{canWrite&&valid&&<div className="inline-actions cometa-grain-row-actions">
     {truck&&<button className="circle-icon-button" type="button" title={weightAction} aria-label={weightAction} onClick={()=>onUnload(group.events)}><WeightIcon size={16} aria-hidden="true"/></button>}
     {(row.kind==='sale'||row.kind==='transfer'||delivery&&row.source_id)&&<button className="circle-icon-button danger-outline-button" type="button" title="Anular operación" aria-label="Anular operación" onClick={()=>onVoid(row.operation_id)}><X size={17} aria-hidden="true"/></button>}
    </div>}</td>
   </tr>;
  })}</tbody></table></div>}
  {pages>1&&<nav className="table-pagination" aria-label="Paginación del historial de grano">
   <span aria-live="polite">Página {currentPage} de {pages}</span>
   <div className="inline-actions">
    <button className="secondary-button compact-action" type="button" disabled={currentPage<=1} onClick={()=>onPageChange(currentPage-1)}>Anterior</button>
    <button className="secondary-button compact-action" type="button" disabled={currentPage>=pages} onClick={()=>onPageChange(currentPage+1)}>Siguiente</button>
   </div>
  </nav>}
 </section>;
}

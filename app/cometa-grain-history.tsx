"use client";
import {grainEventName,groupGrainEvents,harvestLabel,isTruckEvent,kilograms,loadedKilograms,storeLabel,tonnes} from "@/lib/cometa-grain";
import type {GrainData,GrainEvent} from "@/lib/cometa-grain";

export function CometaGrainHistory({data,canWrite,filter,onFilter,onVoid,onUnload}:{data:GrainData;canWrite:boolean;filter:string;onFilter:(value:string)=>void;onVoid:(id:string)=>void;onUnload:(events:GrainEvent[])=>void}){
 const harvests=new Map(data.harvests.map(row=>[row.id,row])),stores=new Map(data.stores.map(row=>[row.id,row]));
 const query=filter.toLocaleLowerCase();
 const operationName=(row:GrainEvent)=>row.kind==='sale'&&row.source_id&&stores.get(row.source_id)?.kind==='plant'?'Venta desde planta':grainEventName(row);
 const groups=groupGrainEvents(data.events.filter(row=>!row.receipt_for_event_id)).filter(group=>group.events.some(row=>!filter||[harvestLabel(harvests.get(row.harvest_id)),storeLabel(stores.get(row.source_id||'')),storeLabel(stores.get(row.destination_id||row.delivery_plant_id||'')),row.recipient,row.reference,operationName(row)].some(text=>text.toLocaleLowerCase().includes(query))));
 return <section className="panel"><div className="section-title"><h4>Historial de grano</h4><label className="field">Buscar<input autoComplete="off" type="search" value={filter} onChange={event=>onFilter(event.target.value)} placeholder="Lote, cultivo, silo, detalle o referencia"/></label></div>
  {!groups.length?<p className="empty-state">Sin operaciones para mostrar.</p>:<div className="responsive-table"><table className="cometa-grain-table"><thead><tr>{['Fecha','Operación','Origen de cosecha','Desde','Hasta / detalle','Toneladas','Kg cargados','Kg descargados','Diferencia (kg)','Kg disponibles','Referencia','Estado','Acciones'].map(label=><th key={label}>{label}</th>)}</tr></thead><tbody>{groups.map(group=>{
   const row=group.events[0],multiple=group.events.length>1,loaded=loadedKilograms(group.events),truck=group.events.every(isTruckEvent),unloaded=row.unloaded_kg??null,valid=group.events.every(event=>!event.voided_at);
   const shrinkage=row.shrinkage_kg??null;
   const available=unloaded!==null&&shrinkage!==null?Number(unloaded)-Number(shrinkage):null;
   const delivery=row.kind==='delivery',destination=row.destination_id||row.delivery_plant_id;
   return <tr key={group.id}>
    <td>{row.event_date.split('-').reverse().join('/')}</td><td>{operationName(row)}</td>
    <td>{group.events.map(event=><span className="cometa-history-part" key={event.id}>{harvestLabel(harvests.get(event.harvest_id))}{multiple?' · '+tonnes(event.tonnes):''}</span>)}</td>
    <td>{group.events.map(event=><span className="cometa-history-part" key={event.id}>{event.source_id?storeLabel(stores.get(event.source_id)):'Cosecha'}{multiple?' · '+tonnes(event.tonnes):''}</span>)}</td>
    <td>{destination&&<span className="cometa-history-part">{storeLabel(stores.get(destination))}</span>}{row.recipient||(!destination?(row.kind==='direct_sale'?'Venta directa desde cosecha':'Salida de mercadería'):'')}</td>
    <td>{tonnes(loaded/1000)}</td><td className="cometa-grain-weight">{truck?kilograms(loaded):'—'}</td><td className="cometa-grain-weight">{truck?(unloaded===null?'Sin registrar':kilograms(Number(unloaded))):'—'}</td><td className="cometa-grain-weight">{truck&&unloaded!==null?kilograms(loaded-Number(unloaded)):'—'}</td>
    <td className="cometa-grain-weight">{truck&&unloaded!==null
     ? available===null?'Merma pendiente':<><strong>{kilograms(available)}</strong><small className="cometa-history-part">Merma {kilograms(Number(shrinkage))}</small></>
     : '—'}</td>
    <td>{row.reference||'-'}</td><td>{valid?(delivery?(available===null?'Pendiente de recepción':'Recibida'):'Registrada'):'Anulada'}{valid&&row.received_on&&<small className="cometa-history-part">{row.received_on.split('-').reverse().join('/')}</small>}</td>
    <td>{canWrite&&valid&&<div className="inline-actions">{truck&&<button className="small-button" onClick={()=>onUnload(group.events)}>{delivery?(available===null?'Registrar recepción':'Editar recepción'):unloaded===null?'Registrar descarga':'Editar descarga'}</button>}{(row.kind==='sale'||row.kind==='transfer'||delivery&&row.source_id)&&<button className="small-button" onClick={()=>onVoid(row.operation_id)}>Anular</button>}</div>}</td>
   </tr>;
  })}</tbody></table></div>}
 </section>;
}

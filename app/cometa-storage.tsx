"use client";
import * as React from "react";
import {availableGrainStores,isStoreArchived,bagReferenceTonnes,bagNumberLabel,grainLocationKey,grainStoreSummary,groupGrainEvents,harvestLabel,kilograms,storeLabel,tonnes} from "@/lib/cometa-grain";
import type {GrainData,GrainStore} from "@/lib/cometa-grain";

const cropColors=['#98bd7c','#e3c16c','#84b9d3','#bb9acd','#d4967b','#7db8a8'];
const cropKey=(crop:string)=>crop.trim().toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
function cropColor(crop:string){const key=cropKey(crop),known:Record<string,string>={soja:'#98bd7c',maiz:'#e3c16c',trigo:'#d4967b',girasol:'#bb9acd',sorgo:'#84b9d3'};if(known[key])return known[key];let hash=0;for(const letter of key)hash=(hash*31+letter.charCodeAt(0))>>>0;return cropColors[hash%cropColors.length]}

function StorageGroup({title,expanded,onToggle,actions,summary,children}:{
 title:string;expanded:boolean;onToggle:()=>void;actions?:React.ReactNode;summary?:React.ReactNode;children:React.ReactNode;
}){
 const id=React.useId();
 return <section className="cometa-storage-group" aria-label={title}>
  <div className="section-title">
   <h4><button className="cometa-storage-toggle" type="button" aria-expanded={expanded} aria-controls={id} onClick={onToggle}>
    {title}<span className="collapse-arrow" aria-hidden="true">{expanded?'⌃':'⌄'}</span>
   </button></h4>
   {(summary||(expanded&&actions))&&<div className="inline-actions">{expanded&&actions}{summary}</div>}
  </div>
  <div id={id} className="cometa-storage-group-body" hidden={!expanded}>{children}</div>
 </section>;
}

export function CometaStorage({data,canWrite,bagLocation,onBagLocationChange,onEdit,onRemove,onAddPlant,onSellFromPlant,collapsedGroups,onToggleGroup}:{
 data:GrainData;canWrite:boolean;bagLocation:string;onBagLocationChange:(location:string)=>void;
 onEdit:(store:GrainStore)=>void;onRemove:(store:GrainStore)=>void;onAddPlant:()=>void;onSellFromPlant:(plant:GrainStore)=>void;
 collapsedGroups:GrainStore['kind'][];onToggleGroup:(kind:GrainStore['kind'])=>void;
}){
 const active=availableGrainStores(data);
 const allArchived=data.stores.filter(store=>!store.deleted_at&&isStoreArchived(store,data));
 const locationKey=grainLocationKey(bagLocation);
 const matchesLocation=(store:GrainStore)=>!locationKey||grainLocationKey(store.location)===locationKey;
 const archived=allArchived.filter(matchesLocation);
 const locations=new Map<string,string>();
 const lotNames=data.fields.filter(field=>!field.deleted_at).map(field=>field.name);
 const bagLocations=[...active,...allArchived].filter(store=>store.kind==='bag').map(store=>store.location);
 for(const location of [...lotNames,...bagLocations,bagLocation]){
  const key=grainLocationKey(location);
  if(key&&!locations.has(key))locations.set(key,location.trim());
 }
 const options=Array.from(locations).sort(([,a],[,b])=>a.localeCompare(b,'es'));
 const plants=active.filter(store=>store.kind==='plant').sort((a,b)=>a.name.localeCompare(b.name,'es'))
  .map(plant=>({plant,...grainStoreSummary(plant,data)}));
 const plantTonnes=plants.reduce((sum,plant)=>sum+plant.total,0);
 const pending=new Map<string,number>();
 const pendingDeliveries=data.events.filter(event=>event.kind==='delivery'&&!event.voided_at&&event.shrinkage_kg==null);
 for(const {events:[event]} of groupGrainEvents(pendingDeliveries)){
  if(event.delivery_plant_id){
   pending.set(event.delivery_plant_id,(pending.get(event.delivery_plant_id)||0)+1);
  }
 }
 return <>{([{kind:'silo',title:'Silos fijos'},{kind:'bag',title:'Silos bolsa'}] as const).map(group=>{
  const isBag=group.kind==='bag';
  const stores=active.filter(store=>store.kind===group.kind&&(!isBag||matchesLocation(store)));
  const ids=new Set(stores.map(store=>store.id));
  const total=data.balances.filter(row=>ids.has(row.store_id)).reduce((sum,row)=>sum+Number(row.tonnes),0);
  const emptyMessage=isBag
   ? locationKey?'No hay silos bolsa activos en esta ubicación.':'No hay silos bolsa activos. Podés crear uno al registrar una cosecha.'
   : 'Todavía no hay silos fijos.';
  const filter=isBag&&options.length>0&&<label className="field cometa-bag-location">Ubicación
   <select aria-label="Filtrar silos bolsa por ubicación" value={locationKey} onChange={event=>onBagLocationChange(locations.get(event.target.value)||'')}>
    <option value="">Todas las ubicaciones</option>
    {options.map(([key,name])=><option key={key} value={key}>{name}</option>)}
   </select>
  </label>;
  return <StorageGroup key={group.kind} title={group.title} expanded={!collapsedGroups.includes(group.kind)} onToggle={()=>onToggleGroup(group.kind)}
   actions={filter} summary={<strong>{tonnes(total)} almacenadas</strong>}>
   {isBag&&<p className="cometa-bag-help">El 100% corresponde a la carga de referencia de cada bolsa. Si la llenás en varias veces, se toma la mayor cantidad almacenada; las extracciones reducen el porcentaje.</p>}
   {stores.length===0?<p className="empty-state">{emptyMessage}</p>:<div className="cometa-store-grid">{stores.map(store=><GrainStoreCard key={store.id} store={store} data={data} canWrite={canWrite} onEdit={()=>onEdit(store)} onRemove={()=>onRemove(store)}/>)}</div>}
   {isBag&&archived.length>0&&<details className="cometa-origin-details"><summary>Silos bolsa archivados ({archived.length})</summary><div className="cometa-lot-list cometa-manager-list">{archived.map(store=><div key={store.id}><span><strong>{storeLabel(store)}</strong><small className="payment-allocation-detail">Archivada · Sin existencias</small></span>{canWrite&&<button className="small-button danger-icon-button" onClick={()=>onRemove(store)}>Eliminar</button>}</div>)}</div></details>}
  </StorageGroup>;
 })}
 <StorageGroup title="Plantas de acopio" expanded={!collapsedGroups.includes('plant')} onToggle={()=>onToggleGroup('plant')}
  actions={canWrite&&<button className="secondary-button" onClick={onAddPlant}>Agregar planta</button>} summary={<strong>{tonnes(plantTonnes)} almacenadas</strong>}>
  {!plants.length?<p className="empty-state">Todavía no hay plantas de acopio registradas.</p>:<div className="cometa-store-grid">{plants.map(({plant,total,crops})=>{
   const trucks=pending.get(plant.id)||0;
   return <article key={plant.id} className="panel cometa-store-card" aria-label={plant.name}>
    <div className="section-title"><div><h4>{plant.name}</h4>{plant.location!==plant.name&&<small>{plant.location}</small>}</div>{canWrite&&<button className="small-button" onClick={()=>onEdit(plant)}>Editar</button>}</div>
    <div className="cometa-store-summary">
     <strong className="cometa-stock-amount">{kilograms(Math.round(total*1000))} disponibles</strong>
     {trucks>0&&<small>{trucks===1?'1 camión pendiente de recepción':trucks+' camiones pendientes de recepción'}</small>}
     {crops.length>0&&<ul className="cometa-crop-list">{crops.map(crop=><li key={crop.name}><span><i style={{background:cropColor(crop.name)}} aria-hidden="true"/>{crop.name}</span><strong>{kilograms(Math.round(crop.tonnes*1000))}</strong></li>)}</ul>}
    </div>
    {canWrite&&total>0&&<div className="inline-actions"><button className="primary-button" onClick={()=>onSellFromPlant(plant)}>Vender desde esta planta</button></div>}
   </article>;
  })}</div>}
 </StorageGroup></>;
}

function GrainStoreCard({store,data,canWrite,onEdit,onRemove}:{store:GrainStore;data:GrainData;canWrite:boolean;onEdit:()=>void;onRemove:()=>void}){
 const clipId=React.useId().replace(/:/g,''),balances=data.balances.filter(row=>row.store_id===store.id&&Number(row.tonnes)>0),total=balances.reduce((sum,row)=>sum+Math.round(Number(row.tonnes)*1000),0)/1000;
 const harvests=new Map(data.harvests.map(row=>[row.id,row])),crops=new Map<string,{name:string;tonnes:number}>();
 for(const balance of balances){const name=harvests.get(balance.harvest_id)?.crop||'Cultivo sin especificar',key=cropKey(name),previous=crops.get(key);crops.set(key,{name,tonnes:(previous?.tonnes||0)+Number(balance.tonnes)})}
 const cropsList=Array.from(crops.values()).sort((a,b)=>a.name.localeCompare(b.name,'es'));
 const isBag=store.kind==='bag',capacity=isBag?bagReferenceTonnes(store.id,data.events):Number(store.capacity),percent=Number.isFinite(capacity)&&capacity>0?total/capacity*100:null;
 const label=percent===null?(isBag?'Sin carga':'Sin capacidad'):new Intl.NumberFormat('es-AR',{maximumFractionDigits:1}).format(percent)+'%';
 const shape=isBag?'M42 24 H138 A30 30 0 0 1 138 84 H42 A30 30 0 0 1 42 24Z':'M26 44 L70 16 L114 44 V144 Q70 164 26 144Z';
 const bottom=isBag?84:154,height=isBag?60:110,unknownFill=percent===null&&total>0,visibleHeight=unknownFill?height:percent===null?0:height*Math.min(percent/100,1);
 let filled=0;
 return <article className="panel cometa-store-card"><div className="section-title"><div><small>{store.location} · {isBag?'Silo bolsa':'Silo fijo'}</small><h4>{store.name}</h4>{bagNumberLabel(store)&&<strong className="cometa-bag-number">{bagNumberLabel(store)}</strong>}</div>{canWrite&&<div className="inline-actions"><button className="small-button" onClick={onEdit}>Editar</button>{isBag&&total===0&&<button className="small-button danger-icon-button" onClick={onRemove}>Eliminar</button>}</div>}</div>
  <div className="cometa-store-contents"><div className={'cometa-silo-visual'+(isBag?' is-bag':'')} role="img" aria-label={storeLabel(store)+': '+tonnes(total)+(percent===null?(isBag?', sin carga registrada':', capacidad sin definir'):', '+label+(isBag?' de la carga de referencia':' de capacidad ocupada'))}>
   <svg viewBox={isBag?'0 0 180 110':'0 0 140 180'} aria-hidden="true"><defs><clipPath id={clipId}><path d={shape}/></clipPath><pattern id={clipId+'-unknown'} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="white" strokeWidth="3"/></pattern></defs><path d={shape} fill="#eef3f4"/>
    <g clipPath={'url(#'+clipId+')'}>{cropsList.map(crop=>{const segment=total?crop.tonnes/total*visibleHeight:0;filled+=segment;return <rect key={crop.name} x={isBag?0:26} y={bottom-filled} width={isBag?180:88} height={segment} fill={cropColor(crop.name)} opacity={unknownFill?0.45:1}/>})}{unknownFill&&<rect x={isBag?0:26} y={bottom-height} width={isBag?180:88} height={height} fill={'url(#'+clipId+'-unknown)'} opacity="0.65"/>}</g>
    <path d={shape} fill="none" stroke={percent!==null&&percent>100?'#b94b4b':'#7d97a4'} strokeWidth="2"/>{isBag?<path d="M42 25 Q22 54 42 83 M138 25 Q158 54 138 83" fill="none" stroke="#7d97a4" strokeWidth="1.5"/>:<><path d="M26 44 H114 M26 75 H114 M26 106 H114 M26 135 H114" fill="none" stroke="#7d97a4" opacity=".45"/><path d="M37 149 V170 M103 149 V170" stroke="#7d97a4" strokeWidth="3"/></>}
   </svg><strong className={percent===null?'is-unknown':''}>{label}</strong>
  </div><div className="cometa-store-summary"><strong className="cometa-stock-amount">{tonnes(total)}</strong><small>{isBag?(percent===null?'Sin carga registrada':'Carga de referencia (100%): '+tonnes(capacity)):(percent===null?'Capacidad sin definir':'Capacidad: '+tonnes(capacity))}</small>{unknownFill&&<small>Color por cultivo; porcentaje pendiente de capacidad.</small>}{percent!==null&&percent>100&&<small className="cometa-expense">La cantidad supera la capacidad registrada.</small>}{!cropsList.length?<span className="cometa-empty-stock">Sin existencias.</span>:<ul className="cometa-crop-list">{cropsList.map(crop=><li key={crop.name}><span><i style={{background:cropColor(crop.name)}} aria-hidden="true"/>{crop.name}</span><strong>{tonnes(crop.tonnes)}</strong></li>)}</ul>}</div></div>
  {balances.length>0&&<details className="cometa-origin-details"><summary>Origen de la mercadería ({balances.length} {balances.length===1?'partida':'partidas'})</summary><div className="cometa-stock-list">{balances.map(row=><div key={row.harvest_id}><span>{harvestLabel(harvests.get(row.harvest_id))}<strong>{tonnes(row.tonnes)}</strong></span></div>)}</div></details>}
 </article>;
}

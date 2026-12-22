export type GrainField={id:string;name:string;hectares?:number|null;deleted_at?:string|null};
export type GrainStore={id:string;location:string;name:string;kind:'silo'|'bag'|'plant';capacity:number|null;bag_number?:number|null;archived?:boolean;deleted_at?:string|null};
export type Harvest={id:string;field_id:string;field_name:string;field_hectares?:number|null;harvest_date:string;created_at?:string;campaign:string;season?:'fina'|'gruesa'|null;crop:string;tonnes:number;voided:boolean};
export type GrainUnloading={unloaded_kg:number;shrinkage_kg:number|null;received_on?:string;unloading_updated_at?:string};
export type GrainEvent={id:string;operation_id:string;harvest_id:string;event_date:string;kind:'deposit'|'direct_sale'|'sale'|'transfer'|'delivery';source_id:string|null;destination_id:string|null;delivery_plant_id?:string|null;receipt_for_event_id?:string|null;tonnes:number;recipient:string;reference:string;voided_at:string|null;request?:{batch_exit?:boolean;stock_clear?:boolean}|null;sequence?:number;created_at?:string;unloaded_kg?:number|null;shrinkage_kg?:number|null;received_on?:string|null;unloading_updated_at?:string|null};
export type GrainData={fields:GrainField[];stores:GrainStore[];harvests:Harvest[];balances:{harvest_id:string;store_id:string;tonnes:number}[];events:GrainEvent[]};
export const emptyGrain:GrainData={fields:[],stores:[],harvests:[],balances:[],events:[]};
export function isStoreArchived(store:GrainStore,data:GrainData){
 if(store.kind!=='bag')return false;
 if(store.archived!==undefined)return store.archived;
 return !data.balances.some(row=>row.store_id===store.id&&Number(row.tonnes)>0)&&data.events.some(row=>row.destination_id===store.id&&!row.voided_at);
}
export const availableGrainStores=(data:GrainData)=>data.stores.filter(store=>!store.deleted_at&&!isStoreArchived(store,data));
export function parseTonnes(value:string){
 const text=value.trim().replace(',','.');
 if(!/^\d+(?:\.\d{1,3})?$/.test(text))return null;
 const amount=Number(text);return Number.isFinite(amount)&&amount>0&&amount<1e11?amount:null;
}
export const tonnes=(value:number)=>new Intl.NumberFormat('es-AR',{maximumFractionDigits:3}).format(Number(value||0))+' t';
export const kilograms=(value:number)=>new Intl.NumberFormat('es-AR',{maximumFractionDigits:0}).format(value)+' kg';
export const grainHistoryDateLabel=(date:string)=>date.slice(2).split('-').reverse().join('/');
export function parseKilograms(value:string){
 const text=value.trim();
 if(!/^(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+)$/.test(text))return null;
 const amount=Number(text.replaceAll('.',''));
 return Number.isSafeInteger(amount)&&amount>=0&&amount<1e14?amount:null;
}
export const isTruckEvent=(event:GrainEvent,source?:GrainStore)=>
 (event.kind==='delivery'||event.kind==='direct_sale'||event.kind==='sale'&&source?.kind!=='plant')&&!event.request?.stock_clear;
export const loadedKilograms=(events:GrainEvent[])=>events.reduce((sum,event)=>sum+Math.round(Number(event.tonnes)*1000),0);
export const hectaresLabel=(value?:number|null)=>Number(value)>0?new Intl.NumberFormat('es-AR',{maximumFractionDigits:3}).format(Number(value))+' ha':'Sin superficie';
export function harvestYield(amount:number,area?:number|null){
 return Number.isFinite(Number(amount))&&Number.isFinite(Number(area))&&Number(area)>0?Number(amount)*10/Number(area):null;
}
export const yieldLabel=(amount:number,area?:number|null)=>{const value=harvestYield(amount,area);return value===null?'—':new Intl.NumberFormat('es-AR',{minimumFractionDigits:1,maximumFractionDigits:1}).format(value)+' qq/ha'};
export const bagNumberLabel=(store:GrainStore)=>store.kind==='bag'&&store.bag_number?'SB-'+String(store.bag_number).padStart(4,'0'):'';
export const grainLocationKey=(location:string)=>location.trim().replace(/\s+/g,' ').toLocaleLowerCase('es-AR');
export const storeLabel=(store?:GrainStore)=>store?store.kind==='plant'?store.name:[store.location,store.name,bagNumberLabel(store)].filter(Boolean).join(' · '):'Venta directa';
const normalizeCrop=(value:string)=>value.trim().toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const cropNames=new Map([['maiz','Maíz'],['soja','Soja'],['trigo','Trigo']]);
const unspecifiedCrop='Cultivo sin especificar';

export function grainStoreSummary(store:GrainStore,data:GrainData){
 const harvests=new Map(data.harvests.map(row=>[row.id,row])),crops=new Map<string,{name:string;kg:number}>();let totalKg=0;
 for(const balance of data.balances){
  if(balance.store_id!==store.id)continue;
  const harvest=harvests.get(balance.harvest_id),kg=Math.round(Number(balance.tonnes)*1000);
  if(harvest?.voided||!Number.isFinite(kg)||kg<=0)continue;
  const name=harvest?.crop.trim()||unspecifiedCrop,key=normalizeCrop(name),previous=crops.get(key);
  crops.set(key,{name:previous?.name||cropNames.get(key)||name,kg:(previous?.kg||0)+kg});totalKg+=kg;
 }
 const capacity=store.kind==='silo'&&Number.isFinite(Number(store.capacity))&&Number(store.capacity)>0?Math.round(Number(store.capacity)*1000):null;
 return {total:totalKg/1000,crops:Array.from(crops.values()).sort((a,b)=>a.name.localeCompare(b.name,'es')).map(crop=>({name:crop.name,tonnes:crop.kg/1000})),free:capacity===null?null:Math.max(0,capacity-totalKg)/1000,excess:capacity===null?0:Math.max(0,totalKg-capacity)/1000};
}
export function storeStockDescription(store:GrainStore|undefined,data:GrainData){
 if(!store)return '';
 const summary=grainStoreSummary(store,data),contents=summary.crops.length?summary.crops.map(crop=>crop.name+': '+tonnes(crop.tonnes)).join(' · '):'Sin existencias · 0 t';
 const space=summary.free!==null?(summary.excess>0?'Exceso de capacidad: '+tonnes(summary.excess):'Libre: '+tonnes(summary.free)):store.kind==='silo'?'Capacidad sin definir':'';
 return [contents,space].filter(Boolean).join(' · ');
}
export const storeOptionLabel=(store:GrainStore,data:GrainData)=>storeLabel(store)+' — '+storeStockDescription(store,data);
export const harvestLabel=(harvest?:Harvest)=>harvest?harvest.field_name+' · '+harvest.crop+' · '+harvest.campaign+(harvest.season?' · '+(harvest.season==='fina'?'Fina':'Gruesa'):''):'';
export function grainEventName(event:GrainEvent,source?:GrainStore){
 if(event.kind==='delivery')return event.source_id?'Entrega a planta':'Entrega desde cosecha';
 if(event.request?.stock_clear)return 'Liquidación de stock';
 if(event.kind==='sale'&&source?.kind==='plant')return 'Venta desde planta';
 return ({deposit:'Ingreso de cosecha',direct_sale:'Venta directa desde cosecha',sale:'Extracción de mercadería',transfer:'Traslado'})[event.kind];
}
export function groupGrainEvents(events:GrainEvent[]){
 const groups=new Map<string,{id:string;events:GrainEvent[]}>();
 for(const event of events){const key=event.request?.batch_exit?'batch:'+event.operation_id:'event:'+event.id;const group=groups.get(key);if(group)group.events.push(event);else groups.set(key,{id:key,events:[event]})}
 return Array.from(groups.values());
}
// La bolsa se llena por sus entradas reales. Las extracciones no reducen la
// referencia; nuevas cargas pueden completarla hasta un contenido mayor.
export function bagReferenceTonnes(storeId:string,events:GrainEvent[]){
 const timeline=events.map((event,index)=>({event,index})).filter(({event})=>!event.voided_at&&(event.source_id===storeId||event.destination_id===storeId)).sort((a,b)=>a.event.event_date.localeCompare(b.event.event_date)||(a.event.sequence!=null&&b.event.sequence!=null?Number(a.event.sequence)-Number(b.event.sequence):String(a.event.created_at||'').localeCompare(String(b.event.created_at||''))||b.index-a.index));
 let stockKg=0,peakKg=0;
 for(const {event} of timeline){const quantity=Math.round(Number(event.tonnes)*1000);stockKg+=(event.destination_id===storeId?quantity:0)-(event.source_id===storeId?quantity:0);peakKg=Math.max(peakKg,stockKg)}
 return peakKg/1000;
}
export function harvestLotKey(fieldId:string,campaign:string,crop:string){
 return JSON.stringify([fieldId,campaign,normalizeCrop(crop)]);
}

type GrainStockPart={harvestId:string;kilograms:number};
type GrainStockCrop={key:string;name:string;kilograms:number;parts:GrainStockPart[]};
export type GrainSource={source_id:string;harvest_id:string;tonnes:number};

export function grainStockByStore(data:GrainData){
 const harvests=new Map(data.harvests.map(row=>[row.id,row]));
 const stocks=new Map<string,Map<string,GrainStockCrop>>();
 const balances=data.balances.filter(row=>Number(row.tonnes)>0&&!harvests.get(row.harvest_id)?.voided)
  .sort((a,b)=>{
   const first=harvests.get(a.harvest_id),second=harvests.get(b.harvest_id);
   return (first?.harvest_date||'9999').localeCompare(second?.harvest_date||'9999')
    ||(first?.created_at||'').localeCompare(second?.created_at||'')||a.harvest_id.localeCompare(b.harvest_id);
  });
 for(const balance of balances){
  const name=harvests.get(balance.harvest_id)?.crop.trim()||unspecifiedCrop;
  const key=normalizeCrop(name);
  const crops=stocks.get(balance.store_id)??new Map<string,GrainStockCrop>();
  const crop=crops.get(key)??{key,name:cropNames.get(key)||name,kilograms:0,parts:[]};
  const kilograms=Math.round(Number(balance.tonnes)*1000);
  crop.kilograms+=kilograms;
  crop.parts.push({harvestId:balance.harvest_id,kilograms});
  crops.set(key,crop);
  stocks.set(balance.store_id,crops);
 }
 return stocks;
}

export function grainStockSources(storeId:string,crop:GrainStockCrop,kilograms:number){
 if(kilograms<=0||kilograms>crop.kilograms)return null;
 const sources:GrainSource[]=[];
 let remaining=kilograms;
 for(const part of crop.parts){
  if(remaining===0)break;
  const amount=Math.min(remaining,part.kilograms);
  sources.push({source_id:storeId,harvest_id:part.harvestId,tonnes:amount/1000});
  remaining-=amount;
 }
 return remaining===0?sources:null;
}

export function harvestLotTotals(harvests:Harvest[]){
 const lots=new Map<string,{key:string;first:Harvest;latest:Harvest;kilograms:number}>();
 for(const harvest of harvests){
  if(harvest.voided)continue;
  const key=harvestLotKey(harvest.field_id,harvest.campaign,harvest.crop);
  const kilograms=Math.round(Number(harvest.tonnes)*1000);
  const lot=lots.get(key);
  if(lot){
   lot.kilograms+=kilograms;
   const registeredOrder=harvest.created_at&&lot.first.created_at
    ?harvest.created_at.localeCompare(lot.first.created_at):harvest.harvest_date.localeCompare(lot.first.harvest_date);
   if(registeredOrder<0||registeredOrder===0&&harvest.id<lot.first.id)lot.first=harvest;
   if(harvest.harvest_date>lot.latest.harvest_date)lot.latest=harvest;
  }else lots.set(key,{key,first:harvest,latest:harvest,kilograms});
 }
 return Array.from(lots.values()).sort((a,b)=>a.latest.field_name.localeCompare(b.latest.field_name,'es')||b.latest.campaign.localeCompare(a.latest.campaign)||a.latest.crop.localeCompare(b.latest.crop,'es'));
}

export function harvestCropTotals(data:GrainData){
 const totals=[{key:'maiz',name:'Maíz',harvestedKg:0,storedKg:0},{key:'soja',name:'Soja',harvestedKg:0,storedKg:0},{key:'trigo',name:'Trigo',harvestedKg:0,storedKg:0}];
 const harvests=new Map(data.harvests.filter(row=>!row.voided).map(row=>[row.id,row]));
 for(const harvest of harvests.values()){const item=totals.find(item=>item.key===normalizeCrop(harvest.crop));if(item)item.harvestedKg+=Math.round(Number(harvest.tonnes)*1000)}
 for(const balance of data.balances){const harvest=harvests.get(balance.harvest_id),item=harvest&&totals.find(item=>item.key===normalizeCrop(harvest.crop));if(item)item.storedKg+=Math.round(Number(balance.tonnes)*1000)}
 return totals.map(({key,name,harvestedKg,storedKg})=>({key,name,harvested:harvestedKg/1000,stored:storedKg/1000}));
}
export function storageCropTotals(data:GrainData){
 const totals=[{key:'maiz',name:'Maíz',fixedKg:0,bagKg:0,plantKg:0},{key:'soja',name:'Soja',fixedKg:0,bagKg:0,plantKg:0},{key:'trigo',name:'Trigo',fixedKg:0,bagKg:0,plantKg:0}];
 const harvests=new Map(data.harvests.filter(row=>!row.voided).map(row=>[row.id,row])),stores=new Map(data.stores.map(row=>[row.id,row]));
 for(const balance of data.balances){
  const harvest=harvests.get(balance.harvest_id),store=stores.get(balance.store_id),item=harvest&&totals.find(item=>item.key===normalizeCrop(harvest.crop));
  if(!item||!store)continue;
  const amount=Math.round(Number(balance.tonnes)*1000);
  if(store.kind==='silo')item.fixedKg+=amount;
  else if(store.kind==='bag')item.bagKg+=amount;
  else item.plantKg+=amount;
 }
 return totals.map(({key,name,fixedKg,bagKg,plantKg})=>({key,name,stored:(fixedKg+bagKg+plantKg)/1000,fixed:fixedKg/1000,bags:bagKg/1000,plants:plantKg/1000}));
}

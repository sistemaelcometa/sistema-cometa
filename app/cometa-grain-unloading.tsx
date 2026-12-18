"use client";
import * as React from "react";
import {supabase} from "@/lib/supabase/client";
import {argentinaDay} from "@/lib/argentina-day";
import {kilograms,loadedKilograms,parseKilograms} from "@/lib/cometa-grain";
import type {GrainEvent,GrainUnloading} from "@/lib/cometa-grain";

const formatInput=(value:number|null)=>value===null?'':new Intl.NumberFormat('es-AR').format(value);

export function CometaGrainUnloading({organization,events,plantName,onClose,onSaved}:{organization:string;events:GrainEvent[];plantName?:string;onClose:()=>void;onSaved:(unloading:GrainUnloading)=>void}){
 const row=events[0],previous=row.unloaded_kg??null,previousShrinkage=row.shrinkage_kg??null,loaded=loadedKilograms(events);
 const delivery=row.kind==='delivery',title=delivery?'Recepción en planta':'Kilogramos descargados';
 const [date,setDate]=React.useState(()=>row.received_on||argentinaDay());
 const [amount,setAmount]=React.useState(()=>formatInput(previous));
 const [shrinkage,setShrinkage]=React.useState(()=>formatInput(previousShrinkage));
 const [busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
 const working=React.useRef(false),input=React.useRef<HTMLInputElement>(null);
 const parsed=parseKilograms(amount),discount=parseKilograms(shrinkage);
 const available=parsed!==null&&discount!==null&&discount<=parsed?parsed-discount:null;
 React.useEffect(()=>{input.current?.focus()},[]);
 async function save(event:React.FormEvent){
  event.preventDefault();if(working.current||!supabase)return;
  if(parsed===null){setError('Ingresá kilogramos enteros. Por ejemplo: 29000 o 29.000.');return}
  if(shrinkage.trim()&&available===null){setError('Ingresá una merma en kilos enteros, entre cero y los kilos descargados.');return}
  working.current=true;setBusy(true);setError('');
  try{
   const args={target_organization_id:organization,target_event_id:row.id,entry_unloaded_kg:parsed,entry_shrinkage_kg:discount};
   const {data,error:saveError}=delivery
    ? await supabase.rpc('save_cometa_plant_receipt',{...args,entry_received_on:date,expected_updated_at:row.unloading_updated_at??null})
    : await supabase.rpc('save_cometa_grain_unloading',{...args,expected_unloaded_kg:previous,expected_shrinkage_kg:previousShrinkage});
   if(saveError)throw saveError;
   onSaved({unloaded_kg:Number(data.unloaded_kg),shrinkage_kg:data.shrinkage_kg==null?null:Number(data.shrinkage_kg),...(delivery?{received_on:data.received_on,unloading_updated_at:data.updated_at}:{})});
  }catch(err){setError((err as {message?:string}).message||'No se pudo guardar la descarga. Podés reintentar.')}
  finally{working.current=false;setBusy(false)}
 }
 return <div className="modal-backdrop stacked-modal"><section className="modal" role="dialog" aria-modal="true" aria-label={title} aria-busy={busy}>
  <div className="section-title"><h3>{title}</h3><button className="icon-button" disabled={busy} onClick={onClose} aria-label="Cerrar">X</button></div>
  {delivery&&plantName&&<p>{plantName}</p>}
  {row.reference&&<p><strong>{row.reference}</strong></p>}{row.recipient&&<p>{row.recipient}</p>}
  <p>Cargados: <strong>{kilograms(loaded)}</strong></p>
  <form className="modal-form" autoComplete="off" onSubmit={save}>
   {delivery&&<label>Fecha de recepción<input type="date" required disabled={busy} min={row.event_date} max={argentinaDay()} value={date} onChange={event=>setDate(event.target.value)}/></label>}
   <label>Kilogramos descargados<input ref={input} autoComplete="off" inputMode="numeric" required disabled={busy} value={amount} onChange={event=>setAmount(event.target.value)} placeholder="Ej.: 29.000"/></label>
   <label>Merma (kg)<input autoComplete="off" inputMode="numeric" disabled={busy} value={shrinkage} onChange={event=>setShrinkage(event.target.value)} placeholder="Ej.: 2.000"/></label>
   <small>Ingresá 0 si no hubo merma. Si todavía no tenés el dato, podés completarlo después.</small>
   {available!==null&&<p aria-live="polite">Kilogramos disponibles <strong>{kilograms(available)}</strong></p>}
   {parsed!==null&&<p>Diferencia (carga − descarga): <strong>{kilograms(loaded-parsed)}</strong></p>}
   <small>{delivery?'El saldo de la planta se actualiza con los kilos descargados menos la merma.':'El stock se calcula con el peso cargado en origen.'}</small>
   {error&&<p className="warning-box" role="alert">{error}</p>}
   <div className="modal-actions"><button className="secondary-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="primary-button" type="submit" disabled={busy}>{busy?'Guardando...':delivery?'Guardar recepción':'Guardar descarga'}</button></div>
  </form>
 </section></div>;
}

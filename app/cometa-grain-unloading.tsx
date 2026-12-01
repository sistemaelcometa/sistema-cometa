"use client";
import * as React from "react";
import {supabase} from "@/lib/supabase/client";
import {kilograms,loadedKilograms,parseKilograms} from "@/lib/cometa-grain";
import type {GrainEvent} from "@/lib/cometa-grain";

export function CometaGrainUnloading({organization,events,onClose,onSaved}:{organization:string;events:GrainEvent[];onClose:()=>void;onSaved:(kg:number)=>void}){
 const row=events[0],previous=row.unloaded_kg??null,loaded=loadedKilograms(events);
 const [amount,setAmount]=React.useState(previous===null?'':new Intl.NumberFormat('es-AR').format(previous)),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
 const working=React.useRef(false),input=React.useRef<HTMLInputElement>(null),parsed=parseKilograms(amount);
 React.useEffect(()=>{input.current?.focus()},[]);
 async function save(event:React.FormEvent){
  event.preventDefault();if(working.current||!supabase)return;
  if(parsed===null){setError('Ingresá kilogramos enteros. Por ejemplo: 29000 o 29.000.');return}
  working.current=true;setBusy(true);setError('');
  try{
   const {data,error:saveError}=await supabase.rpc('save_cometa_grain_unloading',{target_organization_id:organization,target_event_id:row.id,entry_unloaded_kg:parsed,expected_unloaded_kg:previous});
   if(saveError)throw saveError;
   onSaved(Number(data.unloaded_kg));
  }catch(err){setError((err as {message?:string}).message||'No se pudo guardar la descarga. Podés reintentar.')}
  finally{working.current=false;setBusy(false)}
 }
 return <div className="modal-backdrop stacked-modal"><section className="modal" role="dialog" aria-modal="true" aria-label="Kilogramos descargados" aria-busy={busy}>
  <div className="section-title"><h3>Kilogramos descargados</h3><button className="icon-button" disabled={busy} onClick={onClose} aria-label="Cerrar">X</button></div>
  {row.reference&&<p><strong>{row.reference}</strong></p>}{row.recipient&&<p>{row.recipient}</p>}
  <p>Cargados: <strong>{kilograms(loaded)}</strong></p>
  <form className="modal-form" autoComplete="off" onSubmit={save}>
   <label>Kilogramos descargados<input ref={input} autoComplete="off" inputMode="numeric" required disabled={busy} value={amount} onChange={event=>setAmount(event.target.value)} placeholder="Ej.: 29.000"/></label>
   {parsed!==null&&<p>Diferencia (carga − descarga): <strong>{kilograms(loaded-parsed)}</strong></p>}
   <small>El stock conserva la cantidad cargada. Este dato registra el peso recibido en destino.</small>
   {error&&<p className="warning-box" role="alert">{error}</p>}
   <div className="modal-actions"><button className="secondary-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="primary-button" type="submit" disabled={busy}>{busy?'Guardando...':'Guardar descarga'}</button></div>
  </form>
 </section></div>;
}

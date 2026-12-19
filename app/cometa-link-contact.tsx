"use client";

import * as React from "react";
import {supabase} from "@/lib/supabase/client";
import {findContactByName,type CometaContact} from "@/lib/cometa-contacts";
import {CometaContactInput} from "./cometa-contact-input";

export function CometaLinkContact({organization,movement,contacts,onClose,onSaved}:{
 organization:string;movement:{id:string;concept:string;counterparty:string|null};contacts:CometaContact[];onClose:()=>void;onSaved:()=>void;
}){
 const [name,setName]=React.useState(movement.counterparty||"");
 const [busy,setBusy]=React.useState(false),[error,setError]=React.useState("");
 const working=React.useRef(false),dialog=React.useRef<HTMLDialogElement>(null),inputId=React.useId();
 const selected=findContactByName(contacts,name);
 React.useEffect(()=>{
  const element=dialog.current;
  element?.showModal();
  return()=>{element?.close()};
 },[]);
 async function save(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!supabase||working.current||!selected)return;
  working.current=true;setBusy(true);setError("");
  try{
   const result=await supabase.rpc("link_cometa_movement_contact",{target_organization_id:organization,target_movement_id:movement.id,target_contact_id:selected.id});
   if(result.error)throw result.error;
   onSaved();
  }catch(err){setError((err as {message?:string})?.message||"No se pudo vincular el contacto.")}
  finally{working.current=false;setBusy(false)}
 }
 return <dialog ref={dialog} className="modal cometa-link-contact" aria-label="Vincular contacto" onCancel={event=>{event.preventDefault();if(!working.current)onClose()}}>
  <h3>Vincular contacto</h3><p>{movement.concept}</p>
  <form className="modal-form" onSubmit={save}>
   <fieldset className="cometa-form-fields" disabled={busy}>
    <CometaContactInput id={inputId} label="Contacto" value={name} contacts={contacts} onChange={value=>{setName(value);setError("")}}/>
   </fieldset>
   {error&&<p className="warning-box" role="alert">{error}</p>}
   <div className="modal-actions">
    <button className="secondary-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button>
    <button className="primary-button" type="submit" disabled={busy||!selected}>{busy?"Vinculando...":"Vincular contacto"}</button>
   </div>
  </form>
 </dialog>;
}

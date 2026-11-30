"use client";

import * as React from "react";
import {supabase} from "@/lib/supabase/client";
import type {CometaContact,ContactRole} from "@/lib/cometa-contacts";

export function CometaContactForm({organization,initial,defaultName="",defaultRole="supplier",onClose,onSaved}:{organization:string;initial?:CometaContact|null;defaultName?:string;defaultRole?:ContactRole;onClose:()=>void;onSaved:(contact:CometaContact)=>void}){
 const [name,setName]=React.useState(initial?.name||defaultName),[role,setRole]=React.useState<ContactRole>(initial?.party_role||defaultRole);
 const [taxId,setTaxId]=React.useState(initial?.tax_id||""),[contact,setContact]=React.useState(initial?.contact||"");
 const [busy,setBusy]=React.useState(false),[error,setError]=React.useState("");
 const working=React.useRef(false),dialog=React.useRef<HTMLElement>(null);
 const title=initial?"Editar contacto":"Agregar contacto";
 React.useEffect(()=>{
  const previous=document.activeElement as HTMLElement|null;
  dialog.current?.querySelector<HTMLInputElement>("input")?.focus();
  return()=>{if(previous?.isConnected)previous.focus()};
 },[]);
 async function save(event:React.FormEvent){
  event.preventDefault();if(!supabase||working.current)return;
  working.current=true;setBusy(true);setError("");
  try{
   const {data,error:saveError}=await supabase.rpc("save_cometa_contact",{target_organization_id:organization,target_contact_id:initial?.id||null,contact_name:name.trim(),contact_tax_id:taxId.trim(),contact_details:contact.trim(),contact_role:role});
   if(saveError)throw saveError;
   if(!data?.id)throw new Error("No se pudo confirmar el contacto guardado. Volvé a consultar los contactos antes de reintentar.");
   onSaved(data as CometaContact);
  }catch(err){setError((err as {message?:string}).message||"No se pudo guardar el contacto.")}
  finally{working.current=false;setBusy(false)}
 }
 function keyDown(event:React.KeyboardEvent){
  if(event.key==="Escape"){event.stopPropagation();if(!working.current)onClose();return}
  if(event.key!=="Tab")return;
  const elements=Array.from(dialog.current?.querySelectorAll<HTMLElement>('input:not(:disabled),select:not(:disabled),button:not(:disabled)')||[]),first=elements[0],last=elements.at(-1);
  if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
 }
 return <div className="modal-backdrop stacked-modal"><section ref={dialog} className="modal" role="dialog" aria-modal="true" aria-label={title} aria-busy={busy} onKeyDown={keyDown}>
  <h3>{title}</h3>
  <form className="modal-form" autoComplete="off" onSubmit={save}>
   <fieldset className="cometa-form-fields" disabled={busy}>
    <label>Nombre / razón social<input autoComplete="off" required maxLength={200} value={name} onChange={event=>setName(event.target.value)}/></label>
    <label>Tipo<select aria-label="Tipo de contacto" value={role} onChange={event=>setRole(event.target.value as ContactRole)}><option value="supplier">Proveedor</option><option value="buyer">Comprador</option><option value="both">Proveedor y comprador</option></select></label>
    <label>CUIT<input autoComplete="off" maxLength={30} value={taxId} onChange={event=>setTaxId(event.target.value)}/></label>
    <label>Contacto<input autoComplete="off" maxLength={200} value={contact} onChange={event=>setContact(event.target.value)} placeholder="Teléfono o email"/></label>
   </fieldset>
   {error&&<p className="warning-box" role="alert">{error}</p>}
   <div className="modal-actions"><button className="secondary-button" type="button" disabled={busy} onClick={onClose}>Cancelar</button><button className="primary-button" disabled={busy} type="submit">{busy?"Guardando...":"Guardar contacto"}</button></div>
  </form>
 </section></div>;
}

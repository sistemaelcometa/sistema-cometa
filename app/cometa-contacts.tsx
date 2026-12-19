"use client";
import * as React from "react";
import {supabase} from "@/lib/supabase/client";
import {CometaContactForm} from "./cometa-contact-form";
import {CometaContactHistory} from "./cometa-contact-history";

import {contactRoleLabels} from "@/lib/cometa-contacts";
import type {CometaContact} from "@/lib/cometa-contacts";
export function useCometaContacts(organization?:string){
 const [contacts,setContacts]=React.useState<CometaContact[]>([]),[error,setError]=React.useState(""),[loading,setLoading]=React.useState(false),[version,setVersion]=React.useState(0);
 React.useEffect(()=>{
  let cancelled=false;setContacts([]);setError("");
  if(!organization||!supabase)return;
  setLoading(true);
  (async()=>{
   const rows:CometaContact[]=[];
   for(let offset=0;;offset+=1000){
    const {data,error}=await supabase!.from("cometa_suppliers").select("id,name,tax_id,contact,party_role").eq("organization_id",organization).is("archived_at",null).order("name").order("id").range(offset,offset+999);
    if(error)throw error;if(cancelled)return;rows.push(...data);if(data.length<1000)break;
   }
   if(!cancelled)setContacts(rows);
  })().catch(err=>{if(!cancelled)setError(err.message||"No se pudieron cargar los contactos.")}).finally(()=>{if(!cancelled)setLoading(false)});
  return()=>{cancelled=true};
 },[organization,version]);
 const remember=React.useCallback((contact:CometaContact)=>setContacts(rows=>[...rows.filter(row=>row.id!==contact.id),contact].sort((a,b)=>a.name.localeCompare(b.name,'es-AR'))),[]);
 return {contacts,error,loading,reload:()=>setVersion(value=>value+1),remember};
}

export function CometaContacts({organization,canWrite,contacts,loading,error,movementVersion,onChanged}:{organization:string;canWrite:boolean;contacts:CometaContact[];loading:boolean;error:string;movementVersion:number;onChanged:()=>void}){
 const [search,setSearch]=React.useState(""),[editing,setEditing]=React.useState<CometaContact|null|undefined>(),[busy,setBusy]=React.useState(false),[message,setMessage]=React.useState(""),[archiving,setArchiving]=React.useState<CometaContact|null>(null);
 const [roleFilter,setRoleFilter]=React.useState("");
 const [history,setHistory]=React.useState<CometaContact|null>(null);
 const working=React.useRef(false);
 function edit(row:CometaContact|null){setEditing(row);setMessage("")}
 async function archive(){
  if(!supabase||!archiving||working.current)return;working.current=true;setBusy(true);setMessage("");
  try{const {error}=await supabase.rpc("archive_cometa_supplier",{target_organization_id:organization,target_supplier_id:archiving.id});if(error)throw error;setArchiving(null);onChanged()}
  catch(err){setMessage((err as {message?:string}).message||"No se pudo archivar el contacto.")}
  finally{working.current=false;setBusy(false)}
 }
 const rows=contacts.filter(row=>(!roleFilter||row.party_role===roleFilter||row.party_role==="both")&&[row.name,row.tax_id,row.contact].some(text=>text.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));
 if(history)return <CometaContactHistory organization={organization} contact={history} version={movementVersion} onBack={()=>setHistory(null)}/>;
 return <section className="panel"><div className="section-title"><h3>Proveedores y compradores</h3>{canWrite&&<button className="secondary-button" onClick={()=>edit(null)}>Agregar contacto</button>}</div>
  <div className="cometa-contact-filters"><label className="field">Buscar contacto<input type="search" autoComplete="off" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Nombre, CUIT o contacto"/></label><label className="field">Tipo<select aria-label="Filtrar contactos por tipo" value={roleFilter} onChange={event=>setRoleFilter(event.target.value)}><option value="">Todos</option><option value="supplier">Proveedores</option><option value="buyer">Compradores</option></select></label></div>
  {error&&<p className="warning-box" role="alert">{error}</p>}{message&&editing===undefined&&!archiving&&<p className="warning-box" role="alert">{message}</p>}
  {loading?<p role="status">Cargando contactos...</p>:rows.length===0?<p className="empty-state">No hay contactos para mostrar.</p>:<div className="responsive-table"><table className="cometa-suppliers-table"><thead><tr><th>Nombre / razón social</th><th>Tipo</th><th>CUIT</th><th>Contacto</th><th>Acciones</th></tr></thead><tbody>{rows.map(row=><tr key={row.id}><td>{row.name}</td><td>{contactRoleLabels[row.party_role]}</td><td>{row.tax_id||"-"}</td><td>{row.contact||"-"}</td><td><div className="inline-actions"><button className="small-button" onClick={()=>setHistory(row)}>Ver historial</button>{canWrite&&<><button className="small-button" onClick={()=>edit(row)}>Editar</button><button className="small-button" onClick={()=>{setArchiving(row);setMessage("")}}>Archivar</button></>}</div></td></tr>)}</tbody></table></div>}
  {editing!==undefined&&<CometaContactForm organization={organization} initial={editing} onClose={()=>setEditing(undefined)} onSaved={()=>{setEditing(undefined);onChanged()}}/>}
  {archiving&&<div className="modal-backdrop stacked-modal"><section className="modal" role="dialog" aria-modal="true" aria-label="Archivar contacto"><h3>Archivar contacto</h3><p>{archiving.name}</p><p>Dejará de aparecer en las sugerencias. Los movimientos anteriores conservan sus datos.</p>{message&&<p className="warning-box" role="alert">{message}</p>}<div className="modal-actions"><button className="secondary-button" disabled={busy} onClick={()=>setArchiving(null)}>Cancelar</button><button className="primary-button" disabled={busy} onClick={archive}>{busy?"Archivando...":"Archivar contacto"}</button></div></section></div>}
 </section>;
}

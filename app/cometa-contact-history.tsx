"use client";

import * as React from "react";
import {supabase} from "@/lib/supabase/client";
import {formatPaymentCurrency} from "@/lib/urban-payment-amounts";
import type {CometaContact} from "@/lib/cometa-contacts";

type ContactMovement={
 id:string;kind:"income"|"expense";movement_date:string;concept:string;notes:string|null;
 document_number:string|null;amount:number;currency:"ARS"|"USD";status:"valid"|"voided";
 category:{name:string}|null;
};
const pageSize=20;

export function CometaContactHistory({organization,contact,version,onBack}:{
 organization:string;contact:CometaContact;version:number;onBack:()=>void;
}){
 const [rows,setRows]=React.useState<ContactMovement[]>([]);
 const [total,setTotal]=React.useState(0),[page,setPage]=React.useState(1);
 const [loading,setLoading]=React.useState(true),[error,setError]=React.useState("");
 const [retry,setRetry]=React.useState(0);
 const backButton=React.useRef<HTMLButtonElement>(null);
 React.useEffect(()=>{backButton.current?.focus()},[]);
 React.useEffect(()=>{
  const client=supabase;
  if(!client){setError("Sin conexión con Caja.");setLoading(false);return}
  const controller=new AbortController(),offset=(page-1)*pageSize;
  setLoading(true);setError("");
  void (async()=>{
   const result=await client.from("cometa_movements")
    .select("id,kind,movement_date,concept,notes,document_number,amount,currency,status,category:cometa_categories(name)",{count:"exact"})
    .eq("organization_id",organization).eq("contact_id",contact.id)
    .order("movement_date",{ascending:false}).order("created_at",{ascending:false}).order("id")
    .range(offset,offset+pageSize-1).abortSignal(controller.signal);
   if(controller.signal.aborted)return;
   if(result.error)throw result.error;
   setRows(result.data as unknown as ContactMovement[]);
   setTotal(result.count??0);
  })().catch(err=>{
   if(!controller.signal.aborted)setError((err as {message?:string})?.message||"No se pudo cargar el historial de Caja.");
  }).finally(()=>{if(!controller.signal.aborted)setLoading(false)});
  return()=>controller.abort();
 },[organization,contact.id,page,version,retry]);
 const pages=Math.max(1,Math.ceil(total/pageSize));
 return <section className="panel" aria-label="Historial de Caja del contacto">
  <div className="section-title">
   <div><h3>{contact.name}</h3><p>Historial de Caja</p></div>
   <button ref={backButton} className="secondary-button" type="button" onClick={onBack}>Volver a contactos</button>
  </div>
  {loading?<p role="status">Cargando movimientos asociados...</p>:error?
   <div className="warning-box" role="alert">{error} <button className="small-button" type="button" onClick={()=>setRetry(value=>value+1)}>Reintentar</button></div>:
   !rows.length?<p className="empty-state">Este contacto todavía no tiene movimientos asociados.</p>:
   <div className="responsive-table"><table className="cometa-movements-table">
    <thead><tr>{["Fecha","Tipo","Categoría","Concepto","Factura","Moneda","Importe","Estado"].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
    <tbody>{rows.map(row=><tr key={row.id}>
     <td>{row.movement_date.split("-").reverse().join("/")}</td>
     <td><span className={"status-pill "+(row.kind==="income"?"success":"danger")}>{row.kind==="income"?"Ingreso":"Egreso"}</span></td>
     <td>{row.category?.name||"—"}</td><td>{row.concept}{row.notes&&<small className="payment-allocation-detail">{row.notes}</small>}</td>
     <td>{row.document_number||"—"}</td><td>{row.currency}</td>
     <td><strong>{formatPaymentCurrency(Number(row.amount),row.currency)}</strong></td>
     <td>{row.status==="voided"?"Anulado":"Vigente"}</td>
    </tr>)}</tbody>
   </table></div>}
  {!error&&pages>1&&<div className="table-pagination">
   <span>Página {page} de {pages}</span>
   <div className="inline-actions">
    <button className="secondary-button compact-action" type="button" disabled={page<=1||loading} onClick={()=>setPage(value=>value-1)}>Anterior</button>
    <button className="secondary-button compact-action" type="button" disabled={page>=pages||loading} onClick={()=>setPage(value=>value+1)}>Siguiente</button>
   </div>
  </div>}
 </section>;
}

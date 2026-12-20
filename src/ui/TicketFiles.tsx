import { useState } from 'react'
import { Busy, Retry, useRemote, useUi } from './common'

export function TicketFiles({id,writable}:{id:string;writable:boolean}) {
  const {t}=useUi(), [open,setOpen]=useState(false), [busy,setBusy]=useState(false),[err,setErr]=useState('')
  const path='tickets/'+id+'/attachments'
  const files=useRemote<{items:{id:string;size:number}[]}>(open?path:'')
  return <section>
    <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>{t('私密附件','Private attachments')}</button>
    {open && <div>
      <p>{t('只有本工单的用户和有处理权限的客服可下载截图。','Only the ticket owner and authorized support staff can download screenshots.')}</p>
      {files.error?<Retry {...files}/>:!files.value?<Busy/>:files.value.items.length?<ul>{files.value.items.map((v,i)=>
        <li key={v.id}><a href={'/api/'+path+'/'+v.id} download>{t('下载截图','Download screenshot')} {i+1} · {Math.ceil(v.size/1024)} KB</a></li>)}</ul>:<p>{t('暂无附件','No attachments yet')}</p>}
      {writable && <label>{t('添加 PNG 截图（最大 2 MiB）','Add PNG screenshot (up to 2 MiB)')}
        <input type="file" disabled={busy} accept="image/png" onChange={async e=>{
          const f=e.target.files?.[0];e.target.value='';if(!f)return;setErr('');setBusy(true)
          try {const res=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':f.type||'application/octet-stream'},body:f})
            if(!res.ok)throw Error((await res.json()).error);files.reload()
          }catch(err){setErr((err as Error).message)}finally{setBusy(false)}
        }}/>
      </label>}
      {err&&<p role="alert">{err}</p>}
    </div>}
  </section>
}

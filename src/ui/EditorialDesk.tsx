import { useRef, useState, type ComponentType } from 'react'
import { Busy, Empty, Modal, Retry, request, useRemote, useUi } from './common'
import { AdminList } from './AdminList'
import { Link } from '@tanstack/react-router'

type Preview=ComponentType<{value:string;previewId?:string}>
type Meta={id:string;slug:string;title:string;head:number;published:number|null;archived_at?:number|null}
type ImageRef={id:string;size:number}
type Draft={id:string;slug:string;title:string;category:string;body:string;cover:string;head:number;published:number|null;version:number;
  selected?:number;archived?:boolean;history:{seq:number;title:string}[];images:ImageRef[]}
type Result={id:string;version:number;head:number;published:number|null}

export function EditorialDesk({Preview}:{Preview:Preview}){
  const {t,state,run}=useUi(), [editing,edit]=useState(''), [query,search]=useState(''),[page,turn]=useState(0)
  const publish=!!state.admin||!!state.permissions?.includes('post.publish'),remove=!!state.admin||!!state.permissions?.includes('post.remove')
  const remote=useRemote<{items:Meta[];total:number}>(publish?'editorial?'+new URLSearchParams({query,offset:String(page*20)}):'',undefined,undefined,query?180:0)
  if(!publish)return <AdminList<Meta> operation="post.list" render={items=>items.map(p=><div key={p.id}>
    <Link to={'/blog/'+encodeURIComponent(p.slug)}>{p.title}</Link>
    {remove && <button onClick={()=>confirm(t('移除文章？','Remove article?')) && run('post.remove',{id:p.id})}>{t('移除','Remove')}</button>}
  </div>)}/>
  return <section className="records" aria-label={t('文章工作台','Editorial desk')}>
    <button type="button" onClick={()=>edit('new')}>{t('新建文章','New post')}</button>
    <label>{t('查找文章','Find an article')}<input type="search" value={query} onChange={e=>{search(e.target.value);turn(0)}}/></label>
    {remote.error?<Retry {...remote}/>:!remote.value?<Busy/>:remote.value.items.length===0?<Empty>{t('暂无匹配文章','No matching articles')}</Empty>:
      remote.value.items.map(p=><div className="row" key={p.id}><div><strong>{p.title}</strong> <small>{p.archived_at?t('已归档','Archived'):
        p.published==null?t('草稿','Draft'):p.head!==p.published?t('有未发布修订','Unpublished changes'):t('已发布','Published')}</small></div>
        <button onClick={()=>edit(p.id)}>{t('编辑','Edit')}</button></div>)}
    {(page>0||Number(remote.value?.total)>20)&&<nav><button disabled={!page} onClick={()=>turn(page-1)}>{t('上一页','Previous')}</button>
      <button disabled={(page+1)*20>=Number(remote.value?.total)} onClick={()=>turn(page+1)}>{t('下一页','Next')}</button></nav>}
    {editing&&<Modal wide title={t('编辑文章','Edit post')} close={()=>edit('')}><Editor key={editing} id={editing} Preview={Preview} canArchive={remove}
      changed={remote.reload} close={()=>{edit('');remote.reload()}}/></Modal>}
  </section>
}
function Editor({id,...rest}:{id:string;Preview:Preview;changed:()=>void;close:()=>void;canArchive:boolean}){
  const remote=useRemote<Draft>(id==='new'?'':'editorial/'+id)
  if(id!=='new'&&!remote.value)return remote.error?<Retry {...remote}/>:<Busy/>
  return <Form initial={remote.value} {...rest}/>
}
function Form({initial,Preview,changed,close,canArchive}:{initial?:Draft;Preview:Preview;changed:()=>void;close:()=>void;canArchive:boolean}){
  const {t}=useUi(),[id,setId]=useState(initial?.id??''),[version,ver]=useState(initial?.version),[head,setHead]=useState(initial?.head??0)
  const [title,setTitle]=useState(initial?.title??''),[slug,setSlug]=useState(initial?.slug??''),[category,setCategory]=useState(initial?.category??'')
  const [body,setBody]=useState(initial?.body??''),[cover,setCover]=useState(initial?.cover??''),[images,setImages]=useState<ImageRef[]>(initial?.images??[])
  const [history,setHistory]=useState(initial?.history??[]),[preview,show]=useState(false),[busy,wait]=useState(false),[msg,note]=useState('')
  const area=useRef<HTMLTextAreaElement>(null)
  async function job(fn:()=>Promise<void>){if(busy)return;wait(true);note('');try{await fn()}catch(e){note((e as Error).message)}finally{wait(false)}}
  async function save(){
    const r=await request(id?'editorial/'+id:'editorial',{version,title,slug,category,body,cover}) as Result
    setId(r.id);ver(r.version);setHead(r.head);setHistory(h=>[{seq:r.head,title},...h]);changed();return r
  }
  async function publish(){const r=await save();await request('editorial/'+r.id+'/publish',{version:r.version});close()}
  function useImage(file:string,asCover:boolean){
    if(asCover){setCover(file);return}
    const el=area.current,start=el?.selectionStart??body.length,end=el?.selectionEnd??start
    const markdown='!['+t('插图','Illustration')+'](/api/blog-images/'+file+')'
    setBody(body.slice(0,start)+markdown+body.slice(end));show(false)
    requestAnimationFrame(()=>{el?.focus();el?.setSelectionRange(start+markdown.length,start+markdown.length)})
  }
  const persisted=id&&head>0, imgUrl=(v:string)=>'/api/editorial/'+id+'/images/'+v
  return <form className="stack" onSubmit={e=>{e.preventDefault();void job(publish)}}>
    <fieldset disabled={busy} style={{display:'grid',gap:'0.9rem',minWidth:0,border:0,padding:0}}>
      <label>{t('标题','Title')}<input value={title} onChange={e=>setTitle(e.target.value)} required maxLength={200}/></label>
      <label>{t('永久路径','Slug')}<input value={slug} onChange={e=>setSlug(e.target.value)} readOnly={!!id} required maxLength={120} placeholder="new-release"/></label>
      <label>{t('分类','Category')}<input value={category} onChange={e=>setCategory(e.target.value)} maxLength={40}/></label>
      <label htmlFor="post-input">{t('正文','Body')} · Markdown</label>
      <textarea ref={area} id="post-input" value={body} onChange={e=>setBody(e.target.value)} rows={9} hidden={preview} maxLength={50000}/>
      <button type="button" onClick={()=>show(!preview)}>{preview?t('继续编辑','Keep editing'):t('预览','Preview')}</button>
      {preview&&<article aria-label={t('草稿预览','Draft preview')}><h2>{title}</h2>{cover&&<img src={imgUrl(cover)} alt="" style={{maxWidth:'100%'}}/>}<Preview value={body} previewId={id}/></article>}
      <section><h3>{t('文章图片','Article images')}</h3>
        {!persisted?<p>{t('先保存草稿，即可添加封面和正文插图。','Save a draft to add a cover and inline illustrations.')}</p>:
        <><label>{t('上传 PNG 图片（最大 2 MiB）','Upload PNG (up to 2 MiB)')}<input type="file" accept="image/png" onChange={e=>{
          const f=e.target.files?.[0];e.target.value='';if(!f)return
          void job(async()=>{const res=await fetch('/api/editorial/'+id+'/images',{method:'POST',headers:{'Content-Type':f.type||'application/octet-stream'},body:f})
            const data=await res.json();if(!res.ok)throw Error(data.error);setImages(a=>[data,...a]);note(t('图片已加入本文章，可插入正文或设为封面。','Image ready. Insert it in the body or use it as the cover.'))})
        }}/></label>
        {images.map((v,i)=><div key={v.id} style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
          <img src={imgUrl(v.id)} alt={t('图片','Image')+' '+(i+1)} width="56" height="56" style={{objectFit:'contain'}}/>
          <button type="button" onClick={()=>useImage(v.id,false)}>{t('插入正文','Insert into body')}</button>
          <button type="button" aria-pressed={cover===v.id} onClick={()=>cover===v.id?setCover(''):useImage(v.id,true)}>{cover===v.id?t('移除封面','Remove cover'):t('设为封面','Use as cover')}</button>
        </div>)}</>}
      </section>
      {history.length>0&&<label>{t('历史修订','Revision history')}<select defaultValue="" onChange={e=>{
        const seq=Number(e.target.value);e.target.value='';if(!seq||!confirm(t('将此版本复制到编辑器？未保存的编辑会被替换。','Copy this revision into the editor? Unsaved edits will be replaced.')))return
        void job(async()=>{const r=await request('editorial/'+id+'?revision='+seq) as Draft
          setTitle(r.title);setCategory(r.category);setBody(r.body);setCover(r.cover);setHistory(h=>[...new Map([...h,...r.history].map(v=>[v.seq,v])).values()])
          note(t('旧版已载入。保存为新修订后才会生效。','Revision loaded. Save it as a new draft to keep it.'))})
      }}><option value="">{t('选择要查看的版本','Choose a revision')}</option>{history.map(v=><option value={v.seq} key={v.seq}>v{v.seq} · {v.title}</option>)}</select></label>}
      <div className="group"><button type="button" disabled={!title.trim()||!slug.trim()} onClick={()=>void job(async()=>{const r=await save();note(t('草稿已保存','Draft saved')+' · v'+r.head)})}>{t('保存草稿','Save draft')}</button>
        <button type="submit" disabled={!body.trim()}>{t('发布','Publish')}</button>
        {canArchive&&persisted&&<button type="button" onClick={()=>{if(confirm(t('归档将下架公开页面和图片，保留所有修订。继续？','Archive the public page and its images? All revisions are retained.')))
          void job(async()=>{await request('editorial/'+id+'/archive',{version});close()})}}>{t('归档','Archive')}</button>}</div>
    </fieldset>
    <p role="status" aria-live="polite">{busy?t('处理中…','Working…'):msg}</p>
  </form>
}

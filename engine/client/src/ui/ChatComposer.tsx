import { useEffect, useId, useRef, useState, type ReactNode, type DragEvent } from 'react';
import { api, uploadFile } from '../api';
import { fileSize, type Attachment } from './MessageFiles';
import { activeMention, mentionSuggestions, type MentionMember } from './mentions';
import { memberOf } from '../store';
import { stop as hangUp, toggleMute, useVoice } from '../voice';
import { MicOff, MicOn } from './VoiceDock';

type Pending = {id:string;name:string;size:number;file?:File;preview?:string;uploaded?:Attachment};
export function useChatDraft({wid,thread,working,onEvents}:{wid:string;thread:string;working:boolean;onEvents:(update:any)=>void}) {
  const [text,setText]=useState(''),[files,setFiles]=useState<Pending[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[dragging,setDragging]=useState(false);
  const current=useRef<Pending[]>([]), depth=useRef(0), locked=useRef(false), alive=useRef(true);
  const updateFiles=(items:Pending[])=>{current.current=items;setFiles(items);};
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;for(const f of current.current)if(f.preview)URL.revokeObjectURL(f.preview);};},[]);
  const addFiles=(incoming:FileList|File[])=>{
    if(locked.current)return;
    const added:Pending[]=[];
    for(const file of Array.from(incoming)){
      added.push({id:crypto.randomUUID(),file,name:file.name,size:file.size,preview:/^image\/(png|jpeg|gif|webp)$/.test(file.type)?URL.createObjectURL(file):undefined});
    }
    updateFiles([...current.current,...added]);setError('');
  };
  const remove=(id:string)=>{if(locked.current)return;const f=current.current.find(f=>f.id===id);if(f?.preview)URL.revokeObjectURL(f.preview);updateFiles(current.current.filter(f=>f.id!==id));};
  const send=async(message=text,option=false)=>{
    const value=message.trim();if(working||locked.current||(!value&&!current.current.length))return;
    locked.current=true;setBusy(true);setError('');let optimistic='';
    try{
      const sent:Attachment[]=[];
      for(const item of current.current){
        const attachment=item.uploaded??await uploadFile(wid,thread,item.file!);
        item.uploaded=attachment;sent.push(attachment);
      }
      if(!alive.current)return;
      optimistic=crypto.randomUUID();
      onEvents((events:any[])=>[...events,{type:'ceo.message',text:value,attachments:sent,at:new Date().toISOString(),clientId:optimistic}]);
      await api(`/companies/${wid}/threads/${thread}/messages`,{body:{text:value,option,attachments:sent.map(f=>f.id)}});
      if(!alive.current)return;
      setText('');for(const f of current.current)if(f.preview)URL.revokeObjectURL(f.preview);updateFiles([]);
    }catch(e:any){
      if(optimistic)onEvents((events:any[])=>events.filter(e=>e.clientId!==optimistic));
      if(alive.current)setError(e.message);
    }finally{locked.current=false;if(alive.current)setBusy(false);}
  };
  const isFiles=(e:DragEvent)=>Array.from(e.dataTransfer.types).includes('Files');
  const dropHandlers={
    onDragEnter:(e:DragEvent)=>{if(isFiles(e)){e.preventDefault();depth.current++;setDragging(true);}},
    onDragOver:(e:DragEvent)=>{if(isFiles(e)){e.preventDefault();e.dataTransfer.dropEffect='copy';}},
    onDragLeave:(e:DragEvent)=>{e.preventDefault();if(--depth.current<=0){depth.current=0;setDragging(false);}},
    onDrop:(e:DragEvent)=>{if(isFiles(e)){e.preventDefault();e.stopPropagation();depth.current=0;setDragging(false);addFiles(e.dataTransfer.files);}},
  };
  return {text,setText,files,addFiles,remove,send,busy,error,dragging,dropHandlers};
}
type Draft=ReturnType<typeof useChatDraft>;
export function ChatComposer({draft,placeholder,working,onStop,extra,children,hint,mentionMembers=[]}:{draft:Draft;placeholder:string;working:boolean;onStop:()=>void;extra?:ReactNode;children?:ReactNode;hint?:ReactNode;mentionMembers?:MentionMember[]}) {
  const input=useRef<HTMLInputElement>(null);
  const textarea=useRef<HTMLTextAreaElement>(null), listId=useId();
  const [caret,setCaret]=useState(0),[selected,setSelected]=useState(0),[dismissed,setDismissed]=useState(false);
  // a call is on: what you say appears in this box as you speak (and is sent when you stop), and you can type here as well
  const voice=useVoice(), calling=voice.mode!=='off', auto=useRef(false);
  useEffect(()=>{
    if(!calling){auto.current=false;return;}
    if(voice.phase==='listening'||voice.phase==='starting'){ if(voice.heard&&(auto.current||!draft.text)){auto.current=true;draft.setText(voice.heard);} }
    else if(auto.current){auto.current=false;draft.setText('');}                          // it was sent: it is in the chat now
  },[calling,voice.heard,voice.phase]);
  const submit=()=>{ if(!calling)void draft.send(); };                                   // during a call the box only shows what you say
  const partner=voice.target?memberOf(voice.target)?.name:null;
  const status=voice.error?voice.error:voice.holding?'Listening… let go of Space to send':voice.ptt&&voice.muted&&voice.phase==='listening'?'Muted: hold Space to talk':voice.muted?'Microphone muted: unmute to talk':voice.phase==='listening'?'Listening… just talk, or hold Space':voice.phase==='thinking'?'Thinking…':voice.phase==='speaking'?'Speaking… (talk to interrupt)':'Starting the microphone…';
  const mention=activeMention(draft.text,caret);
  const suggestions=mention&&!dismissed?mentionSuggestions(mentionMembers,mention.query):[];
  const active=Math.min(selected,Math.max(0,suggestions.length-1));
  const insert=(member:MentionMember)=>{
    if(!mention)return;
    const suffix=draft.text.slice(mention.end), space=/^\s/.test(suffix)?'':' ';
    const prefix=draft.text.slice(0,mention.start)+`@${member.name}`+space;
    draft.setText(prefix+suffix);setDismissed(true);setCaret(prefix.length);
    requestAnimationFrame(()=>{textarea.current?.focus();textarea.current?.setSelectionRange(prefix.length,prefix.length);});
  };
  return <div className={`composer${calling?' calling':''}`}>
    {draft.files.length>0&&<div className="pending-files" aria-label="Files to send">{draft.files.map(f=><div className="pending-file" key={f.id}>
      {f.preview&&<img src={f.preview} alt={f.name}/>}<span><b dir="auto">{f.name}</b><small>{fileSize(f.size)}{f.uploaded?' · Ready':''}</small></span><button className="x" disabled={draft.busy} aria-label={`Remove ${f.name}`} onClick={()=>draft.remove(f.id)}>✕</button>
    </div>)}</div>}
    {draft.error&&<div className="composer-error" role="alert">{draft.error} Your draft is kept; you can retry.</div>}
    <div className="composer-input">
      {suggestions.length>0&&<div id={listId} className="mention-suggestions" role="listbox" aria-label="Mention teammates">
        {suggestions.map((m,i)=><button type="button" id={`${listId}-${i}`} key={m.id} role="option" aria-selected={i===active} className={i===active?'selected':''} onPointerDown={e=>e.preventDefault()} onClick={()=>insert(m)}><strong dir="auto">@{m.name}</strong>{m.job&&<small dir="auto">{m.job}</small>}</button>)}
      </div>}
      <textarea ref={textarea} dir="auto" aria-label={placeholder} aria-autocomplete="list" aria-controls={suggestions.length?listId:undefined} aria-expanded={suggestions.length>0} aria-activedescendant={suggestions.length?`${listId}-${active}`:undefined} value={draft.text} placeholder={calling?(voice.ptt&&voice.muted&&voice.phase==='listening'?'Muted: hold Space to talk…':voice.muted?'Microphone muted':voice.phase==='thinking'?'Thinking…':voice.phase==='speaking'?'Speaking…':'Listening…'):placeholder} rows={2} disabled={draft.busy} readOnly={calling}
        onChange={e=>{auto.current=false;draft.setText(e.target.value);setCaret(e.target.selectionStart);setSelected(0);setDismissed(false);}}
        onSelect={e=>setCaret(e.currentTarget.selectionStart)}
        onBlur={()=>setDismissed(true)} onFocus={()=>setDismissed(false)}
        onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();draft.addFiles(e.clipboardData.files);}}}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing)return;
          if(suggestions.length){
            if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setSelected((active+(e.key==='ArrowDown'?1:-1)+suggestions.length)%suggestions.length);return;}
            if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setDismissed(true);return;}
            if((e.key==='Enter'&&!e.shiftKey)||e.key==='Tab'){e.preventDefault();insert(suggestions[active]);return;}
          }
          if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();submit();}
        }}/>
    </div>
    <div className="composer-actions">
      <input ref={input} type="file" multiple hidden onChange={e=>{if(e.target.files)draft.addFiles(e.target.files);e.target.value='';}}/>
      {!calling&&<button className="btn small" title="Attach files" aria-label="Attach files" disabled={draft.busy} onClick={()=>input.current?.click()}>＋ File</button>}
      {!calling&&extra}
      {calling&&<button type="button" className={`btn small ${voice.muted?'on-mute':''}`} title={voice.muted?'Unmute the microphone':'Mute the microphone'} aria-pressed={voice.muted} onClick={toggleMute}>{voice.muted?<MicOff/>:<MicOn/>}{voice.muted?'Unmute':'Mute'}</button>}
      {calling&&<button type="button" className="btn small hangup" onClick={hangUp}>Hang up</button>}
      {!calling&&(working?<button className="btn small" onClick={onStop}>Stop</button>:<button className="btn small primary" disabled={draft.busy||(!draft.text.trim()&&!draft.files.length)} onClick={submit}>{draft.busy?'Sending…':'Send'}</button>)}
    </div>
    {calling?<div className="composer-hint voice-status"><b>{partner?`Talking with ${partner}`:'All hands'}</b> · {status}</div>:(hint??<div className="composer-hint">Drop or paste files to attach · Shift+Enter for a new line</div>)}
    {children}
  </div>;
}
export function DropHint(){return <div className="chat-drop-hint">Drop images or files to attach them</div>;}

let dossier=null, identity=null, drafts=[], workflow=null, busy=false;
const $=id=>document.getElementById(id), pretty=x=>JSON.stringify(x,null,2);
let families={},lookupIncluded=false,searchLimits={},sameReviewerSecond=false;
function el(tag,text,parent){const e=document.createElement(tag);e.textContent=text;parent.append(e);return e}
function message(text,kind){$('status').textContent=text;$('status').classList.toggle('warn',kind==='warn')}
const STATE_LABELS={AWAITING_REVIEW:'Needs meaning review',AWAITING_ARBITRATION:'Awaiting second review',ADJUDICATED:'Meaning approved',NEEDS_CONTEXT:'Needs more context',REJECTED:'Interpretation rejected',UNRESOLVED:'Unresolved'};
const LOOKUP_LABELS={HITS:'results found',NO_RESULTS:'no results',SEARCH_FAILED:'search failed',UNAVAILABLE:'not available'};
function stateLabel(x){return STATE_LABELS[x]||String(x||'').replaceAll('_',' ').toLowerCase()}
function lookupLabel(x){return LOOKUP_LABELS[x]||(x?String(x).replaceAll('_',' ').toLowerCase():'not searched')}
const TASK_LABELS={meaning:'Needs meaning review',context:'Needs more context',terminology:'Needs terminology review',done:'Review complete',closed:'Interpretation rejected',not_sampled:'Agreed, not sampled'};
function queueLabel(i,b){b.replaceChildren(document.createTextNode(i.id));if(i.priority==='PRIORITY'){const p=el('span','Priority',b);p.className='chip bad';p.title='Safety signal or risk wording: review first'}if(i.text){const q=el('span','“'+i.text+'”',b);q.className='qtext';q.title=i.text}el('small',(TASK_LABELS[i.next_task]||stateLabel(i.state))+(i.second_opinion?' · second opinion requested':'')+(i.flag&&i.flag!=='active'?' · '+i.flag:''),b)}
// Queue filters by next unfinished task (computed on the server from recorded decisions).
let queueItems=[],queueFilter='todo',hideFlagged=true;try{queueFilter=localStorage.getItem('farajaQueueFilter')||'todo';hideFlagged=localStorage.getItem('farajaHideFlagged')!=='no'}catch(e){}
const flagged=i=>i.flag&&i.flag!=='active';
const PENDING=['meaning','terminology','context'];
const FILTERS=[['todo','To do',i=>PENDING.includes(i.next_task)],['all','All',()=>true],['meaning','Needs meaning',i=>i.next_task==='meaning'],['terminology','Needs terminology',i=>i.next_task==='terminology'],['context','Needs context',i=>i.next_task==='context'],['done','Complete',i=>['done','closed'].includes(i.next_task)],['not_sampled','Not sampled',i=>i.next_task==='not_sampled']];
function renderQueue(){const f=$('queueFilter');f.hidden=false;f.replaceChildren();const s=$('queueSearch');s.hidden=false;const words=s.value.trim().toLocaleLowerCase();
 const shown=queueItems.filter(i=>!(hideFlagged&&flagged(i))&&(!words||(i.id+' '+(i.text||'')).toLocaleLowerCase().includes(words)));for(const [key,label,test] of FILTERS){const n=shown.filter(test).length;if(key!=='all'&&!n&&queueFilter!==key)continue;const b=el('button',label+' ('+n+')',f);b.type='button';b.setAttribute('aria-pressed',String(queueFilter===key));b.onclick=()=>{queueFilter=key;try{localStorage.setItem('farajaQueueFilter',key)}catch(e){}renderQueue()}}
 const test=(FILTERS.find(x=>x[0]===queueFilter)||FILTERS[0])[2];$('queue').replaceChildren();
 // Open priority cases first; otherwise keep the server's order.
 const urgent=i=>i.priority==='PRIORITY'&&!['done','closed'].includes(i.next_task);
 const nFlagged=queueItems.filter(flagged).length;if(nFlagged){const l=el('label','',f);l.className='hideFlagged';const box=document.createElement('input');box.type='checkbox';box.checked=hideFlagged;l.append(box,document.createTextNode('Hide test and withdrawn cases ('+nFlagged+')'));box.onchange=()=>{hideFlagged=box.checked;try{localStorage.setItem('farajaHideFlagged',hideFlagged?'yes':'no')}catch(e){}renderQueue()}}
 const list=shown.filter(test).sort((a,b)=>urgent(b)-urgent(a)),open=dossier?.source.utterance_id,pinned=open&&!list.some(i=>i.id===open)?queueItems.find(i=>i.id===open):null;
 if(pinned){const b=el('button','',$('queue'));b.dataset.id=pinned.id;queueLabel(pinned,b);b.classList.add('current','pinned');el('span','Open now',b).className='pinLabel';b.onclick=()=>load(pinned.id)}
 list.forEach(i=>{const b=el('button','',$('queue'));b.dataset.id=i.id;queueLabel(i,b);b.classList.toggle('current',i.id===open);b.onclick=()=>load(i.id)});if(!list.length)el('p',words?'No cases match “'+s.value.trim()+'”.':queueFilter==='todo'?'Nothing left to review. Add a new expression, or see Complete.':'No cases in this filter.',$('queue')).className='muted'}
let toastTimer=null;function toast(text,kind,action){const t=$('toast');clearTimeout(toastTimer);t.replaceChildren();if(kind==='busy')el('span','',t).className='spinner';t.append(document.createTextNode(text));t.className=kind||'';t.hidden=false;
 // With an action the toast stays until used or closed, so a finished background task is not missed.
 if(action){const a=el('button',action.label,t);a.type='button';a.className='toastAction';a.onclick=()=>{t.hidden=true;action.onclick()};const c=el('button','×',t);c.type='button';c.className='toastClose';c.setAttribute('aria-label','Close');c.onclick=()=>t.hidden=true;return}
 if(kind!=='busy')toastTimer=setTimeout(()=>t.hidden=true,6000)}
const PLAIN={COMPLETED:'Completed',FAILED:'Failed',TIMEOUT:'Timed out',INVALID_OUTPUT:'Unreadable reply',SIMULATED_NOT_APPROVED:'Not approved (test entry)',CANDIDATES:'entries found',NO_MATCH:'no match',NOT_CONFIGURED:'not set up'};
function plain(code){const c=String(code||'');return PLAIN[c]||(/^[A-Z0-9_]+$/.test(c)&&c.length>2?c.charAt(0)+c.slice(1).toLowerCase().replaceAll('_',' '):c)}
function dictCount(info){const n=info?.entries?.length||0;return info?.state==='NOT_CONFIGURED'?'no dictionary set up':n?n+' matching entr'+(n===1?'y':'ies'):'no matching entry'}
function when(ts){const t=new Date(ts);if(isNaN(t))return String(ts||'');const hm=t.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});return (t.toDateString()===new Date().toDateString()?'today':t.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}))+' at '+hm}
function show(id,value){$(id).textContent=typeof value==='string'?value:pretty(value)}
function option(parent,value,text){const e=el('option',text,parent);e.value=value;return e}
function field(parent,label,value,kind='input'){const l=el('label',label,parent),e=el(kind,'',l);e.setAttribute('aria-label',label);e.value=value||'';return e}
async function api(path,body){const r=await fetch(path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+$('token').value,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const x=await r.json();if(!r.ok){const e=Error(x.error);e.field=x.field;throw e;}return x}
async function queue(){try{const q=await api('/api/queue');try{localStorage.setItem('farajaToken',$('token').value)}catch(e){}document.body.dataset.auth='in';$('signInError').hidden=true;$('tokenLabel').hidden=$('connect').hidden=$('tokenNote').hidden=true;$('signOut').hidden=false;identity=q.identity;families=q.categories;workflow=q.workflow;lookupIncluded=q.include_lookup_only;searchLimits=q.search_limits||{};sameReviewerSecond=!!q.second_opinion_same_reviewer; $('startRun').disabled=q.mode==='fixture'||!identity.roles.includes('reviewer')||!!activeRun; if(!$('in_utterance_id').value)$('in_utterance_id').value=q.suggested_id;show('identity',identity.id+(identity.simulated?' · Simulated account':''));$('newExpression').hidden=$('openScorecard').hidden=false;renderModelSets(q);queueItems=q.items;renderQueue();if(!dossier)message('Choose a case from the queue, or add a new expression.')}catch(e){if(/token/i.test(e.message)){try{localStorage.removeItem('farajaToken')}catch(_){}$('tokenLabel').hidden=$('connect').hidden=$('tokenNote').hidden=false;$('signOut').hidden=true}if(document.body.dataset.auth!=='in'){document.body.dataset.auth='out';signInError(/token/i.test(e.message)?'That token was not recognised. Check it and try again, or ask the study team for a new one.':e.message)}message(e.message,'warn')}}
function signInError(text){const x=$('signInError');x.textContent=text;x.hidden=!text;if(text)$('token').focus()}
// Unsaved-edit guard: any edit in the case forms marks the case dirty until the next render (load or save).
let dirty=false;for(const t of ['input','change'])document.addEventListener(t,e=>{if(e.target.closest?.('#meaningStep,#termStep,#recordStep,#modelSummary,#utteranceStep details'))dirty=true});
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}});
async function load(id){if(busy||activeRun){message('Finish the current operation before opening another case.','warn');return}
 if(dirty&&dossier&&!confirm('You have unsaved changes on '+dossier.source.utterance_id+'. Leave them and open '+id+'?'))return;if(dossier?.source.utterance_id!==id)forgetSignoff();try{dossier=await api('/api/dossier/'+encodeURIComponent(id));render();message('');document.querySelectorAll('#queue button').forEach(b=>b.classList.toggle('current',b.dataset.id===id))}catch(e){message(e.message,'warn')}}
function refs(){const r=[...document.querySelectorAll('.evidence:checked')].map(e=>e.value);if(!r.length)throw Error('Select at least one supporting evidence item in the Meaning step.');return r}
let pendingJob=null;
async function waitReviewJob(job,onProgress){
 pendingJob=job.id;
 while(true){
  const state=await api('/api/review-job/'+encodeURIComponent(job.id));
  const events=state.events||[],last=events.at(-1);
  if(last)onProgress(last.stage==='ranking'?'Ranking candidates against the approved meaning…':(last.resource||'')+' · '+(last.query||'')+' · '+(last.stage==='search_started'?'searching…':last.returned+' of '+(last.total_reported??'unknown')+' reported hits'));
  if(state.state==='COMPLETED'){pendingJob=null;return {source:{utterance_id:state.utterance_id},version:state.version};}
  if(['FAILED','INTERRUPTED'].includes(state.state)){pendingJob=null;const e=Error(state.error);e.field=state.field;throw e;}
  await new Promise(resolve=>setTimeout(resolve,800));
 }
}
function noSafetyConcern(){return $('risk').value==='not_flagged'}
function updateSafetyOptional(){document.querySelectorAll('[name=riskChoice]').forEach(r=>r.checked=r.value===$('risk').value);$('safetyDetail').hidden=noSafetyConcern();if(noSafetyConcern())clearIssue($('safety'))}
let lastButton=null;document.addEventListener('click',e=>{lastButton=e.target.closest?.('button')||lastButton},true);
async function save(operation,payload){
 if(busy||activeRun)return;busy=true;const trigger=lastButton?.isConnected?lastButton:null;trigger?.classList.add('saving');
 const uid=dossier.source.utterance_id,started=Date.now(),section=$(operation==='complete_review'?'meaningStep':['add_evidence','flag_case'].includes(operation)?'recordStep':'termStep');
 let progress=operation==='complete_review'&&['approve','multiple'].includes(payload.decision?.action)?'Checking your decision and searching MFOEM, MFOMD and SNOMED CT…':operation==='refresh_terminology'&&payload.search_terms?'Saving your search terms and searching MFOEM, MFOMD and SNOMED CT…':operation==='refresh_terminology'?'Searching saved approved terms in '+(payload.resources||['MFOEM','MFOMD','SNOMED_CT']).join(', ').replace('SNOMED_CT','SNOMED CT')+'…':operation==='signoff'?'Checking the local concept and all three source decisions…':'Saving '+operation.replaceAll('_',' ')+'…';
 const update=()=>{const text=uid+' · '+progress+' · '+Math.floor((Date.now()-started)/1000)+' seconds';message(text);toast(text,'busy')};
 section.setAttribute('aria-busy','true');$('status').classList.add('running');update();
 const timer=setInterval(update,1000);const controls=[...document.querySelectorAll('input,select,textarea,button')].map(e=>[e,e.disabled]);controls.forEach(([e])=>e.disabled=true);
 let success=false;
 try{
  const body={utterance_id:uid,version:dossier.version,decision:payload};
  let d;
  if(['complete_review','refresh_terminology','signoff'].includes(operation)){
   const job=await api('/api/background/'+operation,body);
   d=await waitReviewJob(job,text=>{progress=text;update()});
  }else d=await api('/api/'+operation,body);
  if(operation==='curate'&&conceptDrafts[conceptKey()])conceptDrafts[conceptKey()].clean=true;
  if(operation==='signoff')forgetSignoff();else if(operation==='mapping')skipSignoff=payload.resource;
  dossier=await api('/api/dossier/'+encodeURIComponent(uid));render();
  const item=queueItems.find(i=>i.id===uid);if(item){Object.assign(item,{state:dossier.state,next_task:dossier.progress?.next_task,flag:dossier.case_flag?.status||'active',second_opinion:!!dossier.second_opinion_request,priority:dossier.priority?.queue==='PRIORITY'?'PRIORITY':item.priority});renderQueue()}
  clearInterval(timer);success=true;
  const next=operation==='signoff'&&!PENDING.includes(dossier.progress?.next_task)?nextCaseToDo():null;
  if(next)toast('Saved '+uid+'. Sign-off complete.','ok',{label:'Next case: '+next.id,onclick:()=>load(next.id)});else toast('Saved '+uid+' · version '+d.version,'ok');
  message('Saved '+uid+' · version '+d.version+' in '+((Date.now()-started)/1000).toFixed(1)+' seconds. '+(operation==='signoff'?'All three source decisions recorded.':operation==='complete_review'?'Meaning decision recorded. Review the terminology results if approved.':(operation==='flag_case'?'Case status saved.':operation==='refresh_terminology'?'Lookup rerun. Review the new candidates; earlier decisions for the rerun sources are now out of date.':'Decision recorded; no other relationship was automatically approved.')));
 }catch(e){clearInterval(timer);$('toast').hidden=true;if(pendingJob){message('Connection interrupted while job '+pendingJob+' may still be running. Reload the case and check its version before retrying. Your edits are still visible.','warn');}else serverIssue(e,operation);}
 finally{clearInterval(timer);trigger?.classList.remove('saving');section.removeAttribute('aria-busy');$('status').classList.remove('running');busy=false;controls.forEach(([e,disabled])=>{if(e.isConnected)e.disabled=disabled});applyPermissions();}
 if(success)showStep(['signoff','flag_case','add_evidence'].includes(operation)?'recordStep':dossier.state==='ADJUDICATED'?'termStep':'recordStep');
}
function applyPermissions(){if(!identity)return;$('saveAllSignoff').disabled=!identity.roles.includes('curator')||!identity.roles.includes('terminology');$('createExpression').disabled=!identity.roles.includes('reviewer');$('refreshTerminology').disabled=!identity.roles.includes('terminology');$('saveMeaning').disabled=workflow!=='single_reviewer'||!identity.roles.includes('reviewer');$('conceptForm').querySelector('button').disabled=!identity.roles.includes('curator');$('mappingForm').querySelector('button').disabled=!identity.roles.includes('terminology');document.querySelectorAll('button[data-inactive]').forEach(b=>b.disabled=true);$('saveCaseStatus').disabled=!identity.roles.includes('reviewer');document.querySelectorAll('.retrySource').forEach(b=>b.disabled=!identity.roles.includes('terminology'))}
function renderDictionary(info){const host=$("dictionaryEvidence");host.replaceChildren();el("p",info?dictCount(info).replace(/^./,c=>c.toUpperCase())+" · Lexicon version "+(info.version||"none")+" · "+(info.curator_approved?"Curator approved":"Not yet approved by a curator"):"Dictionary not checked for this case",host);if(!info)return;el("p",info.notice||"",host);if(!info.entries?.length)el("p","No matching entry. Continue interpretation and review; absence is not evidence against a meaning.",host);for(const entry of info.entries||[]){const box=el("div","",host);box.className="card";el("strong",entry.expression+" — "+entry.meaning,box);el("p","Category: "+entry.category_code+(entry.family?" · "+(entry.family_code?entry.family_code+" ":"")+entry.family:"")+(entry.constructs?" · Constructs: "+entry.constructs:"")+(entry.confidence?" · Confidence: "+entry.confidence:"")+" · Session: "+entry.source+" · Review status: "+plain(entry.status||entry.approval_status||"not recorded"),box);if(entry.origin)el("p","Source: "+entry.origin+" · Reference: "+(entry.from_case||"not recorded")+(entry.origin==="System proposal"?" · found and reviewed in this app, not from a workshop":""),box).className="meta";el("p",entry.context_limits,box);if(entry.terminology_result)el("p","Earlier terminology sign-off: "+entry.terminology_result,box).className="meta";el("small","Matched normalized features: "+entry.matched_words.join(", ")+"; contextual fit requires review.",box)}}
function renderRelatedLexicon(info){const box=$('relatedLexicon'),host=$('relatedLexiconList');host.replaceChildren();box.hidden=!info;if(!info)return;const many=info.meanings.length>1,SHOW=8;for(const g of info.meanings){const wrap=many?el('div','',host):host;if(many)el('p','For “'+g.meaning+'”',wrap).className='modelLead';if(!g.entries.length){el('p','No entry with a similar recorded meaning. The expression may be new to the lexicon.',wrap).className='muted';continue}const list=el('div','',wrap);list.className='relatedList';g.entries.forEach((e,i)=>{const row=el('div','',list);row.className='relatedEntry';row.hidden=i>=SHOW;if(e.constructs)row.title='Constructs: '+e.constructs;const head=el('div','',row);el('b',e.expression,head);head.append(' — '+e.meaning);const why=['shares “'+e.shared_words.join('”, “')+'”'].concat(e.same_family?['same category']:[],e.same_dap?.length?['same DAP']:[]).join(' · ');el('span',[why,e.family_code&&e.family?e.family_code+' '+e.family:'',e.workshop_dap&&e.workshop_dap!=='Not recorded'?e.workshop_dap:'',e.origin||'',e.id,plain(e.status||e.approval_status||'')].filter(Boolean).join(' · '),row).className='meta'});const more=g.entries.length-SHOW;if(more>0){const b=el('button','Show '+more+' more',wrap);b.type='button';b.className='linkButton';b.onclick=()=>{list.querySelectorAll('.relatedEntry').forEach(r=>r.hidden=false);b.remove()}}if(g.total>g.entries.length)el('small','The '+g.entries.length+' strongest of '+g.total+' entries with a shared meaning word are listed.',wrap)}el('p','Lexicon version '+info.version+'. '+info.notice,host).className='meta'}
function render(){clearValidation();const d=dossier;$('workspace').hidden=false;$('intakeSection').hidden=$('scorecardSection').hidden=true;show('badges',d.source.utterance_id+' · version '+d.version+' · '+stateLabel(d.state)+' · '+d.mode+(d.model_set?' · '+d.model_set.label+(d.model_set.hosted?' (hosted)':''):'')+(d.case_flag&&d.case_flag.status!=='active'?' · '+d.case_flag.status+' case':''));renderCaseHeader(d);show('source',d.source.original_text);renderSpellingHints(d);show('context',d.source.conversation);show('expressionSpan',d.source.expression_span?'Expression: '+d.source.expression_span.text+' · characters '+d.source.expression_span.start+'–'+d.source.expression_span.end+' · full context retained':'Expression span not recorded for this historical case.');show('sourceJson',d.source);show('known',({KNOWN:'Earlier reviewed concepts: this exact expression was reviewed before.',NEAR_MATCH:'Earlier reviewed concepts: a similar expression was reviewed before.',NEW:'Earlier reviewed concepts: none match; this is a new expression for the app.'}[d.triage.route]||'Earlier reviewed concepts: '+d.triage.route+'.')+' Workshop dictionary: '+(d.dictionary_evidence?.state==='CANDIDATES'?d.dictionary_evidence.entries.length+' matching entr'+(d.dictionary_evidence.entries.length===1?'y':'ies'):d.dictionary_evidence?.state==='NO_MATCH'?'no match':'not checked')+' (details in step 4). Neither is a model vote.');renderDictionary(d.dictionary_evidence);renderRelatedLexicon(d.related_lexicon);{const r=d.related_lexicon,de=d.dictionary_evidence,t=r?(de?.version&&de.version!==r.version?'This wording check used lexicon version '+de.version+'; the current version is '+r.version+'. ':'')+'Entries with a similar meaning in different words are listed in step 5, under your saved decision.':!d.adjudication&&de&&de.state!=='NOT_CONFIGURED'?'After you save a meaning in step 5, entries from the master lexicon with a similar meaning in different words are listed there.':'';if(t)el('p',t,$('dictionaryEvidence')).className='meta'}renderRunSummary(d);show('comparison',d.comparison);show('all',d);renderSteps(d);const readiness=d.export_readiness;show('exportReadiness',readiness?(readiness.status==='BLOCKED'?'Export blocked: '+readiness.blockers.join(' · '):readiness.status==='EXCLUDED'?'Left out of exports.':'Ready for final export checks.')+' '+readiness.notice+(readiness.excluded_mappings?.length?' Recorded but not exported: '+readiness.excluded_mappings.map(x=>x.candidate_id).join(' · ')+'. SNOMED CT is searched through OLS for lookup only (not a licensed release), so approved SNOMED CT relationships stay in this record and are listed in the exclusion report, not the SSSOM file.':''):'Reload to check export readiness.');renderExportPreview(readiness);loadExportOverview();
 show('priorityEvidence','Queue: '+d.priority.queue+'. Automatic reasons: '+(d.priority.evidence.map(e=>e.origin||'reviewer assessment').join(' · ')||'none')+'. Priority requests review; it is not a human safety decision.'+routingText(d.routing));$('models').replaceChildren();d.models.forEach(run=>{const p=el('details','',$('models'));p.open=false;p.dataset.model=run.configuration_id;el('summary',run.configuration_id+' · '+plain(run.status)+' · details and other readings',p);if(run.failure_reason)el('p',run.failure_reason,p);el('small',Number(run.runtime_seconds||0).toFixed(1)+' seconds',p);if(run.output){el('p',confidenceText(run.output.confidence_uncalibrated)+'. The model rates itself; this is not clinical certainty and does not affect routing.',p).className='confidence';el('p','Model safety suggestion: '+run.output.risk.signal+' — '+run.output.risk.rationale,p);el('p','Literal translation: '+run.output.literal_gloss,p);for(const h of run.output.hypotheses){const box=el('div','',p);box.className='card';el('small',run.configuration_id+' · '+(h.id===run.output.primary_hypothesis?'Primary reading':'Alternative reading — not an additional model vote'),box);el('b',h.meaning,box);el('p',h.rationale,box);const b=el('button','Use this reading',box);b.type='button';b.dataset.hid=h.id;b.onclick=()=>{captureDrafts();const copy=structuredClone(h);copy.id='meaning-'+crypto.randomUUID();drafts.push({h:copy,family:'undetermined',dap:[],origin:{model:run.configuration_id,hypothesis_id:h.id}});formsFor(dossier.source.utterance_id).meaning=true;renderMeaningSummary(dossier);renderDrafts();showStep('meaningStep');message('Reading copied into the Meaning step. Edit it before saving.')};const details=el('details','',box);el('summary','Evidence, qualifiers and uncertainty',details);el('pre',pretty(h),details)}}});
 renderModelSummary(d);const a=d.adjudication;drafts=(a?.decision.meanings||[]).map(h=>({h:structuredClone(h),family:a.guided_review?.annotations[h.id]?.family_code||'undetermined',dap:a.guided_review?.annotations[h.id]?.dap_categories||[],origin:a.guided_review?.meaning_origins?.[h.id]}));renderDrafts();$('outcome').value=a?.guided_review?.second_opinion_requested?'second':a?.decision.action||'approve';$('rationale').value=a?.decision.rationale||'';$('risk').value=a?.decision.risk_signal||'';$('safety').value=a?.guided_review?.safety_note||'';document.querySelectorAll('.safetyCheck').forEach(c=>c.checked=(a?.guided_review?.safety_checks||[]).includes(c.value));updateSafetyOptional();$('applicable').checked=a?.guided_review?.applicability_confirmed||false;
 $('evidence').replaceChildren();[...d.source.evidence,...d.external_evidence].forEach(e=>{const l=el('label','',$('evidence')),c=el('input','',l);c.type='checkbox';c.className='evidence';c.value=e.id;c.checked=a?(a.decision.evidence_refs||[]).includes(e.id):e.id===d.source.evidence[0]?.id;/* the utterance itself (E1) always applies; untick if not */l.append(document.createTextNode(e.id+': '+e.text))});show('meaningState',d.progress?.next_task==='not_sampled'?'Optional review: the models agreed and this case was not drawn in the review sample. If you review it, your decision is recorded as usual.':d.second_opinion_request?'Second opinion requested by '+d.second_opinion_request.requested_by+' on '+d.second_opinion_request.timestamp.slice(0,10)+'. '+(sameReviewerSecond?'Look at the case afresh and submit the meaning decision. One-expert setting: anyone signed in may complete it, including the person who asked; the record notes who answered.':'Another reviewer must submit the next meaning decision.'):workflow==='single_reviewer'?'Select or write the meaning you support. No separate arbitrator is required.':'This configuration uses the legacy review workflow; enable single_reviewer to use this screen.');
 $('termWork').hidden=d.state!=='ADJUDICATED';show('termState',d.state==='ADJUDICATED'?'Meaning approved. Review the retrieved candidates and explicitly sign off each relationship.':'Approve a contextual meaning in the Meaning step before terminology lookup and sign-off.');
 $('acceptedMeaning').replaceChildren();(a?.decision.meanings||[]).forEach(h=>option($('acceptedMeaning'),h.id,h.meaning));prefillConcept();$('mappingSense').replaceChildren();d.sense_links.filter(s=>!s.stale).forEach(s=>option($('mappingSense'),s.id,s.id+' · version '+s.version));$('resource').replaceChildren();Object.keys(d.terminology).forEach(r=>option($('resource'),r,r));renderCandidates();$('mappingReason').value='';$('mappingAction').value='unresolved';$('predicate').value='';
 show('recordSummary','Meaning: '+stateLabel(d.state)+' · '+d.sense_links.filter(s=>!s.stale).length+' local concept(s) · '+d.mapping_reviews.filter(m=>!m.stale).length+' current terminology decision(s). Each save is a versioned record.');$('records').replaceChildren();if(a){const checks=a.guided_review?.safety_checks||[],note=a.guided_review?.safety_note;
  el('p','Meaning: '+a.identity.id+' '+(MEANING_ACTIONS[a.decision.action]||a.decision.action)+' · “'+a.decision.rationale+'”'+(a.second_opinion?' · second opinion answered by '+a.second_opinion.answered_by+(a.second_opinion.same_reviewer?' (the reviewer who asked)':''):''),$('records'));
  el('p','Safety: '+(RISK_WORDS[a.decision.risk_signal]||a.decision.risk_signal)+(note?' · “'+note+'”':a.decision.risk_signal==='not_flagged'?'':' · no note recorded')+(checks.length?' · checked '+checks.map(x=>x.replaceAll('_',' ')).join(', '):''),$('records'))}
 d.mapping_reviews.filter(m=>!m.stale).forEach(m=>el('p',m.decision.resource.replace('_',' ')+': '+decisionText(m),$('records')));$('caseStatus').value=d.case_flag?.status||'active';$('caseStatusReason').value='';renderProgress(d);updateSaveLabel();$('toMeaning').hidden=d.state==='ADJUDICATED';applyPermissions();renderMeaningSummary(d);renderTermSummary(d);chooseStep(d);dirty=restoredSignoff||restoredConcept;restoredSignoff=restoredConcept=false;}
// Finished steps show a short summary; "Edit" opens the full form for that case until it is saved or another case opens.
let openForms={uid:null,meaning:false,term:false};
function formsFor(uid){if(openForms.uid!==uid)openForms={uid,meaning:false,term:false};return openForms}
const OUTCOMES={approve:'Meaning approved',multiple:'Several meanings kept',request_context:'More context requested',reject:'Meaning rejected',unresolved:'Left unresolved'};
function summaryRow(parent,label,value){if(!value)return;const p=el('p','',parent);el('b',label+': ',p);p.append(document.createTextNode(value));return p}
function renderMeaningSummary(d){const host=$('meaningSummary'),a=d.adjudication,o=formsFor(d.source.utterance_id);const on=!!a&&d.progress?.next_task!=='meaning'&&!o.meaning;
 $('meaningStep').classList.toggle('summaryMode',on);host.hidden=!on;host.replaceChildren();if(!on)return;
 el('h3',(OUTCOMES[a.decision.action]||stateLabel(d.state))+(a.second_opinion?' · second opinion':''),host);el('span','By '+(a.identity?.name||a.identity?.id||'reviewer')+' · '+when(a.timestamp),host).className='meta';
 const notes=a.guided_review?.annotations||{};for(const h of a.decision.meanings){const box=el('div','',host);box.className='summaryMeaning';el('p',h.meaning,box).className='summaryText';const n=notes[h.id]||{};summaryRow(box,'Category',families[n.family_code]?n.family_code+' · '+families[n.family_code][0]:categoryLabel(h.category));summaryRow(box,'DAP',(n.dap_categories||[]).join(', ')||'none');summaryRow(box,'Search terms',(h.search_terms||[]).join(', '));summaryRow(box,'Uncertainty',h.uncertainty)}
 summaryRow(host,'Why',a.decision.rationale);summaryRow(host,'Safety',(SAFETY_LABELS[a.decision.risk_signal]||a.decision.risk_signal)+(a.guided_review?.safety_note?' · '+a.guided_review.safety_note:''));
 const b=el('button','Edit this decision',host);b.type='button';b.className='secondary';b.onclick=()=>{o.meaning=true;renderMeaningSummary(dossier);$('meanings').querySelector('textarea')?.focus()};el('small','Saving a changed decision makes the local concept and sign-offs stale.',host)}
function renderTermSummary(d){const host=$('termSummary'),o=formsFor(d.source.utterance_id);const links=(d.sense_links||[]).filter(s=>!s.stale);
 const on=d.state==='ADJUDICATED'&&d.progress?.next_task!=='terminology'&&links.length>0&&!o.term;$('termStep').classList.toggle('summaryMode',on);host.hidden=!on;host.replaceChildren();if(!on)return;
 el('h3','Sign-off complete',host);const resources=Object.keys(d.terminology||{});
 for(const link of links){const sense=d.linked_senses?.[link.id]||{},box=el('div','',host);box.className='summaryMeaning';el('p',(sense.english_gloss||link.id),box).className='summaryText';summaryRow(box,'Local concept',link.id+' · version '+link.version+(sense.reuse_approved?' · approved for reuse':''));summaryRow(box,'Definition',sense.definition);summaryRow(box,'Limits',sense.cultural_applicability);
  const ul=el('ul','',box);ul.className='summarySources';for(const r of resources){const s=savedDecision(link.meaning_id,r);const li=el('li','',ul);el('b',r.replace('_',' ')+': ',li);li.append(document.createTextNode(s?decisionText(s.m):'no decision'))}}
 const b=el('button','Change concept or sign-offs',host);b.type='button';b.className='secondary';b.onclick=()=>{o.term=true;renderTermSummary(dossier)};nextCaseButton(host)}
function nextCaseToDo(){const uid=dossier?.source.utterance_id;const order=i=>(i.priority==='PRIORITY'?0:1);return queueItems.filter(i=>i.id!==uid&&PENDING.includes(i.next_task)&&!flagged(i)).sort((a,b)=>order(a)-order(b))[0]}
function nextCaseButton(parent){const next=nextCaseToDo();if(!next)return;const b=el('button','Next case to do: '+next.id,parent);b.type='button';b.className='nextCase';b.onclick=()=>load(next.id)}
function renderReadingPicker(){const host=$('readingPicker');host.replaceChildren();if(!dossier||drafts.length||dossier.adjudication)return;
 const c=dossier.comparison||{},runs=dossier.models.filter(r=>r.output?.hypotheses?.length);if(!runs.length)return;
 el('p','Start from a model reading, or add your own. Nothing is approved until you save.',host).className='muted';
 const inMajority=id=>(c.groups||[]).find(g=>g.models.includes(id))?.id===c.majority_group&&c.majority_group;
 for(const run of [...runs].sort((a,b)=>!!inMajority(b.configuration_id)-!!inMajority(a.configuration_id))){const h=run.output.hypotheses.find(x=>x.id===run.output.primary_hypothesis)||run.output.hypotheses[0];
  const row=el('div','',host);row.className='pick';const text=el('div','',row);el('div',h.meaning,text);el('span',run.configuration_id+' · '+categoryLabel(h.category)+(inMajority(run.configuration_id)?' · majority':''),text).className='meta';
  const b=el('button','Use this reading',row);b.type='button';b.className='useReading';b.onclick=()=>document.querySelector('#models details[data-model="'+CSS.escape(run.configuration_id)+'"] button[data-hid="'+CSS.escape(h.id)+'"]')?.click()}}
function modelCategories(){const counts={};for(const run of dossier?.models||[]){const o=run.output;if(!o)continue;const h=o.hypotheses.find(x=>x.id===o.primary_hypothesis)||o.hypotheses[0];if(h)counts[h.category]=(counts[h.category]||0)+1}return counts}
function familyWarning(code){const counts=modelCategories(),chosen=families[code]?.[1];if(!chosen||code==='undetermined'||!Object.keys(counts).length||counts[chosen])return '';return 'Check: no model’s main reading was '+categoryLabel(chosen)+'. Models suggested '+Object.entries(counts).map(([k,n])=>categoryLabel(k)+' ('+n+')').join(', ')+'. Keep your choice if the context supports it.'}
function renderDrafts(){renderReadingPicker();$('meanings').replaceChildren();drafts.forEach((d,i)=>{const box=el('div','',$('meanings'));box.className='card meaningCard';el('h3','Meaning '+(i+1),box);field(box,'Contextual meaning',d.h.meaning,'textarea').className='meaningText';const s=field(box,'Primary category / workshop code','','select');s.className='family';Object.entries(families).forEach(([k,v])=>option(s,k,k+' · '+v[0]));s.value=d.family;const fh=document.createElement('small');fh.className='term-warning';fh.setAttribute('aria-live','polite');s.insertAdjacentElement('afterend',fh);const familyHint=()=>{fh.textContent=familyWarning(s.value)};s.addEventListener('change',familyHint);familyHint();const fs=el('fieldset','',box);el('legend','DAP associations (not diagnoses)',fs);const checks=el('div','',fs);checks.className='checks';for(const x of ['Depression','Anxiety','Psychosis']){const l=el('label','',checks),c=el('input','',l);c.type='checkbox';c.value=x;c.className='dap';c.checked=d.dap.includes(x);l.append(document.createTextNode(x))}el('small','Leave all unchecked when unassigned. Associations depend on context, not the category alone.',fs);field(box,'Meaning-specific rationale',d.h.rationale,'textarea').className='meaningRationale';field(box,'Uncertainty / what still needs checking',d.h.uncertainty,'textarea').className='uncertainty';const terms=field(box,'Terminology search terms (one per line)',d.h.search_terms.join('\n'),'textarea');terms.className='terms';const tw=document.createElement('small');tw.className='term-warning';tw.setAttribute('aria-live','polite');terms.insertAdjacentElement('afterend',tw);const split=document.createElement('button');split.type='button';split.className='linkButton';split.textContent='Split into separate terms (one per line)';tw.insertAdjacentElement('afterend',split);split.onclick=()=>{terms.value=splitTerms(lines(terms.value)).join('\n');terms.dispatchEvent(new Event('input',{bubbles:true}));terms.focus()};const warn=()=>{const t=lines(terms.value);tw.textContent=termWarning(t);split.hidden=!t.some(x=>TERM_SEPARATORS.test(x))};terms.addEventListener('input',warn);warn();const tc=document.createElement('div');tc.className='termCheck';tc.setAttribute('aria-live','polite');split.insertAdjacentElement('afterend',tc);const cb=document.createElement('button');cb.type='button';cb.className='linkButton';cb.textContent='Check these terms in MFOEM, MFOMD and SNOMED CT';split.insertAdjacentElement('afterend',cb);let checkSeq=0,checkTimer;const runCheck=async()=>{const list=lines(terms.value).slice(0,10),my=++checkSeq;tc.replaceChildren();if(!list.length)return;el('small','Checking '+list.length+' term'+(list.length>1?'s':'')+'…',tc);try{const r=await api('/api/term_check',{terms:list});if(my===checkSeq)renderTermCheck(tc,r.terms,terms)}catch(e){if(my===checkSeq){tc.replaceChildren();el('small','Term check unavailable: '+e.message+'. The lookup will still search these terms.',tc)}}};cb.onclick=runCheck;terms.addEventListener('input',()=>{clearTimeout(checkTimer);checkTimer=setTimeout(runCheck,1200)});const q=el('details','',box);el('summary','Check or edit qualifiers and interpretation details',q);for(const key of ['experiencer','assertion','attribution','event_time','utterance_time','setting']){const input=field(q,key.replaceAll('_',' '),d.h.qualifiers[key],['assertion','event_time'].includes(key)?'select':'input');input.dataset.qualifier=key;if(key==='assertion'){['affirmed','negated','uncertain','unknown'].forEach(v=>option(input,v,v));input.value=d.h.qualifiers[key]}if(key==='event_time'){const values=[...new Set(['unknown','present','past','future','recurrent',d.h.qualifiers[key]])];values.forEach(v=>option(input,v,v==='recurrent'?'Recurrent / repeated':v));input.value=d.h.qualifiers[key]}}for(const key of ['cause','cultural_reading']){const input=field(q,key.replaceAll('_',' '),d.h.semantic_frame[key]);input.dataset.frame=key}field(q,'Counterevidence (one item per line)',d.h.counterevidence.join('\n'),'textarea').className='counter';const remove=el('button','Remove this meaning',box);remove.type='button';remove.className='secondary danger';remove.onclick=()=>{captureDrafts();drafts.splice(i,1);renderDrafts()}});dirty=true;updateChecklist()}
const lines=text=>text.split('\n').map(s=>s.trim()).filter(Boolean);
// Search-term check: hits per source and plain advice, shown before the meaning is saved and the lookup runs.
function renderTermCheck(host,results,box){host.replaceChildren();const ICON={ok:'✓',narrow:'!',remove:'✕',unknown:'?'};
 for(const r of results){const row=el('div','',host);row.className='termRow '+r.level;el('span',ICON[r.level]||'?',row).className='termIcon';el('b',r.term,row);
  const chips=el('span','',row);chips.className='termSources';
  for(const [res,s] of Object.entries(r.sources)){const c=el('span',res.replace('_',' ')+' '+(s.count??'–'),chips);c.className='chip'+(s.status==='too_broad'?' warn':s.status==='none'?' loose':'');
   c.dataset.tip=s.error?'Could not be checked ('+s.error+').':s.count?'Top hits: '+s.examples.join(' · ')+(s.status==='too_broad'?'. More hits than the '+s.limit+' checked per term.':''):'No hits in '+res.replace('_',' ')+'.'}
  el('small',r.advice,row).className='termAdvice';
  if(r.level==='remove'){const x=el('button','Remove “'+r.term+'”',row);x.type='button';x.className='linkButton';x.onclick=()=>{box.value=lines(box.value).filter(v=>v!==r.term).join('\n');box.dispatchEvent(new Event('input',{bubbles:true}))}}}
 el('small','Hover a source for its top hits. Order does not matter: candidates are ranked against the meaning text.',host).className='meta'}
function captureDrafts(){document.querySelectorAll('.meaningCard').forEach((box,i)=>{const d=drafts[i];d.h.meaning=box.querySelector('.meaningText').value.trim();d.family=box.querySelector('.family').value;d.h.category=families[d.family][1];d.h.rationale=box.querySelector('.meaningRationale').value.trim();d.h.uncertainty=box.querySelector('.uncertainty').value.trim();d.h.search_terms=lines(box.querySelector('.terms').value);d.h.semantic_frame.experience=d.h.meaning;box.querySelectorAll('[data-qualifier]').forEach(e=>d.h.qualifiers[e.dataset.qualifier]=e.value.trim());box.querySelectorAll('[data-frame]').forEach(e=>d.h.semantic_frame[e.dataset.frame]=e.value.trim());d.h.counterevidence=lines(box.querySelector('.counter').value);d.dap=[...box.querySelectorAll('.dap:checked')].map(e=>e.value)})}
function prefillConcept(){
 const h=dossier?.adjudication?.decision.meanings.find(h=>h.id===$('acceptedMeaning').value);
 const link=dossier?.sense_links.find(x=>!x.stale&&x.meaning_id===h?.id);
 const text=dossier?.source.expression_span?.text||dossier?.source.original_text||'sense';
 const slug=text.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,55)||'sense';
 const index=(dossier?.adjudication?.decision.meanings||[]).findIndex(x=>x.id===h?.id)+1;
 $('senseId').value=link?.id||(h?'FARAJA:'+slug+'-'+dossier.source.utterance_id+'-'+index:'');
 // A saved concept shows its recorded text; a new one starts empty: the label is a short name, not the meaning sentence.
 const saved=link&&dossier.linked_senses?.[link.id];
 $('gloss').value=saved?.english_gloss??'';$('definition').value=saved?.definition??'';$('limits').value=saved?.cultural_applicability??'';$('reuse').checked=!!saved?.reuse_approved;
 const kept=conceptDrafts[conceptKey()];if(kept){for(const f of CONCEPT_FIELDS)$(f).value=kept[f];$('reuse').checked=kept.reuse;restoredConcept||=!kept.clean}
}
// Typed local-concept text is kept per case and meaning until the sign-off is saved or the case is left.
let restoredConcept=false;const conceptDrafts={},CONCEPT_FIELDS=['senseId','gloss','definition','limits'];
function conceptKey(){return dossier?dossier.source.utterance_id+'|'+$('acceptedMeaning').value:''}
function lookupForMeaning(resource,meaningId){const root=dossier.terminology[resource];return root?.by_meaning?root.by_meaning[meaningId]:root;}
function mappingMeaningId(){return dossier.sense_links.find(s=>!s.stale&&s.id===$('mappingSense').value)?.meaning_id;}
const SNOMED_HIERARCHY={finding:'Clinical finding',disorder:'Clinical finding › disorder',procedure:'Procedure',situation:'Situation with explicit context','observable entity':'Observable entity',event:'Event','social context':'Social context','staging and scales':'Staging and scales','qualifier value':'Qualifier value','body structure':'Body structure',substance:'Substance','physical object':'Physical object','environment or location':'Environment or geographical location','record artifact':'Record artifact','regime/therapy':'Procedure › regime/therapy','assessment scale':'Staging and scales › assessment scale'};
function otherContent(c){return c.semantic_tag&&['procedure','regime/therapy','observable entity','assessment scale'].includes(c.semantic_tag)||['procedure','observable entity','staging and scales'].includes(String(c.domain||'').toLowerCase())||/\b(score|questionnaire|assessment scale|assessment of|assessment using)\b/i.test(c.label)}
// Soft checks before sign-off: shown once, then the same choices save on the next press.
let signoffWarned='';
function signoffWarnings(panel,action,candidate,predicate,reason){
 const name=panel.dataset.resource.replace('_',' '),c=lookupForMeaning(panel.dataset.resource,$('acceptedMeaning').value)?.candidates.find(x=>x.id===candidate),out=[];
 if(action==='approve'&&c&&otherContent(c)&&['skos:exactMatch','skos:closeMatch'].includes(predicate))out.push(name+': “'+c.label+'” is something measured or done (an assessment, scale, procedure or observable), not an experience or finding. An exact or close match is unusual; consider “related” or another candidate.');
 if(action==='approve'&&c&&conceptKind(panel.dataset.resource,c)[1]==='bad'&&['skos:exactMatch','skos:closeMatch'].includes(predicate))out.push(name+': “'+c.label+'” is a disorder (a diagnosis). An expression someone says is not a diagnosis, so an exact or close match is unusual; consider “related” or another candidate.');
 if(reason&&reason.split(/\s+/).length<2)out.push(name+': the reason is a single word. A short sentence helps whoever reads the export.');
 return out}
// Hover help: what each terminology is for, and what a candidate's kind badge means.
const SOURCE_INFO={MFOEM:'MFOEM, Emotion Ontology: describes emotions, feelings and moods (for example fear, despair, sadness). Use it for what the person feels. It is not clinical and has no diagnoses.',
 MFOMD:'MFOMD, Mental Disease Ontology: describes mental disorders, symptoms and abnormal mental processes (for example hallucination, dysphoria, suicidal ideation). Use it for symptoms; its disorders are diagnoses.',
 SNOMED_CT:'SNOMED CT: the international clinical terminology used in health records. Mostly clinical findings (what a person reports or shows, for example “Feeling hopeless”), plus disorders (diagnoses), procedures and scales. Searched here through public OLS, not a licensed release.'};
const KIND_INFO={'emotion':'Emotion: a feeling, mood or emotional process. Usually a good fit for an emotional expression.',
 'symptom or sign':'Symptom or sign: something a person reports or shows. Not a diagnosis.',
 'finding':'Clinical finding: an observation or reported experience in health records, for example “Feeling hopeless”. Usually the best kind of SNOMED CT target for an expression.',
 'mental process':'Mental process: a mental function or process, normal or pathological. Check the parent to see which.',
 'disorder (diagnosis)':'Disorder: a diagnosis. Something a person says is rarely the same as a diagnosis, so prefer “related” or another candidate.',
 'scale or procedure':'Scale or procedure: something measured or done (an assessment, score or treatment), not an experience.',
 'loose match':'Loose match: the label shares no word with your search terms; it was found by broad matching, so check it carefully.'};
function domainLabel(resource,c){const v=c.domain||c.semantic_tag;if(!v)return 'domain not supplied';return resource==='SNOMED_CT'?SNOMED_HIERARCHY[v]||v:v}
// What kind of concept a candidate is, from its domain (parents only when no domain): a disorder is a diagnosis, not an expression.
function conceptKind(resource,c){const d=String(c.domain||c.semantic_tag||'').toLowerCase(),p=(c.parents||[]).join(' ').toLowerCase();
 if(otherContent(c))return ['scale or procedure','warn'];
 if(/disorder|disease/.test(d)||(!d&&/disorder|disease/.test(p)))return ['disorder (diagnosis)','bad'];
 if(/emotion/.test(d))return ['emotion',''];if(/symptom|sign/.test(d))return ['symptom or sign',''];if(/finding/.test(d))return ['finding',''];if(/process/.test(d+' '+p))return ['mental process',''];
 return [domainLabel(resource,c),'']}
// Loose check that a candidate's label shares a word (first 5 letters) with a search term; used to warn about weak results.
const STEM_SKIP=new Set(['with','from','that','this','into','about','being','their','have','other','state','finding']);
function stems(text){return String(text||'').toLowerCase().split(/[^a-z]+/).filter(w=>w.length>=4&&!STEM_SKIP.has(w)).map(w=>w.slice(0,5))}
function sharesSearchWord(c,queries){const q=new Set(queries.flatMap(stems));return [c.label,...(c.synonyms||[])].some(x=>stems(x).some(s=>q.has(s)))}
// Every approval, exact included, needs a written reason (it becomes the SSSOM comment); only a deferral may skip it.
const SOURCE_SCOPE={MFOEM:'emotions, feelings and moods',MFOMD:'mental disorders, symptoms and abnormal mental processes',SNOMED_CT:'clinical findings, disorders, procedures and scales'};
// What the other sources found for the same meaning: the evidence for "outside this source's scope" vs "check the terms".
function otherSourceCounts(resource,meaningId){return ['MFOEM','MFOMD','SNOMED_CT'].filter(r=>r!==resource).map(r=>{const x=lookupForMeaning(r,meaningId);return {name:r.replace('_',' '),n:['HITS','NO_RESULTS'].includes(x?.state)?x.candidates.length:null}})}
function termsText(lookup,meaning){return (lookup?.queries||meaning?.search_terms||[]).join(', ')||'the saved search terms'}
// Starting text for "None fits"; the reviewer edits it. With candidates, it must be completed (see sign-off checks).
function gapReasonDraft(resource,lookup,meaning){const name=resource.replace('_',' '),n=lookup?.candidates?.length||0,others=otherSourceCounts(resource,meaning?.id).filter(o=>o.n);
 if(!n)return 'No suitable '+name+' concept: 0 results for '+termsText(lookup,meaning)+'. '+name+' covers '+SOURCE_SCOPE[resource]+'; this meaning falls outside it'+(others.length?' ('+others.map(o=>o.name+' returned '+o.n).join(', ')+').':'.');
 const top=lookup.candidates[0];return 'None of the '+n+' '+name+' candidates fits. Closest checked: '+top.label+' ('+top.id+'), which does not fit because ';}
function reasonRequired(action,predicate){return action!=='unresolved'}
function autoReason(action,resource,lookup){return action==='unresolved'?(['HITS','NO_RESULTS'].includes(lookup?.state)?'Deferred without a written note.':resource.replace('_',' ')+': '+lookupLabel(lookup?.state)+'; deferred until the search can be rerun.'):'Exact match: same meaning and scope in this context. No further note.'}
const REASON_LABEL='Explain the fit, difference, gap or reason to defer';
function setReasonLabel(input,action,predicate){const label=input.closest('label');label.firstChild.textContent=REASON_LABEL+(reasonRequired(action,predicate)?'':' (optional)')}
const relations={
 'skos:exactMatch':'Exact: same meaning and scope in this context.',
 'skos:closeMatch':'Close: sufficiently similar, with a difference you must explain.',
 'skos:relatedMatch':'Related: associated meanings; not equivalent.',
 'skos:broadMatch':'Broader: the external target is broader than the local meaning.',
 'skos:narrowMatch':'Narrower: the external target is narrower than the local meaning.'
};
// Unsaved sign-off choices survive re-renders (e.g. after saving the local concept) while that source's results are unchanged.
const signoffDrafts={};let skipSignoff='';
function snapshotSignoff(){const host=$('candidateResults'),key=host.dataset.key;if(!key)return;const v={};for(const p of host.querySelectorAll('[data-resource]'))if(p.dataset.resource!==skipSignoff)v[p.dataset.resource]={fp:p.dataset.fp,candidate:p.querySelector('.batchCandidate').value,action:p.querySelector('.batchAction').value,predicate:p.querySelector('.batchPredicate').value,reason:p.querySelector('.batchReason').value};signoffDrafts[key]=v;skipSignoff=''}
function forgetSignoff(){for(const k in signoffDrafts)delete signoffDrafts[k];for(const k in conceptDrafts)delete conceptDrafts[k];$('candidateResults').dataset.key=''}
const MEANING_ACTIONS={approve:'approved one meaning',multiple:'kept several meanings',request_context:'asked for more context',unresolved:'left the meaning unresolved',reject:'rejected the interpretation'};
const RISK_WORDS={not_flagged:'no concern identified',uncertain:'uncertain, needs assessment',flagged:'concern flagged'};
// Latest decision for this meaning and source; stale when a rerun or concept change superseded it.
function savedDecision(meaningId,resource){
 const links=(dossier.sense_links||[]).filter(s=>s.meaning_id===meaningId),current=links.find(s=>!s.stale);
 const mine=(dossier.mapping_reviews||[]).filter(m=>m.decision.resource===resource&&links.some(s=>s.id===m.decision.sense_id));
 const live=mine.filter(m=>!m.stale&&m.decision.sense_id===current?.id).at(-1);
 if(live)return {m:live,stale:false};const old=mine.at(-1);return old?{m:old,stale:true}:null}
function decisionText(m){const x=m.decision,c=m.candidate,target=c?(c.label+' ('+c.id+')'):x.candidate_id||'';
 // Built only for the decision's own action: deferred and gap decisions have no relationship.
 const what=x.action==='approve'?'approved · '+String(relations[x.predicate]||x.predicate||'relationship not recorded').split(':')[0]+' · '+target:({gap:'gap recorded (none fits)',unresolved:'deferred',reject:'rejected '+target,challenge_meaning:'meaning reopened'}[x.action]||x.action);
 return what+' · '+(m.timestamp||'').slice(0,10)+(x.rationale?' · “'+x.rationale+'”':'')}
function renderCandidateResults(){
 const host=$('candidateResults');snapshotSignoff();restoredSignoff=false;host.replaceChildren();host.dataset.key='';
 const meaning=dossier.adjudication?.decision.meanings.find(h=>h.id===$('acceptedMeaning').value);if(!meaning)return;
 host.dataset.key=dossier.source.utterance_id+'|'+meaning.id;const kept=signoffDrafts[host.dataset.key]||{};
 el('h3',meaning.meaning,host);
 const edit=el('button','Edit search terms for this meaning',host);edit.type='button';edit.className='secondary';const editor=el('div','',host);editor.className='termEditor';editor.hidden=true;const termBox=field(editor,'Search terms for this meaning (one per line)',(meaning.search_terms||[]).join('\n'),'textarea');termBox.className='termEdit';el('small','Searches MFOEM, MFOMD and SNOMED CT again with these terms. Your meaning decision and local concept are kept; earlier sign-offs for this meaning need confirming again.',editor);const go=el('button','Save terms and search again',editor);go.type='button';go.className='saveTerms';go.onclick=()=>{const terms=termBox.value.split('\n').map(x=>x.trim()).filter(Boolean);if(!terms.length){message('Give at least one search term.','warn');termBox.focus();return}save('refresh_terminology',{search_terms:{[meaning.id]:terms}})};const cancel=el('button','Cancel',editor);cancel.type='button';cancel.className='secondary';cancel.onclick=()=>{editor.hidden=true;edit.hidden=false};edit.onclick=()=>{editor.hidden=false;edit.hidden=true;termBox.focus()};
 if(!Object.values(dossier.terminology).some(x=>x.by_meaning))el('p','Historical pooled results: rerun lookup before comparing separate meanings.',host);
 // One source at a time: tabs show each source's state; all three panels stay in the form for the combined save.
 const tabs=el('div','',host);tabs.className='sourceTabs';tabs.setAttribute('role','tablist');const grid=el('div','',host);
 for(const resource of ['MFOEM','MFOMD','SNOMED_CT']){
  const lookup=lookupForMeaning(resource,meaning.id),candidates=lookup?.candidates||[];
  const panel=el('div','',grid);panel.className='card sourcePanel';panel.setAttribute('role','tabpanel');panel.id='signoff_'+resource;panel.dataset.resource=resource;panel.dataset.fp=(lookup?.state||'')+':'+candidates.map(c=>c.id).join(',');
  el('h4',resource.replace('_',' ')+' · '+candidates.length+' candidates',panel);
  const saved=savedDecision(meaning.id,resource);
  if(saved){const box=el('p','',panel);box.className='savedDecision'+(saved.stale?' stale':'');el('strong',saved.stale?'Earlier decision, needs sign-off again: ':'Saved decision: ',box);box.append(document.createTextNode(decisionText(saved.m)))}
  el('p','Search: '+lookupLabel(lookup?.state),panel);if(lookup?.timestamp)el('small','Searched '+when(lookup.timestamp)+' for: '+(lookup.queries||[]).join(', '),panel).className='meta searchedWhen';if(!['HITS','NO_RESULTS'].includes(lookup?.state)){const retry=el('button','Retry the '+resource.replace('_',' ')+' search',panel);retry.type='button';retry.className='retrySource';retry.onclick=()=>save('refresh_terminology',{resources:[resource]});el('small','Reruns this source for every approved meaning. Other sources and their decisions are kept.',panel);}
  if(lookup?.metadata?.experimental_lookup_only)el('small','Lookup only (public OLS, not a licensed release): '+(lookupIncluded?'approved targets go into the main mapping file, each labelled for test use only.':'approved targets are kept out of the main mapping file and listed in lookup-only.sssom.tsv.'),panel);
  if(lookup?.metadata?.fixture)el('small','Fictional test concepts; not real ontology IDs.',panel);
  let incomplete=false;const cov=lookup?.search_coverage||[],capped=cov.filter(c=>c.total_reported==null||c.returned<c.total_reported),empty=cov.filter(c=>c.returned===0);
  const covBox=cov.length?el('details','',panel):null;if(covBox){el('summary','Searched '+cov.length+' term'+(cov.length===1?'':'s')+(capped.length?' · '+capped.length+' incomplete, so no gap can be recorded':'')+(empty.length?' · '+empty.length+' with no hits':''),covBox).className=capped.length||empty.length?'coverage-warning':''}
  for(const coverage of cov){
   const isCapped=coverage.total_reported==null||coverage.returned<coverage.total_reported;incomplete ||= isCapped;
   const line=el('p',coverage.query+': '+coverage.returned+' of '+(coverage.total_reported??'unknown')+' reported hits'+(isCapped?' — incomplete: only the top '+coverage.returned+' were checked, so a gap cannot be recorded. Add a word that makes “'+coverage.query+'” more specific (the feeling, body part or situation), save the meaning and rerun; or defer.':coverage.returned===0?' — no hits; review this search term.':''),covBox);
   if(isCapped||coverage.returned===0)line.className='coverage-warning';
   if(isCapped){const narrow=el('button','Narrow “'+coverage.query+'”',covBox);narrow.type='button';narrow.className='linkButton';narrow.onclick=()=>edit.click()}
  }
  // A term capped under an older, lower limit may be complete if searched again with today's limit.
  const older=(lookup?.search_coverage||[]).filter(c=>c.limit&&searchLimits[resource]>c.limit&&(c.total_reported==null||c.returned<c.total_reported));
  if(older.length){el('p','Searched with an older limit of '+older[0].limit+' results per term (now '+searchLimits[resource]+'). Rerun '+resource.replace('_',' ')+' to check more results; a saved decision for this source will then need signing off again.',panel).className='coverage-warning';const again=el('button','Rerun '+resource.replace('_',' ')+' with the new limit',panel);again.type='button';again.className='retrySource';again.onclick=()=>save('refresh_terminology',{resources:[resource]})}
  if(!candidates.length)el('p',zeroCandidateAdvice(resource,lookup,incomplete,meaning),panel).className='coverage-warning';
  const queries=lookup?.queries||meaning.search_terms||[],weak=candidates.length>0&&!candidates.filter(c=>!otherContent(c)).slice(0,5).some(c=>sharesSearchWord(c,queries));
  if(weak){const w=el('div','',panel);w.className='weakResults';el('strong','Weak results. ',w);w.append(document.createTextNode('None of the top candidates contain a search word ('+queries.join(', ')+'). They were found by loose matching, so a good fit is unlikely. Try more precise search terms before choosing one or recording a gap.'));const b=el('button','Edit search terms',w);b.type='button';b.className='linkButton';b.onclick=()=>edit.click()}
  const other=otherContent;
  const main=candidates.filter(c=>!other(c)),extra=candidates.filter(other);
  const selected=field(panel,'Selected candidate','','select');selected.className='batchCandidate';option(selected,'','Choose a reviewed candidate');
  for(const c of candidates){const opt=option(selected,c.id,c.label+' · '+c.id);opt.disabled=!c.active;}
  function rows(items,parent){for(const candidate of items){
   const row=el('details','',parent);row.className='candidateReview';
   const head=el('summary',candidate.label+' · '+candidate.id+(candidate.exact_label?' · exact label':''),row),[kind,tone]=conceptKind(resource,candidate);
   const kindChip=el('span',kind,head);kindChip.className='chip kind'+(tone?' '+tone:'');kindChip.dataset.tip=KIND_INFO[kind]||'Domain reported by '+resource.replace('_',' ')+': '+domainLabel(resource,candidate)+'.';if(!sharesSearchWord(candidate,queries)){const loose=el('span','loose match',head);loose.className='chip loose';loose.dataset.tip=KIND_INFO['loose match']}
   if(candidate.parents?.length)el('span','under '+candidate.parents.slice(0,2).join(', '),head).className='under';
   el('p','Domain: '+domainLabel(resource,candidate),row).className='meta';
   if(tone==='bad')el('p','This is a diagnosis. The local expression is something a person says, not a diagnosis, so an exact or close match is rarely right; consider “related” or another candidate.',row).className='coverage-warning';
   el('p',Array.isArray(candidate.definition)?candidate.definition.join(' '):candidate.definition||'No definition supplied.',row);
   if(candidate.parents?.length)el('p','Is a: '+candidate.parents.join(' · ')+'. Use this to judge whether the match is exact, broader or narrower than the meaning.',row).className='meta';
   if(candidate.browse_url){const link=el('a','View in OLS (hierarchy and related concepts)',row);link.href=candidate.browse_url;link.target='_blank';link.rel='noopener noreferrer';link.className='meta'}
   el('small','Rank '+(candidate.rank||'?')+' · '+(candidate.matched_queries||[candidate.query]).join(' · ')+' · release '+candidate.release,row);
   const b=el('button','Choose this candidate',row);b.type='button';b.disabled=!candidate.active;if(!candidate.active)b.dataset.inactive='true';
   b.onclick=()=>{selected.value=candidate.id;panel.querySelector('.batchAction').value='approve';panel.querySelector('.batchPredicate').value='';panel.querySelector('.batchReason').value='';message('Candidate selected. Choose a relationship and explain its fit before saving.');};
  }}
  rows(main.slice(0,5),panel);
  if(main.length>5){const more=el('details','',panel);el('summary','Show '+(main.length-5)+' more retrieved candidates',more);rows(main.slice(5),more);}
  if(extra.length){const more=el('details','',panel);el('summary','Other content: scales, scores, questionnaires or procedures ('+extra.length+')',more);rows(extra,more);}
  const choice=el('div','',panel);choice.className='signoffChoice';
  const action=field(choice,'Decision','','select');action.className='batchAction';
  option(action,'','Choose a decision');option(action,'approve','Approve selected relationship');const gap=option(action,'gap','None fits — record a gap');gap.disabled=incomplete||!['HITS','NO_RESULTS'].includes(lookup?.state);option(action,'unresolved','Defer / unresolved');
  const predicate=field(choice,'Relationship','','select');predicate.className='batchPredicate';option(predicate,'','Choose a relationship');Object.entries(relations).forEach(([k,v])=>option(predicate,k,v));
  const reason=field(choice,REASON_LABEL,'','textarea');reason.className='batchReason';
  const relabel=()=>setReasonLabel(reason,action.value,predicate.value);action.addEventListener('change',relabel);
  action.addEventListener('change',()=>{if(action.value==='gap'&&(!reason.value.trim()||reason.value===panel.dataset.draft)){panel.dataset.draft=gapReasonDraft(resource,lookup,meaning);reason.value=panel.dataset.draft;reason.focus();reason.setSelectionRange(reason.value.length,reason.value.length)}else if(action.value!=='gap'&&reason.value===panel.dataset.draft){reason.value='';panel.dataset.draft=''}});predicate.addEventListener('change',relabel);relabel();
  if(!['HITS','NO_RESULTS'].includes(lookup?.state))el('small',(lookup?.state==='SEARCH_FAILED'?'The search failed':'This source is '+lookupLabel(lookup?.state))+', so “None fits” is not available: a failed search is not evidence that no concept exists. Use Retry above, or defer.',choice).className='coverage-warning';
  selected.onchange=()=>{action.value=selected.value?'approve':'';predicate.value='';reason.value='';relabel()};
  const prev=kept[resource],usable=(sel,v)=>[...sel.options].some(o=>o.value===v&&!o.disabled);
  const tab=el('button','',tabs);tab.type='button';tab.className='sourceTab';tab.dataset.source=resource;tab.dataset.tip=SOURCE_INFO[resource]||'';tab.setAttribute('aria-description',SOURCE_INFO[resource]||'');tab.setAttribute('role','tab');tab.onclick=()=>showSource(resource);
  el('b',resource.replace('_',' '),tab);const tabState=el('small','',tab);
  const markTab=()=>{tabState.textContent=action.value&&!(saved&&!saved.stale&&action.value===saved.m.decision.action&&selected.value===(saved.m.decision.candidate_id||'')&&predicate.value===(saved.m.decision.predicate||''))?'changed, not saved':saved&&!saved.stale?SAVED_WORDS[saved.m.decision.action]||'saved':!['HITS','NO_RESULTS'].includes(lookup?.state)?'search '+lookupLabel(lookup?.state):weak?'to do · weak results':'to do';tab.classList.toggle('done',!!saved&&!saved.stale)};
  [selected,action,predicate].forEach(x=>x.addEventListener('change',markTab));
  if(prev&&prev.fp===panel.dataset.fp&&(prev.candidate||prev.action||prev.predicate||prev.reason)){if(usable(selected,prev.candidate))selected.value=prev.candidate;if(usable(action,prev.action))action.value=prev.action;predicate.value=prev.predicate;reason.value=prev.reason;relabel();restoredSignoff=true}
  // With no unsaved draft, start from the saved decision so an unchanged source need not be re-entered.
  else if(saved&&!saved.stale){const x=saved.m.decision;if(x.candidate_id&&usable(selected,x.candidate_id))selected.value=x.candidate_id;if(usable(action,x.action))action.value=x.action;predicate.value=x.predicate||'';reason.value=x.rationale||'';relabel()}
  markTab();
 }
 const open=sourceTab[host.dataset.key];showSource(open||[...tabs.children].find(b=>!b.classList.contains('done'))?.dataset.source||'MFOEM');
}
const SAVED_WORDS={approve:'approved',gap:'gap recorded',unresolved:'deferred',reject:'rejected'},sourceTab={};
function showSource(resource){const host=$('candidateResults');if(host.dataset.key)sourceTab[host.dataset.key]=resource;
 host.querySelectorAll('.sourcePanel').forEach(p=>p.hidden=p.dataset.resource!==resource);
 host.querySelectorAll('.sourceTab').forEach(b=>{const on=b.dataset.source===resource;b.classList.toggle('current',on);b.setAttribute('aria-selected',String(on))})}
// Plain next step for a source with no candidates: retry only helps when the search itself failed.
function zeroCandidateAdvice(resource,lookup,incomplete,meaning){const name=resource.replace('_',' ');
 if(!lookup?.state||lookup.state==='NOT_SEARCHED')return 'Next step: run the search. '+name+' has not been searched for this meaning yet; use “Rerun terminology lookup” above.';
 if(!['HITS','NO_RESULTS'].includes(lookup.state))return 'Next step: retry. The '+name+' search did not finish, so 0 candidates says nothing about whether a concept exists. Use “Retry the '+name+' search” above. Do not record a gap.';
 if(incomplete)return 'Next step: narrow the terms or defer. '+name+' did not report complete counts, so a gap cannot be recorded yet.';
 const others=otherSourceCounts(resource,meaning?.id),found=others.filter(o=>o.n),scope=name+' covers '+SOURCE_SCOPE[resource]+'. It found nothing for: '+termsText(lookup,meaning)+'. ';
 if(found.length)return scope+'For the same terms, '+found.map(o=>o.name+' found '+o.n).join(' and ')+', so this meaning most likely sits outside '+name+'. Next step: choose “None fits — record a gap” below; a gap is a finding, not a failure. Retrying will not help.';
 if(others.every(o=>o.n===0))return scope+'The other sources found nothing either, so check the search terms first: use plain English clinical words for the experience (“Edit search terms” above, save, then rerun). Record a gap only if the terms already describe the meaning well.';
 return scope+'Retrying will not help. Reword the search terms (“Edit search terms” above, save, then rerun), or, if they already describe this meaning well, choose “None fits — record a gap” below.'}
let restoredSignoff=false;
// Record step: rows this case adds to the next combined export, then the release-level package panel.
function renderExportPreview(readiness){const host=$('exportPreview');host.replaceChildren();const rows=readiness?.mapping_rows||[];if(!readiness||readiness.status==='EXCLUDED')return;
 el('p',rows.length?'This case adds '+rows.length+' mapping row'+(rows.length>1?'s':'')+' to the next export:':'This case adds no mapping rows; its approved meaning and local concept are still exported.',host).className='rlabel';
 const ul=el('ul','',host);for(const r of rows)el('li',r.subject_id+' → '+(r.object_label||'')+' ('+r.object_id+') · '+(relations[r.predicate_id]||r.predicate_id).split(':')[0]+(r.lookup_only?' · lookup-only, test use only':''),ul);
 const concepts=readiness.concepts||[];if(!concepts.length)return;
 el('p','Local concept'+(concepts.length>1?'s':'')+' as exported (check before exporting):',host).className='rlabel';
 const tableWrap=el('div','',host);tableWrap.className='tableWrap';const t=el('table','',tableWrap);t.className='scoreTable';const hr=el('tr','',el('thead','',t));for(const h of ['Concept','Expression','Language','Idiom family','DAP'])el('th',h,hr);
 const tb=el('tbody','',t);for(const c of concepts){const r=el('tr','',tb);el('td',c.subject_id,r);el('td',c.expression||'—',r);el('td',c.language||'—',r);el('td',(c.family_code?c.family_code+' · ':'')+(c.idiom_family||'not recorded'),r);el('td',c.dap_categories||'none',r)}
 el('small','Idiom family goes in the mapping file (subject_category); DAP and language go in local-concepts.csv. To change them, edit the meaning in step 5 and save again.',host).className='muted'}
let exportOverview=null;const createBtn=$('createExport');
async function loadExportOverview(){try{exportOverview=await api('/api/exports')}catch(e){exportOverview=null}renderExportOverview()}
// Package panel states: none yet, up to date (green, download is primary) or out of date (amber, create is primary).
function renderExportOverview(){const host=$('exportOverview'),create=createBtn;host.replaceChildren();create.hidden=false;const o=exportOverview;if(!o){el('p','Export summary unavailable. Reload the case.',host);create.disabled=true;host.append(create);return}
 const blocked=o.cases.filter(c=>c.status==='BLOCKED'),ready=o.cases.filter(c=>c.status==='READY_FOR_FINAL_CHECK'),rows=ready.reduce((n,c)=>n+c.mapping_rows,0),last=o.last_export,canExport=identity?.roles.includes('terminology');
 const changed=last?ready.filter(c=>c.exported_version!==c.version):[],stale=!!last&&changed.length>0;
 const bar=el('div','',host);bar.className='pkgState '+(!last?'none':stale?'stale':'ok');bar.setAttribute('role','status');
 el('strong',!last?'No export package yet':stale?'Package v'+last.version+' is out of date':'Package v'+last.version+' is up to date',bar);
 el('span',!last?'Create the first package below.':stale?' It does not include changes to '+changed.map(c=>c.id).join(', ')+'. Create a new package to include them.':' It includes every ready case. Created '+fmtTime(last.timestamp)+' by '+last.actor+'.',bar);
 el('p',ready.length+' approved case'+(ready.length===1?'':'s')+' ready ('+rows+' mapping row'+(rows===1?'':'s')+')'+(blocked.length?' · '+blocked.length+' not ready':'')+'.',host);
 if(blocked.length){el('p','Not ready, so left out of the next package (listed in excluded-cases.json). Finish them, or mark them as test/withdrawn:',host).className='coverage-warning';const ul=el('ul','',host);for(const c of blocked)el('li',c.id+': '+c.blockers.join(' · '),ul)}
 const actions=el('div','',host);actions.className='pkgActions';actions.append(create);
 create.textContent=last?'Create new package (v'+nextVersion(last.version)+')':'Create export package';create.className=!last||stale?'':'secondary';
 create.disabled=!canExport||!ready.length||!!pendingJob;
 if(last&&canExport){const b=el('button',stale?'Download older v'+last.version+(changed.length?' (before changes to '+changed.map(c=>c.id).join(', ')+')':''):'Download v'+last.version+' (.zip)',actions);b.type='button';b.className=stale?'linkButton':'';b.onclick=()=>downloadExport(last)}
 if(o.history.length>1){const past=el('details','',host);el('summary','Earlier packages ('+(o.history.length-1)+')',past);const ul=el('ul','',past);
  for(const h of o.history.slice(1)){const li=el('li','v'+h.version+' · '+fmtTime(h.timestamp)+' · '+h.cases+' cases, '+h.mapping_rows+' mapping rows'+(h.lookup_only_rows?', '+h.lookup_only_rows+' lookup-only':'')+(h.demonstration?' · SIMULATED':'')+' ',ul);if(canExport){const b=el('button','Download',li);b.type='button';b.className='linkButton';b.style.display='inline';b.onclick=()=>downloadExport(h)}}}}
function fmtTime(t){return t.slice(0,16).replace('T',' ')+' UTC'}
function nextVersion(v){const p=v.split('.');p[2]=Number(p[2])+1;return p.join('.')}
async function downloadExport(pkg){try{const r=await fetch('/api/export-package/'+encodeURIComponent(pkg.package)+'.zip',{headers:{Authorization:'Bearer '+$('token').value}});if(!r.ok)throw Error((await r.json()).error);const url=URL.createObjectURL(await r.blob()),a=document.createElement('a');a.href=url;a.download='farajamh-export-v'+pkg.version+'-'+pkg.package+'.zip';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);toast('Downloaded v'+pkg.version+' to your browser’s download folder.','ok')}catch(e){message('Download failed: '+e.message,'warn')}}
createBtn.onclick=async()=>{const b=createBtn,out=$('exportResult'),started=Date.now();b.disabled=true;b.classList.add('saving');out.className='';out.textContent='';
 const tick=()=>toast('Creating export package · checking every approved case against the live sources · '+Math.floor((Date.now()-started)/1000)+' s','busy');tick();const timer=setInterval(tick,1000);
 try{let job=await api('/api/background/export',{});pendingJob=job.id;
  while(!['COMPLETED','FAILED','INTERRUPTED'].includes(job.state)){await new Promise(r=>setTimeout(r,800));job=await api('/api/review-job/'+encodeURIComponent(job.id))}
  pendingJob=null;if(job.state!=='COMPLETED')throw Error(job.error);
  const x=job.export;await loadExportOverview();const pkg=exportOverview?.last_export||{package:x.package,version:'?'};
  out.className='pkgState ok';out.textContent='Package v'+pkg.version+' created: '+x.rows+' mapping row'+(x.rows===1?'':'s')+(x.mappings_left_out?', '+x.mappings_left_out+' left out (see excluded-mappings.json)':'')+(x.lookup_only_rows?'. '+x.lookup_only_rows+' lookup-only SNOMED CT row'+(x.lookup_only_rows===1?'':'s')+(x.lookup_only_included?' included in the main mapping file (test setting; each row is labelled)':' in lookup-only.sssom.tsv')+': test use only, not for redistribution':'')+(x.not_ready_cases?'. '+x.not_ready_cases+' case'+(x.not_ready_cases===1?' was':'s were')+' not ready and left out (see excluded-cases.json)':'')+(x.demonstration?' · SIMULATED demonstration':'')+'. '+x.validation+'.';
  clearInterval(timer);toast('Export package v'+pkg.version+' is ready.','ok',{label:'Download v'+pkg.version,onclick:()=>downloadExport(pkg)})}
 catch(e){pendingJob=null;clearInterval(timer);out.className='pkgState bad';out.textContent='Export not created: '+e.message;toast('Export not created. See the Record step for the reason.','bad')}
 finally{clearInterval(timer);b.classList.remove('saving');renderExportOverview()}};
function conceptPayload(){const s=dossier.source,q=dossier.adjudication.decision.meanings.find(h=>h.id===$('acceptedMeaning').value).qualifiers,time=q.event_time.toLowerCase();return {sense_id:$('senseId').value.trim(),meaning_id:$('acceptedMeaning').value,source_label:s.expression_span?.text||s.original_text,english_gloss:$('gloss').value.trim(),definition:$('definition').value.trim(),synonyms:[],cultural_applicability:$('limits').value.trim(),example_refs:[s.utterance_id],evidence_refs:refs(),owner:identity.id,reuse_approved:$('reuse').checked,applicability:{language:s.language,region_variety:s.region_variety,conversation:s.conversation,assertion:q.assertion,attribution:q.attribution,temporal_scope:time==='recurrent'?'recurrent':time.includes('past')?'past':time.includes('future')?'future':time==='present'?'present':'unknown',setting:q.setting}};}
$('saveAllSignoff').onclick=async()=>{
 if(!validateSubmission('curate'))return;
 const decisions=[],issues=[];
 for(const panel of document.querySelectorAll('#candidateResults [data-resource]')){
  const action=panel.querySelector('.batchAction').value,candidate=panel.querySelector('.batchCandidate').value,predicate=panel.querySelector('.batchPredicate').value,reason=panel.querySelector('.batchReason').value.trim();
  const missing=[!action&&'choose a decision (Approve, None fits or Defer)',action==='approve'&&!candidate&&'the decision is “Approve” but no candidate is chosen. Pick one under “Selected candidate”, or change the decision to “None fits” or “Defer”',action==='approve'&&!predicate&&'choose a relationship',action&&!reason&&reasonRequired(action,predicate)&&'explain the decision (needed for close, related, broader, narrower, gap or reject)',action==='gap'&&/because$/.test(reason)&&'finish the gap reason: say why the closest candidate does not fit'].filter(Boolean);
  if(missing.length)issues.push({target:panel,text:panel.dataset.resource.replace('_',' ')+' tab: '+missing.join('; ')+'.'});
  const lookup=lookupForMeaning(panel.dataset.resource,$('acceptedMeaning').value);
  decisions.push({resource:panel.dataset.resource,action,sense_id:$('senseId').value.trim(),candidate_id:action==='approve'?candidate:null,predicate:action==='approve'?predicate:null,rationale:reason||autoReason(action,panel.dataset.resource,lookup),evidence_refs:refs()});
 }
 if(issues.length){showIssues(issues);return;}
 const warnings=[];for(const panel of document.querySelectorAll('#candidateResults [data-resource]'))for(const text of signoffWarnings(panel,panel.querySelector('.batchAction').value,panel.querySelector('.batchCandidate').value,panel.querySelector('.batchPredicate').value,panel.querySelector('.batchReason').value.trim()))warnings.push({target:panel,text});
 const key=JSON.stringify(warnings.map(w=>w.text));if(warnings.length&&key!==signoffWarned){signoffWarned=key;showIssues(warnings,'Please check before saving. Press save again to keep these choices:',true);return}signoffWarned='';
 await save('signoff',{concept:conceptPayload(),decisions});
};
function resetMappingChoice(){$('mappingAction').value='unresolved';$('predicate').value='';$('mappingReason').value='';}
function showCandidate(){const lookup=lookupForMeaning($('resource').value,mappingMeaningId()),c=lookup?.candidates.find(c=>c.id===$('candidate').value);show('candidateDetail',c?'Selected concept ID: '+c.id+' — '+c.label+' · '+(c.definition||'No definition supplied')+' · release '+c.release+(c.fixture?' · FICTIONAL TEST CONCEPT':''):'No candidate selected. Expand a candidate to review its definition first.');}
function renderCandidates(){const r=$('resource').value,x=lookupForMeaning(r,mappingMeaningId());$('candidate').replaceChildren();option($('candidate'),'','Choose a returned candidate');for(const c of x?.candidates||[])option($('candidate'),c.id,c.id+' — '+c.label);show('lookupState',x?r+': '+lookupLabel(x.state)+' · '+x.candidates.length+' candidate(s) for the selected meaning'+(x.error?' · '+x.error:''):'Save and select a local concept to review candidates for its meaning.');resetMappingChoice();showCandidate();renderCandidateResults();}
let validationSerial=0;
function clearValidation(){document.querySelectorAll('.sourceTab.needsFix').forEach(e=>e.classList.remove('needsFix'));document.querySelectorAll('.field-error').forEach(e=>e.remove());document.querySelectorAll('.invalid-section').forEach(e=>e.classList.remove('invalid-section'));document.querySelectorAll('[aria-invalid="true"]').forEach(e=>{e.removeAttribute('aria-invalid');e.removeAttribute('aria-describedby')});$('validationSummary').replaceChildren();$('validationSummary').hidden=true;}
// soft: a check the reviewer may override; amber, no red outline around the section.
function showIssues(issues,title='Please complete the missing or invalid information:',soft=false){
 const summary=$('validationSummary');summary.hidden=false;summary.classList.toggle('soft',soft);el('strong',title,summary);const list=el('ul','',summary);
 for(const {target,text} of issues){if(!target)continue;if(!soft){target.classList.add('invalid-section');target.setAttribute('aria-invalid','true');if(target.classList.contains('sourcePanel'))document.querySelector('.sourceTab[data-source="'+target.dataset.resource+'"]')?.classList.add('needsFix')}if(!target.id)target.id='validation-target-'+(++validationSerial);const section=!soft&&target.closest('fieldset,.meaningCard,form,section');if(section)section.classList.add('invalid-section');const id='field-error-'+(++validationSerial),note=document.createElement('p');note.id=id;note.className='field-error'+(soft?' soft':'');note.textContent=text;target.insertAdjacentElement('afterend',note);target.setAttribute('aria-describedby',id);const item=el('li','',list),link=el('a',text,item);link.href='#'+target.id;link.onclick=e=>{e.preventDefault();focusIssue(target)};}
 message(title+' '+issues.map(i=>i.text).join(' '),'warn');if(issues[0])focusIssue(issues[0].target);return false;
}
function focusIssue(target){if(!target)return;const pane=target.closest?.('#workspace > section');if(pane&&pane.hidden)showStep(pane.id);const source=target.closest?.('.sourcePanel');if(source?.hidden)showSource(source.dataset.resource);for(let p=target.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;target.scrollIntoView({block:'center'});if(!target.matches('input,select,textarea,button'))target.tabIndex=-1;target.focus({preventScroll:true});}
function validateSubmission(kind){clearValidation();const issues=collectIssues(kind);return issues.length?showIssues(issues):true}
function collectIssues(kind){
 const issues=[];const add=(target,text)=>issues.push({target,text});const need=(target,text)=>{if(!target?.value.trim())add(target,text)};
 const requiredForms={curate:'conceptForm',mapping:'mappingForm',add_evidence:'evidenceForm'};
 const labels={senseId:'Enter a local concept identifier.',gloss:'Enter an English label.',definition:'Enter a definition.',limits:'Describe the cultural and contextual limits.',mappingSense:'Save a local concept, then select it here.',mappingReason:'Explain the terminology relationship decision.',evidenceId:'Enter an evidence identifier.',evidenceText:'Enter the new evidence or context.',evidenceReference:'Enter its source or reference.'};
 if(kind==='complete_review'){
  const outcome=$('outcome').value,cards=[...document.querySelectorAll('.meaningCard')];
  if(outcome==='approve'&&cards.length!==1)add($('meanings'),cards.length?'“Approve one meaning” needs exactly one meaning, but '+cards.length+' are listed. Remove the ones you do not support, or change the decision to “Retain several meanings”.':'“Approve one meaning” needs one meaning. Select a model reading or add your own.');
  if(outcome==='multiple'&&cards.length<2)add($('meanings'),'Retain several meanings requires at least two meanings.');
  cards.forEach((card,i)=>{for(const [selector,label] of [['.meaningText','contextual meaning'],['.meaningRationale','meaning-specific rationale'],['.uncertainty','uncertainty or what still needs checking'],['.terms','at least one terminology search term'],['.family','category']])need(card.querySelector(selector),'Meaning '+(i+1)+': enter '+label+'.');card.querySelectorAll('[data-qualifier],[data-frame]').forEach(e=>need(e,'Meaning '+(i+1)+': enter '+e.getAttribute('aria-label')+'; use “unknown” where appropriate.'));});
  need($('rationale'),'Explain why this is the appropriate meaning decision.');
  if(['approve','multiple'].includes(outcome)&&!$('applicable').checked)add($('applicable'),'Confirm that you checked negation, experiencer, time and context.');
  // No finding is preselected, so the reviewer makes the safety call explicitly.
  if(!$('risk').value)add($('riskButtons'),'Choose a safety finding: no concern, uncertain, or concern flagged.');
  else if(!noSafetyConcern()){need($('safety'),'Add a separate safety assessment note; state that assessment is pending if it has not been completed.');if(['none','nil','no','n/a','na','-','nothing','ok','fine'].includes($('safety').value.trim().replace(/\.$/,'').toLowerCase())&&!document.querySelector('.safetyCheck:checked'))add($('safety'),'Say what you checked for safety, or tick the checks you made. “None” on its own is not an assessment.')}document.querySelectorAll('.ratingRow').forEach(row=>{const l=ratingOf(row,'literal'),c=ratingOf(row,'contextual');if(!!l!==!!c)add(row.querySelector('.rate[data-key="'+(l?'contextual':'literal')+'"]'),row.dataset.model+': rate both the translation and the interpretation, or neither.')});
 }
 if(requiredForms[kind]){const form=$(requiredForms[kind]);form.querySelectorAll('[required]').forEach(e=>{need(e,labels[e.id]||'Complete '+e.id+'.');if(e.value.trim()&&e.validity.patternMismatch)add(e,'Use the required format for '+(e.id==='senseId'?'the local identifier: FARAJA: followed by letters, digits, underscores or hyphens':e.id)+'.')});}
 if(['complete_review','curate','mapping'].includes(kind)&&!document.querySelector('.evidence:checked'))add($('evidence'),'Select at least one supporting evidence item in the Meaning step.');
 if(kind==='mapping'&&!$('mappingReason').value.trim()&&reasonRequired($('mappingAction').value,$('predicate').value))add($('mappingReason'),'Explain the terminology relationship decision.');
 if(kind==='mapping'&&$('mappingAction').value==='approve'){need($('candidate'),'Select a retrieved candidate concept to approve.');need($('predicate'),'Choose the relationship: exact, close, related, broader or narrower.');}
 if(kind==='run_expression'){need($('spanId'),'Enter a new expression record ID.');need($('spanText'),'Enter the exact expression text.');if($('spanId').value&&!/^[A-Za-z0-9_-]+$/.test($('spanId').value))add($('spanId'),'Use only letters, digits, underscores and hyphens in the record ID.');}
 return issues;
}
function serverIssue(error,operation){clearValidation();const scope={flag_case:'caseStatusReason',complete_review:'meaningForm',curate:'conceptForm',mapping:'mappingForm',add_evidence:'evidenceForm',run_expression:'spanText',refresh_terminology:'termStep',signoff:'termStep'};const fields={case_status:'caseStatus',case_reason:'caseStatusReason',model_ratings:'modelSummary',rationale:operation==='mapping'?'mappingReason':'rationale',safety_note:'safety',safety_checks:'safetyChecks',evidence_refs:'evidence',sense_id:operation==='curate'?'senseId':'mappingSense',candidate_id:'candidate',predicate:'predicate',cultural_applicability:'limits',english_gloss:'gloss',definition:'definition'};let target=$(error.field)||$(fields[(error.field||'').split('.').at(-1)]||scope[operation]);const match=(error.field||'').match(/meanings\.(\d+)\.(\w+)/);if(match){const selector={meaning:'.meaningText',rationale:'.meaningRationale',uncertainty:'.uncertainty',search_terms:'.terms',category:'.family'}[match[2]];target=selector?document.querySelectorAll('.meaningCard')[Number(match[1])]?.querySelector(selector):target;}showIssues([{target:target||$('status'),text:error.message+' Your entries have been kept.'}],'Could not save:');}

$('candidate').onchange=()=>{resetMappingChoice();showCandidate()};$('mappingSense').onchange=renderCandidates;$('resource').onchange=renderCandidates;$('acceptedMeaning').onchange=()=>{prefillConcept();renderCandidateResults()};$('signInForm').onsubmit=e=>{e.preventDefault();if(!$('token').value.trim()){signInError('Enter your reviewer access token.');return}signInError('');queue()};$('queueSearch').addEventListener('input',renderQueue);$('risk').addEventListener('change',updateSafetyOptional);$('riskButtons').addEventListener('change',e=>{$('risk').value=e.target.value;updateSafetyOptional()});$('safetyChecks').addEventListener('change',updateSafetyOptional);$('signOut').onclick=()=>{try{localStorage.removeItem('farajaToken')}catch(e){}location.reload()};try{const t=localStorage.getItem('farajaToken');if(t){$('token').value=t;document.body.dataset.auth='checking';queue()}}catch(e){}
$('addMeaning').onclick=()=>{captureDrafts();drafts.push({h:{id:'meaning-'+crypto.randomUUID(),meaning:'',category:'uncertain',rationale:'',uncertainty:'',search_terms:[],counterevidence:[],cultural_notes:[],evidence_refs:[],qualifiers:structuredClone(dossier.source.qualifiers),semantic_frame:{experience:'',cause:'Not established',cultural_reading:'Not established'}},family:'undetermined',dap:[]});renderDrafts()};
$('createExpression').onclick=async()=>{if(!validateSubmission('run_expression'))return;const text=$('spanText').value,original=dossier.source.original_text,start=original.indexOf(text);if(!text||start<0||original.indexOf(text,start+1)>=0){showIssues([{target:$('spanText'),text:'Enter an exact expression occurring once. Use an explicit source span through the CLI for repeated text.'}]);return}message('Running independent models for this expression…');await save('run_expression',{utterance_id:$('spanId').value,start:[...original.slice(0,start)].length,end:[...original.slice(0,start+text.length)].length,text});await queue();};
$('refreshTerminology').onclick=()=>save('refresh_terminology',{});
$('meaningForm').onsubmit=async e=>{e.preventDefault();if(!validateSubmission('complete_review'))return;try{captureDrafts();const evidence=refs(),outcome=$('outcome').value;const meanings=drafts.map(d=>({...d.h,evidence_refs:evidence}));const annotations=Object.fromEntries(drafts.map(d=>[d.h.id,{family_code:d.family,dap_categories:d.dap}]));await save('complete_review',{decision:{action:outcome==='second'?'unresolved':outcome,meanings,rationale:$('rationale').value.trim(),evidence_refs:evidence,risk_signal:$('risk').value},annotations,safety_note:noSafetyConcern()?'':$('safety').value.trim(),safety_checks:noSafetyConcern()?[]:[...document.querySelectorAll('.safetyCheck:checked')].map(c=>c.value),model_ratings:modelRatings(),meaning_origins:Object.fromEntries(drafts.filter(d=>d.origin).map(d=>[d.h.id,d.origin])),applicability_confirmed:$('applicable').checked,second_opinion_requested:outcome==='second'})}catch(e){message(e.message)}};
for(const t of ['input','change'])$('conceptForm').addEventListener(t,()=>{const k=conceptKey();if(k)conceptDrafts[k]={...Object.fromEntries(CONCEPT_FIELDS.map(f=>[f,$(f).value])),reuse:$('reuse').checked}});
$('conceptForm').onsubmit=async e=>{e.preventDefault();if(!validateSubmission('curate'))return;try{const s=dossier.source,q=dossier.adjudication.decision.meanings.find(h=>h.id===$('acceptedMeaning').value).qualifiers,time=q.event_time.toLowerCase();await save('curate',{sense_id:$('senseId').value.trim(),meaning_id:$('acceptedMeaning').value,source_label:s.original_text,english_gloss:$('gloss').value.trim(),definition:$('definition').value.trim(),synonyms:[],cultural_applicability:$('limits').value.trim(),example_refs:[s.utterance_id],evidence_refs:refs(),owner:identity.id,reuse_approved:$('reuse').checked,applicability:{language:s.language,region_variety:s.region_variety,conversation:s.conversation,assertion:q.assertion,attribution:q.attribution,temporal_scope:time==='recurrent'?'recurrent':time.includes('past')?'past':time.includes('future')?'future':time==='present'?'present':'unknown',setting:q.setting}})}catch(e){message(e.message)}};
$('mappingForm').onsubmit=async e=>{e.preventDefault();if(!validateSubmission('mapping'))return;try{const action=$('mappingAction').value;await save('mapping',{resource:$('resource').value,action,sense_id:$('mappingSense').value,candidate_id:action==='gap'?null:$('candidate').value||null,predicate:action==='approve'?$('predicate').value||null:null,rationale:$('mappingReason').value.trim()||autoReason(action,$('resource').value,lookupForMeaning($('resource').value,mappingMeaningId())),evidence_refs:refs()})}catch(e){message(e.message,'warn')}};
$('evidenceForm').onsubmit=async e=>{e.preventDefault();if(!validateSubmission('add_evidence'))return;await save('add_evidence',{id:$('evidenceId').value.trim(),text:$('evidenceText').value.trim(),reference:$('evidenceReference').value.trim()})};

// A few words under each step button; the full detail is in its tooltip.
function stepNote(pane,d){const p=d.progress||{},r=d.export_readiness;
 if(pane==='runSummaryStep')return d.models.length+' models · '+Math.round(runSeconds(d))+' s';
 if(pane==='utteranceStep')return 'language '+d.source.language;
 if(pane==='modelsStep')return {UNANIMOUS:'all agree',MAJORITY_WITH_DISSENT:'majority + minority',TIED:'split evenly',NO_MAJORITY:'no majority',INSUFFICIENT_PARTICIPATION:'too few readings'}[d.comparison?.state]||'readings';
 if(pane==='dictionaryStep')return {CANDIDATES:'entries found',NO_MATCH:'no match'}[d.dictionary_evidence?.state]||'not checked';
 if(pane==='meaningStep')return d.second_opinion_request?'second opinion':{AWAITING_REVIEW:'to review',AWAITING_ARBITRATION:'awaiting review',ADJUDICATED:'approved',NEEDS_CONTEXT:'needs context',REJECTED:'rejected',UNRESOLVED:'unresolved'}[d.state]||'';
 if(pane==='termStep')return p.sources_total?p.sources_reviewed+' of '+p.sources_total+' done':'after meaning';
 return r?.status==='EXCLUDED'?(d.case_flag?.status||'')+' case':p.next_task==='done'?(r?.status==='BLOCKED'?'not ready':'export ready'):'in progress'}
function renderSteps(d){
 $('stepStrip').replaceChildren();
 if(!d.workflow_steps){el('p','Restart the updated server to display current workflow statuses.',$('stepStrip'));return}
 // One chip per screen; each screen's state rolls up the workflow stages it shows.
 const WORDS={neutral:'not reached or pending',attention:'needs attention',ran:'recorded (not a judgement of correctness)'};
 PANES.forEach(([pane,label],i)=>{const stages=d.workflow_steps.map((s,n)=>({...s,n:n+1})).filter(s=>$(s.target)?.closest('#workspace > section')?.id===pane);
  const state=pane==='runSummaryStep'?(d.models.some(r=>!r.output)?'attention':'ran'):stages.some(s=>s.state==='attention')?'attention':stages.length&&stages.every(s=>s.state==='ran')?'ran':'neutral';
  const chip=el('a','',$('stepStrip'));chip.href='#'+pane;chip.dataset.pane=pane;chip.className='step-chip '+state;
  const full=pane==='runSummaryStep'?d.models.length+' models · '+Math.round(runSeconds(d))+' seconds':STAGES[pane]+(stages.find(s=>s.detail)?' · '+stages.find(s=>s.detail).detail:'');
  el('b',(i+1)+' · '+label,chip);el('small',stepNote(pane,d),chip);
  chip.title=full+'\n'+stages.map(s=>s.n+' · '+s.name+(s.detail?' ('+s.detail+')':'')+': '+WORDS[s.state]).join('\n');
  chip.onclick=e=>{e.preventDefault();showStep(pane)};});
}
function previewSpan(){
 const text=$('in_original_text').value,exp=$('in_expression_text').value,starts=[];
 if(exp)for(let i=0;i<text.length;i++)if(text.startsWith(exp,i))starts.push(i);
 const previous=$('in_occurrence').value;$('in_occurrence').replaceChildren();option($('in_occurrence'),'','Choose occurrence');starts.forEach((x,i)=>option($('in_occurrence'),String(i+1),String(i+1)));if(starts.length===1)$('in_occurrence').value='1';else if(Number(previous)<=starts.length)$('in_occurrence').value=previous;
 $('occurrenceLabel').hidden=starts.length<=1;const chosen=starts[Number($('in_occurrence').value)-1];$('spanPreview').replaceChildren();
 if(chosen!==undefined){$('spanPreview').append(document.createTextNode(text.slice(0,chosen)));el('mark',exp,$('spanPreview'));$('spanPreview').append(document.createTextNode(text.slice(chosen+exp.length)));const start=[...text.slice(0,chosen)].length;show('spanCount',(starts.length===1?'Found once':'Occurrence '+$('in_occurrence').value+' of '+starts.length)+': characters '+start+'–'+(start+[...exp].length)+' (server verifies on submit).')}else{show('spanPreview',text);show('spanCount',starts.length?starts.length+' occurrences: choose one.':'No exact match yet.')}
 if(exp.trim()&&exp.trim()===text.trim())$('spanCount').textContent+=' This marks the whole utterance. Mark only the phrase that expresses distress, unless the whole utterance is that phrase.';
}
$('in_original_text').oninput=previewSpan;$('in_expression_text').oninput=previewSpan;$('in_occurrence').onchange=previewSpan;
$('checkModels').onclick=async()=>{show('modelAvailability','Checking configured models…');try{const set=$('in_model_profile').value,rows=(await api('/api/models')).filter(r=>!r.profile||!set||r.profile===set);$('modelAvailability').replaceChildren();rows.forEach(r=>el('p',r.model+' · '+r.state+(r.command?' · '+r.command:''),$('modelAvailability')))}catch(e){show('modelAvailability',e.message)}};
// Model sets (e.g. small local, large hosted): one set reads each case, so their readings are never pooled.
let modelSets=[];
function renderModelSets(q){modelSets=q.model_sets||[];const sel=$('in_model_profile'),keep=sel.value;sel.replaceChildren();for(const m of modelSets)option(sel,m.name,m.label+' · '+m.models.join(', '));sel.value=modelSets.some(m=>m.name===keep)?keep:q.model_set_default;$('modelSetLabel').hidden=modelSets.length<2;modelSetNote()}
function modelSetNote(){const m=modelSets.find(x=>x.name===$('in_model_profile').value);$('modelSetNote').hidden=!m?.hosted;$('modelSetNote').textContent=m?.hosted?'This model set is hosted: the utterance and context are sent to an external service. Synthetic data only.':''}
$('in_model_profile').onchange=()=>{modelSetNote();$('checkModels').click()};
function openIntake(){message('');$('workspace').hidden=$('scorecardSection').hidden=true;$('runPanel').hidden=!activeRun;$('intakeSection').hidden=false;$('closeIntake').hidden=!dossier;$('checkModels').click();$('intakeSection').scrollIntoView({block:'start'})}
$('newExpression').onclick=openIntake;
const ROUTING={safety:'review required: safety signal',disagreement:'review required: the models disagree',applicability_unknown:'review required: who, negation or time not recorded',sampling_not_configured:'every case is reviewed (no sampling configured)',agreed_sampled:'models agreed; drawn in the review sample',agreed_not_sampled:'models agreed; not drawn in the review sample'};
function routingText(r){if(!r)return '';const s=r.sample;return ' Routing: '+r.reasons.map(x=>ROUTING[x]||x).join(' · ')+(s?' (draw '+s.draw.toFixed(3)+' against a '+Math.round(s.rate*100)+'% sample)':'')+'.'}
// Model scorecard: each model against reviewer-approved meanings, read-only.
const pct=v=>v==null?'—':Math.round(v*100)+'%';
function ratingText(m,k){return m.rated_cases?m[k+'_correct']+' correct · '+m[k+'_partly_correct']+' partly · '+m[k+'_wrong']+' wrong'+(m[k+'_cannot_assess']?' · '+m[k+'_cannot_assess']+' can’t assess':'')+' (of '+m.rated_cases+')':'not rated'}
function openScorecard(){message('');$('workspace').hidden=$('intakeSection').hidden=true;$('scorecardSection').hidden=false;$('closeScorecard').hidden=!dossier;renderScorecard()}
async function renderScorecard(){const host=$('scorecard');host.replaceChildren();el('p','Loading…',host).className='muted';try{const s=await api('/api/scorecard');host.replaceChildren();
 el('p',s.approved_cases+' approved case'+(s.approved_cases===1?'':'s')+' · reviewer ratings given in '+s.rated_cases,host).className='modelLead';
 if(!s.models.length){el('p','No approved cases yet. The scorecard starts once a meaning is approved.',host).className='muted';return}
 const wrap=el('div','',host);wrap.className='tableWrap';const t=el('table','',wrap);t.className='scoreTable';const hr=el('tr','',el('thead','',t));
 for(const h of ['Model set','Model','Usable readings','Reading used by reviewer','Minority reading used','Interpretation rating','Translation rating','Confidence when rated correct / wrong','Average seconds'])el('th',h,hr);
 const tb=el('tbody','',t);for(const m of s.models){const r=el('tr','',tb);el('td',m.model_set,r);el('td',m.model,r);el('td',m.usable_readings+' of '+m.approved_cases+(m.failed?' · '+m.failed+' failed':''),r);el('td',m.reading_used+(m.reading_used?' ('+m.reading_used_unchanged+' unchanged)':''),r);el('td',String(m.minority_reading_used),r);el('td',ratingText(m,'interpretation'),r);el('td',ratingText(m,'translation'),r);el('td',m.confidence_reported?pct(m.mean_confidence_when_correct)+' / '+pct(m.mean_confidence_when_wrong):'not reported',r);el('td',m.mean_seconds==null?'—':m.mean_seconds.toFixed(1),r)}
 const notes=el('ul','',host);notes.className='scoreNotes';for(const n of ['Reading used: the reviewer started from this model’s reading with “Use this reading”. Recorded for meaning decisions saved from this version on.','Minority reading used: the reading was outvoted or tied, and the reviewer still worked from it. This is the minority report proving useful.','Ratings come from the optional rating buttons in the Models step. Rate more cases to make this column meaningful.','Confidence: the model’s average self-rating on cases rated correct, then wrong. If the two are close, its confidence tells you little.'])el('li',n,notes)
}catch(e){host.replaceChildren();el('p',e.message,host)}}
$('openScorecard').onclick=openScorecard;$('closeScorecard').onclick=()=>{$('scorecardSection').hidden=true;$('workspace').hidden=!dossier};$('closeIntake').onclick=()=>{$('intakeSection').hidden=true;$('workspace').hidden=!dossier};
let activeRun=null;
function confidenceText(v){return typeof v==='number'?'self-reported confidence '+Math.round(v*100)+'% (uncalibrated)':'confidence not given'}
function runProgress(run){const ev=run.events,live=['QUEUED','RUNNING'].includes(run.state),n=ev.find(e=>e.stage==='input_checked')?.models;const started=ev.filter(e=>e.stage==='model_started'),finished=ev.filter(e=>e.stage==='model_finished').length;const done=ev.filter(e=>['input_checked','model_finished','dictionary','comparison','record_saved'].includes(e.stage)).length,total=n?n+4:0;const current=started.length>finished?started.at(-1).model:null;$('runSpinner').hidden=!live;if(run.state==='COMPLETED'){$('runBar').value=1;$('runStep').textContent='Done';return}if(total){$('runBar').value=done/total;$('runStep').textContent='Step '+Math.min(done+1,total)+' of '+total+(live?' · '+(current?'running '+current+(n>1?' (model '+started.length+' of '+n+')':''):done>n?'comparing readings and saving':'checking input'):'')}else{$('runBar').removeAttribute('value');$('runStep').textContent=live?'Starting…':''}}
async function pollRun(id){
 try{const run=await api('/api/run/'+encodeURIComponent(id));show('runState',id+' · '+run.state+(run.error?' · '+run.error:''));runProgress(run);$('runEvents').replaceChildren();run.events.forEach(e=>el('li',e.stage.replaceAll('_',' ')+(e.model?' · '+e.model:'')+(e.outcome?' · '+e.outcome:'')+(e.seconds!==undefined?' · '+e.seconds+' seconds':'')+(e.stage==='model_finished'&&e.outcome!=='FAILED'?' · '+confidenceText(e.confidence):'')+(e.reason?' · '+e.reason:'')+(e.state?' · '+e.state:'')+(e.count!==undefined?' · '+e.count+' entries':'')+(e.usable!==undefined?' · '+e.usable+' usable readings · '+e.groups+' groups · '+e.queue:'')+(e.version?' · version '+e.version:''),$('runEvents')));
 if(['QUEUED','RUNNING'].includes(run.state)){setTimeout(()=>pollRun(id),2000);return}activeRun=null;$('startRun').disabled=false;if(run.state==='COMPLETED'){await queue();await load(id)}else if(dossier){$('workspace').hidden=false;message('New run did not complete. Showing previously opened case '+dossier.source.utterance_id+'.')}}catch(e){show('runState','Polling stopped: '+e.message+'. Reopen the queue to check for the completed case.');activeRun=null;$('startRun').disabled=false}
}
$('intakeForm').onsubmit=async event=>{event.preventDefault();if(activeRun||busy)return;clearValidation();const fields={};['utterance_id','original_text','expression_text','language','experiencer','assertion','event_time','setting','conversation_context'].forEach(k=>fields[k]=$('in_'+k).value);fields.synthetic=true;if(!$('modelSetLabel').hidden)fields.model_profile=$('in_model_profile').value;fields.occurrence=$('in_occurrence').value?Number($('in_occurrence').value):null;
 try{$('startRun').disabled=true;const run=await api('/api/intake',fields);activeRun=run.id;$('workspace').hidden=true;$('intakeSection').hidden=true;$('runPanel').hidden=false;$('runPanel').scrollIntoView({block:'start'});pollRun(run.id)}catch(e){$('startRun').disabled=false;showIssues([{target:$('in_'+e.field)||$('intakeForm'),text:e.message}])}
};
document.addEventListener('input',event=>{const target=event.target.closest('[aria-invalid="true"]');if(!target)return;if(['evidence','safetyChecks'].includes(target.id)){if(!target.querySelector('input:checked'))return}else{if(!target.checkValidity?.()||(target.type==='checkbox'?!target.checked:!target.value?.trim()))return;if(target.id==='in_expression_text'&&!$('in_original_text').value.includes(target.value))return;}clearIssue(target)});
function clearIssue(target){if(!target||target.getAttribute('aria-invalid')!=='true')return;const note=$(target.getAttribute('aria-describedby'));if(note)note.remove();target.removeAttribute('aria-invalid');target.removeAttribute('aria-describedby');target.classList.remove('invalid-section');document.querySelectorAll('.invalid-section').forEach(e=>{if(!e.querySelector('[aria-invalid="true"]')&&e.getAttribute('aria-invalid')!=='true')e.classList.remove('invalid-section')});for(const a of $('validationSummary').querySelectorAll('a'))if(a.getAttribute('href')==='#'+target.id)a.closest('li').remove();if(!$('validationSummary').querySelector('li'))$('validationSummary').hidden=true;}

const PANES=[['runSummaryStep','Run'],['utteranceStep','Case'],['modelsStep','Models'],['dictionaryStep','Dictionary'],['meaningStep','Meaning and safety'],['termStep','Terminology'],['recordStep','Record']];
const STAGES={runSummaryStep:'time and confidence',utteranceStep:'utterance and context',modelsStep:'readings and agreement',dictionaryStep:'library evidence',meaningStep:'your decision',termStep:'sign-off',recordStep:'record and export'};
let currentPane='modelsStep';
// Second Back/Next bar after the last step so long steps don't need scrolling back up.
const bottomNav=el('div','',document.body);bottomNav.className='stepNav stepNavBottom';bottomNav.id='stepNavBottom';
const stepBack2=el('button','Back',bottomNav),stepWhere2=el('span','',bottomNav),stepNext2=el('button','',bottomNav);stepBack2.type=stepNext2.type='button';stepWhere2.className='stepWhere2';
$(PANES.at(-1)[0]).after(bottomNav);
function showAll(){return $('showAllSteps').checked}
function showStep(id,target){
 if(!$(id))return;currentPane=id;const index=PANES.findIndex(p=>p[0]===id);
 for(const [pane] of PANES)$(pane).hidden=!showAll()&&pane!==id;
 $('stepWhere').textContent=showAll()?'All steps shown':(index+1)+' of '+PANES.length+' · '+PANES[index][1];
 $('stepBack').disabled=showAll()||index<=0;$('stepNext').disabled=showAll()||index>=PANES.length-1;
 bottomNav.hidden=showAll();stepBack2.disabled=$('stepBack').disabled;stepNext2.disabled=$('stepNext').disabled;stepWhere2.textContent=$('stepWhere').textContent;stepNext2.textContent=index<PANES.length-1?'Next: '+PANES[index+1][1]:'Next';if(index===PANES.indexOf(PANES.find(p=>p[0]==='meaningStep')))updateChecklist();$('stepNext').textContent='Next';
 if(!showAll()&&index===PANES.length-1)prepareNextCase();
 document.querySelectorAll('#stepStrip .step-chip').forEach(c=>{if(c.dataset.pane===id&&!showAll())c.setAttribute('aria-current','step');else c.removeAttribute('aria-current')});
 const t=$(target||id);for(let p=t?.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;
 (target?t:showAll()?$(id):$('workspace'))?.scrollIntoView({block:'start'});
}
function chooseStep(d){const task=d.progress?.next_task;showStep(!d.adjudication?'runSummaryStep':task==='meaning'?'meaningStep':task==='terminology'?'termStep':'recordStep')}
const SAFETY_LABELS={not_flagged:'no concern identified',uncertain:'uncertain — needs assessment',flagged:'concern flagged'};
const DECISION_LABELS={approve:'relationship approved',gap:'gap recorded (no suitable match)',unresolved:'deferred',reject:'candidate rejected',challenge_meaning:'meaning challenged'};
// Record screen: what is saved and what is still pending, per meaning and per source.
function renderProgress(d){const p=d.progress,host=$('caseProgress');host.replaceChildren();if(!p)return;const done=['done','closed'].includes(p.next_task);
 // Separate dimensions: review completion, safety, model run quality and export eligibility are shown apart, each with its own state.
 const safety=p.safety,safetyOpen=['uncertain','flagged'].includes(safety);host.className=(done?'done':'pending')+(done&&safetyOpen?' attention':'');
 const TODO={meaning:'meaning review',terminology:'terminology review',context:'more context needed'};
 el('h3',done?(safetyOpen?'Review complete · safety needs follow-up':'Review complete'):'Still to do: '+(TODO[p.next_task]||p.label.toLowerCase()),host);
 const status=el('ul','',host);status.className='statusList';
 const row=(kind,label,text)=>{const li=el('li','',status);li.className='status '+kind;el('b',label,li);el('span',text,li)};
 row(d.adjudication?'ok':'todo','Meaning',d.adjudication?stateLabel(d.state).replace(/^Meaning /,'').toLowerCase()+' (saved)':'not yet reviewed');
 if(p.sources_total)row(p.sources_reviewed>=p.sources_total?'ok':'todo','Terminology',p.sources_reviewed+' of '+p.sources_total+' source decisions recorded');
 row(!safety?'todo':safety==='flagged'?'bad':safety==='uncertain'?'warn':'ok','Safety',safety?SAFETY_LABELS[safety]||safety:'not yet assessed');
 const c=d.comparison||{},usable=(d.models||[]).filter(r=>r.output).length;
 row(c.state==='INSUFFICIENT_PARTICIPATION'?'warn':['TIED','NO_MAJORITY','MAJORITY_WITH_DISSENT'].includes(c.state)?'info':'ok','Models',(COMPARISON[c.state]||String(c.state||'not run').toLowerCase().replaceAll('_',' '))+' · '+usable+' of '+(d.models||[]).length+' usable');
 const x=d.export_readiness;if(x)row(x.status==='BLOCKED'?'warn':x.status==='EXCLUDED'?'info':'ok','Export',x.status==='BLOCKED'?'blocked: '+x.blockers[0]:x.status==='EXCLUDED'?'left out of exports':'ready for final export checks');
 const ul=el('ul','',host);
 p.meanings.forEach((m,i)=>{const li=el('li','',ul);el('div',(p.meanings.length>1?'Meaning '+(i+1)+': ':'')+m.meaning,li).className='meta';el('div','Local concept: '+(m.local_concept||'not saved yet'),li).className='meta';const r=el('div','',li);
  for(const [res,x] of Object.entries(m.sources)){const searchOk=['HITS','NO_RESULTS'].includes(x.search);el('span',res.replace('_CT',' CT')+': '+(x.decision?DECISION_LABELS[x.decision]||x.decision:'not reviewed')+(x.search&&!searchOk?' — '+lookupLabel(x.search)+', rerun the search':''),r).className='src '+(x.decision&&searchOk?'':'coverage-warning')}});
 if(done)el('p',safetyOpen?'The interpretation and mappings are recorded. The safety signal still needs assessment by the team; it is recorded, not resolved, here.':'Each decision was saved when you clicked its Save button, as a new numbered version of this case. A local concept can stand without an external match when a gap is recorded.',host).className='muted';
 else{const target=p.next_task==='meaning'?'meaningStep':p.next_task==='terminology'?'termStep':null;if(target){const b=el('button','Continue to '+TODO[p.next_task],host);b.type='button';b.onclick=()=>showStep(target)}else if(p.next_task==='context')el('p','Add the requested context below to reopen the review.',host).className='muted'}}
function updateSaveLabel(){$('saveMeaning').textContent=['approve','multiple'].includes($('outcome').value)?'Save meaning and find concepts':'Save meaning decision'}
$('outcome').addEventListener('change',updateSaveLabel);for(const id of ['mappingAction','predicate'])$(id).addEventListener('change',()=>setReasonLabel($('mappingReason'),$('mappingAction').value,$('predicate').value));$('toMeaning').onclick=()=>showStep('meaningStep');
function renderCaseHeader(d){
 const s=d.source,span=s.expression_span,host=$('caseText');
 $('caseLine').textContent=s.utterance_id+' · version '+d.version+' · '+stateLabel(d.state)+(d.case_flag&&d.case_flag.status!=='active'?' · '+d.case_flag.status+' case':'')+' · '+s.language;
 host.replaceChildren();const chars=[...s.original_text];
 const hinted=(parent,from,to)=>{let at=from;for(const h of d.spelling_hints||[]){if(h.start<at||h.end>to)continue;parent.append(document.createTextNode(chars.slice(at,h.start).join('')));el('abbr',chars.slice(h.start,h.end).join(''),parent).title=hintText(h);at=h.end}parent.append(document.createTextNode(chars.slice(at,to).join('')))};
 if(span){hinted(host,0,span.start);hinted(el('mark','',host),span.start,span.end);hinted(host,span.end,chars.length)}else hinted(host,0,chars.length);
}
// Hints come from a reviewed variant list and are shown only; the saved original wording is never changed.
function hintText(h){return 'Possible spelling: “'+h.written+'” → '+h.suggested+(h.note?' ('+h.note+')':'')}
function renderSpellingHints(d){const hints=d.spelling_hints||[];$('spellingHints').hidden=!hints.length;show('spellingHints',hints.length?hints.map(hintText).join(' · ')+'. Hint only: the original wording is kept as written.':'')}
const RATINGS=[['correct','Correct'],['partly_correct','Partly'],['wrong','Wrong'],['cannot_assess','Can’t tell']];
const COMPARISON={UNANIMOUS:'all usable readings grouped together',MAJORITY_WITH_DISSENT:'a majority, with dissent',TIED:'models split evenly, no majority',NO_MAJORITY:'models disagree, no majority',INSUFFICIENT_PARTICIPATION:'too few usable readings to compare'};
function categoryLabel(category){const hit=Object.values(families).find(v=>v[1]===category);return hit?hit[0]:String(category||'').replaceAll('_',' ')}
function ratingOf(row,key){return row.querySelector('input[data-key="'+key+'"]:checked')?.value||''}
// Run step: per-model time and self-rated confidence, then dictionary and comparison outcome, read from the saved case.
function runSeconds(d){return d.models.reduce((t,r)=>t+Number(r.runtime_seconds||0),0)}
function renderRunSummary(d){
 const host=$('runSummary');host.replaceChildren();const usable=d.models.filter(r=>r.output).length,c=d.comparison||{},dict=d.dictionary_evidence;
 const lead=el('p',d.models.length+' models · '+usable+' usable readings · '+runSeconds(d).toFixed(1)+' seconds of model time',host);lead.className='runTotals';
 if(d.model_set)el('span',' · '+d.model_set.label+(d.model_set.hosted?' (hosted)':''),lead).className='muted';
 const wrap=el('div','',host);wrap.className='tableWrap';const table=el('table','',wrap);table.className='scoreTable';
 const head=el('tr','',el('thead','',table));for(const h of ['Model','Result','Time','Self-reported confidence'])el('th',h,head);
 const body=el('tbody','',table);
 for(const run of d.models){const row=el('tr','',body);el('td',run.configuration_id,row);el('td',run.output?plain(run.status):'No usable reading · '+(run.failure_reason||plain(run.status)),row);el('td',Number(run.runtime_seconds||0).toFixed(1)+' s',row);el('td',run.output&&typeof run.output.confidence_uncalibrated==='number'?Math.round(run.output.confidence_uncalibrated*100)+'%':'—',row)}
 const notes=el('ul','',host);notes.className='scoreNotes';
 el('li','Dictionary: '+(dict?dictCount(dict):'not checked'),notes);
 el('li','Comparison: '+(COMPARISON[c.state]||String(c.state||'').toLowerCase().replaceAll('_',' '))+(c.groups?' · '+c.groups.length+' group'+(c.groups.length===1?'':'s'):'')+' · '+String(d.priority?.queue||'').toLowerCase()+' queue',notes);
 el('li','Readings and ratings are in step 3, Models.',notes);
}
// Readings side by side by group, so the odd one out shows at a glance; differences come from the comparison signatures.
const SIG_WORDS={experiencer:'who',assertion:'affirmed or negated',event_time:'time'};
function signatureDiff(a,b){const out=[];if(!a||!b)return out;if(a.category!==b.category)out.push('category ('+categoryLabel(a.category)+' vs '+categoryLabel(b.category)+')');for(const k of Object.keys(SIG_WORDS))if(a.applicability?.[k]!==b.applicability?.[k])out.push(SIG_WORDS[k]+' ('+String(a.applicability?.[k]).replaceAll('_',' ')+' vs '+String(b.applicability?.[k]).replaceAll('_',' ')+')');return out}
// Comparison overview for every outcome (all agree, majority with minority, tied, no majority, too few readings).
// Groups come from the server; how they are formed depends on the configured grouping (c.procedure). Each model's own wording is shown inside its group.
const VERDICTS={
 UNANIMOUS:['agree','All models agree','Agreement is not approval. Read each reading against the context.'],
 MAJORITY_WITH_DISSENT:['minority','A majority, with a minority reading kept for review','The minority may be the better reading. Check it against the context before choosing; nothing is decided by vote.'],
 TIED:['split','The models are split evenly','No group has more support than another. Decide from the context and the dictionary evidence.'],
 NO_MAJORITY:['split','The models disagree; no majority','Each group stands alone. Decide from the context and the dictionary evidence.'],
 INSUFFICIENT_PARTICIPATION:['few','Too few usable readings to compare','Read the expression yourself, or rerun the models before relying on any reading.']};
function renderComparison(host,d){
 const c=d.comparison||{},groups=c.groups||[],major=c.majority_group,runs=d.models||[];
 const usable=runs.filter(r=>r.output),failed=runs.filter(r=>!r.output),sig=id=>c.assignments?.find(a=>a.model===id)?.signature;
 const runOf=id=>runs.find(r=>r.configuration_id===id),signal=id=>runOf(id)?.output?.risk?.signal;
 let [kind,title,advice]=VERDICTS[c.state]||['split',String(c.state||'Comparison').replaceAll('_',' ').toLowerCase(),''];
 const byCategory=String(c.procedure||'').startsWith('category-applicability');
 if(c.state==='UNANIMOUS')[title,advice]=byCategory?['All models agree on the category','Agreement is not approval. Groups are formed by category, so the readings can still differ in meaning; read each one against the context.']:['All models agree on the meaning and context',advice];
 const box=el('div','',host);box.className='cmp';box.dataset.state=c.state||'';
 const verdict=el('div','',box);verdict.className='cmpVerdict '+kind;verdict.setAttribute('role','note');
 el('strong',title,verdict);el('span',advice,verdict);
 el('small',usable.length+' of '+runs.length+' models gave a usable reading'+(failed.length?' · '+failed.length+' failed':'')+' · '+String(d.priority?.queue||'').toLowerCase()+' queue',verdict).className='meta';const rv=el('p','',verdict);rv.id='ratingVerdict';rv.className='ratingVerdict';rv.hidden=true;
 // Where they differ: category / who-negation-time between groups, and safety across all models.
 const majorSig=major?sig(groups.find(g=>g.id===major)?.models[0]):null,diffs=new Set();
 if(groups.length>1){const base=majorSig||sig(groups[0].models[0]);for(const g of groups)for(const x of signatureDiff(sig(g.models[0]),base))diffs.add(x.split(' (')[0])}
 const signals=[...new Set(usable.map(r=>r.output.risk.signal))];
 if(signals.length>1)diffs.add('safety');
 const flagged=usable.filter(r=>['flagged','uncertain'].includes(r.output.risk.signal));
 const line=el('p','',box);line.className='cmpDiff';
 el('b',groups.length>1||signals.length>1?'Where they differ: ':'Where they differ: ',line);
 const allWordings=new Set(groups.flatMap(g=>(g.hypotheses||[]).map(x=>(x.hypothesis.meaning||'').trim().toLowerCase())));
 line.append(document.createTextNode(diffs.size?[...diffs].join(' · '):!groups.length?'nothing to compare.':allWordings.size>1?'only in wording (same category, who, negation, time and safety). Compare the wording.':'nowhere. Same category, wording and safety; still check it against the context.'));
 if(flagged.length){const s=el('span',' Safety: '+flagged.map(r=>r.configuration_id+' '+r.output.risk.signal.replaceAll('_',' ')).join(', ')+'.',line);s.className='cmpSafety'}
 const grid=el('div','',box);grid.className='cmpGroups';
 const ordered=[...groups].sort((a,b)=>(b.id===major)-(a.id===major)||b.models.length-a.models.length);
 for(const g of ordered){
  const isMajor=g.id===major,role=c.state==='UNANIMOUS'?'all':major?(isMajor?'majority':'minority'):'competing';
  const card=el('div','',grid);card.className='cmpGroup '+role;card.dataset.group=g.id;
  const head=el('div','',card);head.className='cmpHead';
  el('span',{all:'All models',majority:'Majority',minority:'Minority · kept for review',competing:c.state==='TIED'?'Tied':'Group'}[role],head).className='cmpRole';
  el('span',g.models.length+' of '+usable.length,head).className='cmpCount';
  el('span',categoryLabel(sig(g.models[0])?.category||g.hypotheses?.[0]?.hypothesis?.category),card).className='chip';
  // Identical wordings are shown once with every model that gave them; different wordings get their own line.
  const wordings=new Map();
  for(const {model,hypothesis:h} of g.hypotheses||[]){const key=(h.meaning||'').trim().toLowerCase();if(!wordings.has(key))wordings.set(key,[]);wordings.get(key).push({model,h})}
  for(const items of wordings.values()){
   const {model,h}=items[0],names=items.map(x=>x.model);
   const item=el('div','',card);item.className='cmpReading';item.dataset.models=names.join(',');
   el('small',names.join(' · '),item).className='cmpModel';el('span',h.meaning||'No reading text',item).className='cmpMeaning';
   for(const x of items){const sgn=signal(x.model);if(sgn&&sgn!=='not_flagged')el('span',(items.length>1?x.model+': ':'')+sgn.replaceAll('_',' '),item).className='chip '+(sgn==='flagged'?'bad':'warn')}
   // The group cards summarise; rating and "Use this reading" live in one place, the table below.
   const go=el('button','Rate and use ↓',item);go.type='button';go.className='linkButton toRow';go.setAttribute('aria-label','Rate and use the reading from '+names.join(' and ')+' in the table below');
   go.onclick=()=>{const rows=names.map(n=>document.querySelector('.ratingRow[data-model="'+CSS.escape(n)+'"]')).filter(Boolean);if(!rows.length)return;rows[0].scrollIntoView({block:'center'});for(const r of rows){r.classList.remove('flash');void r.offsetWidth;r.classList.add('flash')}}}
  if(wordings.size>1)el('p','Same category, different wording: compare them.',card).className='cmpNote';
  if(major&&!isMajor){const diff=signatureDiff(sig(g.models[0]),majorSig);if(diff.length)el('p','Differs from the majority on '+diff.join(' · '),card).className='cmpNote warn'}}
 const grouped=new Set(groups.flatMap(g=>g.models));
 for(const r of usable.filter(r=>!grouped.has(r.configuration_id))){const card=el('div','',grid);card.className='cmpGroup abstained';const head=el('div','',card);head.className='cmpHead';el('span','No main reading',head).className='cmpRole';
  el('small',r.configuration_id,card).className='cmpModel';el('p','The model replied but did not commit to one reading, so it is not in any group. Its other readings are in the table below.',card).className='cmpNote'}
 for(const r of failed){const card=el('div','',grid);card.className='cmpGroup failed';const head=el('div','',card);head.className='cmpHead';el('span','No usable reading',head).className='cmpRole';
  el('small',r.configuration_id,card).className='cmpModel';el('p',r.failure_reason||String(r.status||'').toLowerCase(),card).className='cmpNote'}
 el('small',(byCategory?'Groups are formed by category and who / negation / time, not exact wording.':'Groups are formed by the full meaning frame (experience, cause, cultural reading) and context (who / negation / time); a broad category alone never groups readings.')+' Rate the models and see their full output in the table below.',box).className='muted'}
function renderModelSummary(d){
 const host=$('modelSummary');host.replaceChildren();const saved=d.adjudication?.guided_review?.model_ratings||{};
 const usable=d.models.filter(r=>r.output).length,c=d.comparison||{},groups=c.groups||[];
 renderComparison(host,d);el('h3','Each model in detail',host).className='cmpTableTitle';
 const wrap=el('div','',host);wrap.className='tableWrap';const table=el('table','',wrap);table.className='modelTable';
 const cols=el('colgroup','',table);for(const c of ['c-model','c-gloss','c-reading','c-safety','c-rate'])el('col','',cols).className=c;
 const head=el('tr','',el('thead','',table));for(const name of ['Model','Literal translation','Main reading','Safety','Your rating'])el('th',name,head).className=name==='Your rating'?'rateHead':'';
 const body=el('tbody','',table);
 for(const run of d.models){
  const id=run.configuration_id,row=el('tr','',body);row.dataset.model=id;
  const who=el('td','',row);el('span',id,who).className='modelName';el('span',Number(run.runtime_seconds||0).toFixed(0)+' seconds',who).className='meta';
  if(run.output)el('span',confidenceText(run.output.confidence_uncalibrated),who).className='meta confidence';
  if(!run.output){row.className='failed';const td=el('td','No usable reading. '+(run.failure_reason||plain(run.status)),row);td.colSpan=4;continue}
  row.className='ratingRow';
  const group=groups.find(g=>g.models.includes(id)),peers=(group?.models||[]).filter(m=>m!==id);
  el('span',peers.length?'Grouped with '+peers.join(', '):groups.length>1?'Not grouped with any other model':'',who).className=peers.length?'chip group':'meta';
  if(group&&c.majority_group===group.id)el('span','majority',who).className='chip group';
  else if(group&&c.majority_group&&groups.length>1){row.classList.add('dissent');el('span','dissent',who).className='chip warn'}
  const primary=run.output.hypotheses.find(x=>x.id===run.output.primary_hypothesis)||run.output.hypotheses[0];
  el('span',run.output.literal_gloss,el('td','',row)).className='gloss';
  const reading=el('td','',row);
  if(primary){el('div',primary.meaning,reading);el('span',categoryLabel(primary.category),reading).className='chip';
   const useButton=(h,parent)=>{const use=el('button','Use this reading',parent);use.type='button';use.className='useReading';use.onclick=()=>document.querySelector('#models details[data-model="'+CSS.escape(id)+'"] button[data-hid="'+CSS.escape(h.id)+'"]')?.click()};
   useButton(primary,reading);
   // Alternative readings open in place, laid out like the main reading. They are not extra votes.
   const others=run.output.hypotheses.filter(x=>x!==primary);
   if(others.length){const more=el('details','',reading);more.className='altReadings';el('summary','+'+others.length+' other reading'+(others.length>1?'s':'')+' from '+id,more);
    for(const h of others){const alt=el('div','',more);alt.className='altReading';el('small','Alternative reading · not an extra vote',alt).className='meta';el('div',h.meaning,alt);el('span',categoryLabel(h.category),alt).className='chip';useButton(h,alt)}}}
  const signal=run.output.risk.signal;el('span',signal.replaceAll('_',' '),el('td','',row)).className='chip'+(signal==='flagged'?' bad':signal==='uncertain'?' warn':'');
  const rate=el('td','',row);rate.className='rateCell';
  for(const [key,word] of [['literal','Translation'],['contextual','Interpretation']]){
   const group=el('div','',rate);group.className='rate';group.dataset.key=key;group.setAttribute('role','radiogroup');group.setAttribute('aria-label',id+' · '+word.toLowerCase()+' rating');
   el('span',word,group).className='rlabel';const seg=el('div','',group);seg.className='seg';
   for(const [value,label] of RATINGS){const l=el('label','',seg),input=el('input','',l);input.type='radio';input.name='rate-'+id+'-'+key;input.value=value;input.dataset.key=key;input.checked=saved[id]?.[key]===value;l.append(document.createTextNode(label))}
  }
  const clear=el('button','Clear rating',rate);clear.type='button';clear.className='linkButton clearRating';clear.onclick=()=>row.querySelectorAll('.rate input').forEach(i=>i.checked=false);
 }
 el('small','Rate each model’s main reading. Rate both parts or neither. A valid reply does not mean the translation is right. Ratings are your judgement on synthetic test cases and are saved with your meaning decision in step 5.',host).className='muted rateFoot';const rc=el('p','',host);rc.id='ratingCount';rc.className='meta';updateRatingVerdict();
}
// Live list of what still blocks saving the meaning decision; same rules as Save.
// Agreement is about the models; the reviewer's own ratings say which reading is right. Shown once two models are rated.
const RATE_WORD={correct:'correct',partly_correct:'partly correct',wrong:'wrong',cannot_assess:"can't tell"},RATE_SCORE={correct:2,partly_correct:1,wrong:0};
function updateRatingVerdict(){const host=$('ratingVerdict');if(!host)return;host.replaceChildren();
 const rated=[...document.querySelectorAll('.ratingRow')].map(row=>({row,id:row.dataset.model,l:ratingOf(row,'literal'),c:ratingOf(row,'contextual')})).filter(x=>x.l&&x.c);
 host.hidden=rated.length<2;if(host.hidden)return;
 // Translation and interpretation count equally (a reading built on a wrong translation cannot lead); interpretation breaks ties.
 const score=x=>x.c in RATE_SCORE?(RATE_SCORE[x.c]+(RATE_SCORE[x.l]??0))*10+RATE_SCORE[x.c]:-1,top=Math.max(...rated.map(score)),best=rated.filter(x=>score(x)===top);
 el('b','Your ratings: ',host);
 if(!['correct','partly_correct'].includes(best[0].c))host.append(document.createTextNode('no rated reading has a right interpretation. Write your own meaning in step 5.'));
 else if(best.length>1)host.append(document.createTextNode(best.map(x=>x.id).join(' and ')+' are rated equally. Choose from the context.'));
 else{const x=best[0];host.append(document.createTextNode(x.id+' is the strongest (translation '+RATE_WORD[x.l]+', interpretation '+RATE_WORD[x.c]+'). '));const b=el('button','Use '+x.id+'’s reading',host);b.type='button';b.className='useReading';b.onclick=()=>x.row.querySelector('.useReading')?.click()}
 for(const x of rated.filter(x=>x.l==='wrong'&&x.c==='correct'))el('small',x.id+': translation rated wrong but interpretation correct. Check this rating: a reading of a mistranslated sentence is rarely right.',host).className='term-warning'}
function updateChecklist(){updateRatingVerdict();const host=$('saveChecklist');if(!host||!dossier)return;const issues=collectIssues('complete_review');host.replaceChildren();host.classList.toggle('ready',!issues.length);
 const rows=document.querySelectorAll('.ratingRow'),rated=[...rows].filter(r=>ratingOf(r,'literal')&&ratingOf(r,'contextual')).length;
 el('strong',issues.length?issues.length+' thing'+(issues.length>1?'s':'')+' left before you can save':'Ready to save',host);
 if(issues.length){const ul=el('ul','',host);issues.slice(0,5).forEach(i=>el('li',i.text,ul));if(issues.length>5)el('li','…and '+(issues.length-5)+' more',ul)}
 if(rows.length)el('div','Model ratings: '+rated+' of '+rows.length+' rated (optional)',host).className='meta';
 const count=$('ratingCount');if(count)count.textContent=rows.length?rated+' of '+rows.length+' models rated. Ratings are kept when you move to another step and are saved with your meaning decision in step 5.':''}
for(const id of ['meaningStep','modelSummary'])for(const t of ['input','change'])$(id).addEventListener(t,()=>updateChecklist());
function modelRatings(){const out={};document.querySelectorAll('.ratingRow').forEach(row=>{const l=ratingOf(row,'literal'),c=ratingOf(row,'contextual');if(l&&c)out[row.dataset.model]={literal:l,contextual:c}});return out}
const TERM_FLAGS=/\b(kenya|kenyan|tanzania|tanzanian|swahili|kiswahili|sheng|nairobi|boss|meeting|news|work|job|culture|cultural|metaphor|metaphorical|expression|speaker|someone|person|people)\b/i;
function termWarning(terms){const odd=terms.filter(t=>TERM_FLAGS.test(t)||t.split(/\s+/).length>4||/\d/.test(t)),joined=terms.filter(t=>TERM_SEPARATORS.test(t));return (odd.length?'Check: '+odd.join(', ')+'. Places, people, events and descriptions often find nothing or unrelated concepts. Keep them if they are deliberate.':'')+(joined.length?(odd.length?' ':'')+'Each line is searched as one phrase, so a line listing several terms usually finds nothing. Put each term on its own line.':'')}
// Commas, semicolons, slashes and bars separate terms; "and"/"or" are left alone because some concept labels contain them.
const TERM_SEPARATORS=/[,;\/|]/;
function splitTerms(terms){return [...new Set(terms.flatMap(t=>t.split(TERM_SEPARATORS)).map(t=>t.trim()).filter(Boolean))]}
$('stepBack').onclick=()=>{const i=PANES.findIndex(p=>p[0]===currentPane);if(i>0)showStep(PANES[i-1][0])};
// On the last step, Next moves on to the next case awaiting review, or to adding a new expression.
let nextCase=null,nextCaseTask='';
async function prepareNextCase(){nextCase=null;const current=dossier?.source.utterance_id;try{const items=(await api('/api/queue')).items,at=items.findIndex(i=>i.id===current);const pending=[...items.slice(at+1),...items.slice(0,Math.max(at,0))].filter(i=>PENDING.includes(i.next_task)&&i.id!==current&&(!i.flag||i.flag==='active'));const next=pending.find(i=>i.priority==='PRIORITY')||pending[0];nextCase=next?.id||null;nextCaseTask=next?TASK_LABELS[next.next_task]:''}catch(e){}if(currentPane!==PANES.at(-1)[0]||showAll())return;$('stepNext').textContent=nextCase?'Next case: '+nextCase:'Add a new expression';stepNext2.textContent=nextCase?'Next case: '+nextCase+' · '+nextCaseTask.toLowerCase():'Add a new expression';$('stepNext').disabled=stepNext2.disabled=false}
$('stepNext').onclick=()=>{const i=PANES.findIndex(p=>p[0]===currentPane);if(i<PANES.length-1)return showStep(PANES[i+1][0]);if(nextCase)return load(nextCase);openIntake()};
stepBack2.onclick=()=>$('stepBack').click();stepNext2.onclick=()=>$('stepNext').click();
try{$('showAllSteps').checked=localStorage.getItem('farajaShowAllSteps')==='1'}catch(e){}
$('showAllSteps').onchange=()=>{try{localStorage.setItem('farajaShowAllSteps',$('showAllSteps').checked?'1':'0')}catch(e){}showStep(currentPane)};
$('saveCaseStatus').onclick=()=>{clearValidation();const reason=$('caseStatusReason').value.trim();if(!reason){showIssues([{target:$('caseStatusReason'),text:'Say why the case status is changing.'}]);return}save('flag_case',{status:$('caseStatus').value,reason})};

// Welcome page and top bar: mode banner and aggregate counts are public (no case content), help is static.
(async()=>{try{const r=await fetch('/api/about'),a=await r.json();const b=$('modeBanner');b.textContent=a.mode_label;b.dataset.kind=a.mode_kind;
 const stats=$('welcomeStats'),items=[[a.lexicon?.idioms,'idiom in the master lexicon','idioms in the master lexicon'],[a.expressions_reviewed,'expression reviewed in the app','expressions reviewed in the app'],[a.minority_reading_chosen,'review chose a minority reading','reviews chose a minority reading']].filter(x=>typeof x[0]==='number');
 stats.replaceChildren();for(const [n,one,many] of items){const box=el('div','',stats);el('dt',n.toLocaleString(),box);el('dd',n===1?one:many,box)}stats.hidden=!items.length}
 catch(e){$('modeBanner').textContent='Mode unknown';$('modeBanner').dataset.kind='unknown'}})();
$('helpButton').onclick=()=>$('helpDialog').showModal();$('helpClose').onclick=()=>$('helpDialog').close();
$('helpDialog').addEventListener('click',e=>{if(e.target===$('helpDialog'))$('helpDialog').close()});
$('glossarySearch').addEventListener('input',()=>{const words=$('glossarySearch').value.trim().toLocaleLowerCase();let shown=0;
 for(const dt of document.querySelectorAll('.glossary dt')){const dd=dt.nextElementSibling,hit=!words||(dt.textContent+' '+dd.textContent).toLocaleLowerCase().includes(words);dt.hidden=dd.hidden=!hit;shown+=hit}
 $('glossaryEmpty').hidden=!!shown});
// Case panel: hide for more room while reviewing; remembered in this browser.
function setCasesHidden(hide){document.body.classList.toggle('casesHidden',hide);$('toggleCases').setAttribute('aria-expanded',String(!hide));$('showCases').hidden=!hide;try{localStorage.setItem('farajaCasesHidden',hide?'1':'0')}catch(e){}}
$('toggleCases').onclick=()=>setCasesHidden(true);$('showCases').onclick=()=>{setCasesHidden(false);$('queueSearch').focus()};
try{if(localStorage.getItem('farajaCasesHidden')==='1')setCasesHidden(true)}catch(e){}

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
const src=readFileSync(new URL('../single-repo/static/production-metrics/app.js',import.meta.url),'utf8');
const part=(start,end)=>src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)));
const c=vm.createContext({});
vm.runInContext(`const state={traceFilter:'all'}; const esc=(v)=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'); const fmtDuration=(v)=>v+'ms'; const fmtDateTime=String;`+part('function slowTraceCandidates(doc)', 'function renderRequestTraces(doc)')+';globalThis.rows=traceRows;globalThis.html=traceHtml;globalThis.available=availableTraceCandidates;globalThis.perfetto=tracePerfettoEvents;globalThis.state=state;',c);
const incident={scope:'local',gateway:1000,user_event_ms:20,final_ms:990,tools:[{index:1,name:'bash',start_ms:100,duration_ms:500,success:false,summary:'超时',result_chars:10}],models:[{index:1,time_ms:99,input_tokens:30,cache_read_tokens:20,cache_miss_tokens:10}]};
test('native spans render actual model and nested phase intervals on their own root clock',()=>{
 const item={scope:'cloud',gateway:3000,native_trajectory:{duration_ms:2000,root_span_id:'a',spans:[
  {span_id:'b',parent_span_id:'a',kind:'phase',label:'输入准备',start_ms:100,duration_ms:200},
  {span_id:'c',parent_span_id:'b',kind:'model',label:'模型调用',start_ms:150,duration_ms:100},
  {span_id:'d',parent_span_id:'a',kind:'tool',label:'工具调用',start_ms:500,duration_ms:300}]}};
 c.state.traceFilter='all';const rows=c.rows(item);assert.equal(rows[0].duration,2000);assert.equal(rows[2].depth,2);
 const html=c.html(item);assert.match(html,/WorkSwarm 原生轨迹/);assert.match(html,/模型调用/);assert.match(html,/输入准备/);
 assert.match(html,/2000ms/);assert.doesNotMatch(html,/3000ms/);
 c.state.traceFilter='models';assert.match(c.html(item).split('class="trace-event-list"')[1],/模型调用/);
});
test('switches clocks and filters failed model spans by their original category',()=>{
 const item={scope:'cloud',gateway:4000,first_token:400,tool_events:[{name:'tool_search',start_ms:600,duration_ms:200,status:'ok'}],native_trajectory:{duration_ms:2000,root_span_id:'a',spans:[
  {span_id:'b',parent_span_id:'a',kind:'model',label:'模型调用',start_ms:100,duration_ms:200,error:true},
  {span_id:'c',parent_span_id:'a',kind:'tool',label:'工具调用',start_ms:500,duration_ms:300,error:true}]}};
 c.state.traceDisplay='native'; c.state.traceFilter='models'; let body=c.html(item).split('class="trace-event-list"')[1];
 assert.match(body,/模型调用/); assert.doesNotMatch(body,/工具调用/);
 c.state.traceFilter='tools'; body=c.html(item).split('class="trace-event-list"')[1];
 assert.match(body,/工具调用/); assert.doesNotMatch(body,/模型调用/);
 c.state.traceDisplay='events'; c.state.traceFilter='tools';const html=c.html(item);
 assert.match(html,/4000ms/); assert.match(html,/tool_search/); assert.equal(c.rows(item, 'events')[0].duration,4000);
 c.state.traceDisplay='native';
});
test('keeps valid native spans at a rounded root boundary',()=>{
 const item={scope:'cloud',native_trajectory:{duration_ms:1.000,root_span_id:'a',spans:[
  {span_id:'b',parent_span_id:'a',kind:'model',label:'模型调用',start_ms:0.334,duration_ms:0.667},
  {span_id:'c',parent_span_id:'a',kind:'tool',label:'工具调用',start_ms:0.5,duration_ms:0.6}]}};
 const rows=c.rows(item);assert.equal(rows.length,2);assert.ok(Math.abs(rows[1].duration-0.666)<1e-9);
});
test('retained native profile discloses its original collection time',()=>{
 const item={scope:'cloud',gateway:1000,native_trace_retained_from:'2026-11-11T10:00:00Z',native_trajectory:{duration_ms:900,root_span_id:'a',spans:[]}};
 c.state.traceDisplay='native';assert.match(c.html(item),/原生轨迹沿用 2026-11-11T10:00:00Z/);
});
test('archive profile identifies its source and unconfirmed consistency on the native clock',()=>{
 const item={scope:'cloud',gateway:1500,native_trace_source:'sfs_archive',native_trace_consistency:'unconfirmed',
  native_trace_observed_at:'2026-11-12T12:00:00Z',native_trace_retained_span_count:2,
  native_trajectory:{duration_ms:1000,root_span_id:'a',spans:[]}};
 c.state.traceDisplay='native';const html=c.html(item);
 assert.match(html,/原生跨度来自全量归档/);assert.match(html,/2026-11-12T12:00:00Z/);
 assert.match(html,/只读副本一致性未经写入端确认/);assert.match(html,/2 个历史保留跨度/);
 assert.match(html,/1000ms/);assert.doesNotMatch(html,/1500ms/);
 c.state.traceDisplay='events';assert.match(c.html(item),/1500ms/);c.state.traceDisplay='native';
});
test('records full history as intervals and point events without inferring model duration',()=>{
 const rows=c.rows(incident); assert.equal(rows.length,5); assert.equal(rows.filter(r=>r.kind==='error')[0].duration,500);
 const point=rows.find(r=>r.kind==='model-point');assert.equal(point.start,99);assert.equal(point.duration,0);assert.match(point.detail,/无法推算模型耗时/);
 assert.deepEqual(Array.from(rows,r=>r.start),[0,20,99,100,990]);
});
test('renders selectable timeline and filters tool and model events',()=>{
 c.state.traceFilter='all';let html=c.html(incident);assert.match(html,/执行轨迹/);assert.match(html,/data-trace-row/);assert.match(html,/模型用量记录/);assert.match(html,/bash/);
 c.state.traceFilter='tools';html=c.html(incident).split('class="trace-event-list"')[1];assert.doesNotMatch(html,/01 · 模型用量记录/);assert.match(html,/01 · bash/);
 c.state.traceFilter='models';html=c.html(incident).split('class="trace-event-list"')[1];assert.match(html,/01 · 模型用量记录/);assert.doesNotMatch(html,/01 · bash/);
});
test('rejects a tool event outside request and escapes event names',()=>{
 const rows=c.rows({...incident,tools:[{index:1,name:'bash',summary:'<unsafe>',start_ms:990,duration_ms:20}]});assert.equal(rows.some(r=>r.kind==='tool'),false);
 c.state.traceFilter='all';const html=c.html({...incident,tools:[{index:1,name:'bash',summary:'<unsafe>',start_ms:100,duration_ms:20}]});assert.match(html,/&lt;unsafe>/);assert.doesNotMatch(html,/<unsafe>/);
});

test('cloud candidates take priority and do not include model calls',()=>{
 const doc={days:[{date:'2026-11-10',anomaly:{latency:{slow_requests:[{request_id:'cloud-a',gateway:1000,first_token:100,answer_first:800,react:700}]},timeouts:{requests:[]}}}]};
 const local={scope:'local',request_id:'example',gateway:530619};
 const candidates=c.available(doc,local);
 assert.deepEqual(Array.from(candidates, r=>r.scope),['cloud','local']);
 c.state.traceFilter='tools'; const html=c.html(candidates[0]);
 assert.match(html,/至首个文本/);assert.match(html,/思考与工具阶段/);assert.match(html,/答案输出阶段/);
});

test('published production trace collection is rendered as cloud requests',()=>{
 const ctx=vm.createContext({});
 const a=src.indexOf('function slowTraceCandidates(doc)'), b=src.indexOf("$('request-traces').addEventListener('change'",a);
 const setup=`const state={rangeDays:1}; const nodes={'trace-picker':{},'trace-result':{}}; const $=(id)=>nodes[id]; const todayShanghai=()=> '2026-11-10'; const historyCompleteThrough=()=> '2026-11-09'; const cloudTraceScopedDays=(rows)=>rows.filter(r=>r.date==='2026-11-10'); const cloudTraceRangeLabel=()=> '2026-11-10'; const fmtCount=String; const fmtDateTime=String; const fmtDuration=(n)=>n+'ms'; const esc=String;`;
 vm.runInContext(setup+src.slice(a,b)+';globalThis.render=renderRequestTraces;globalThis.nodes=nodes;',ctx);
 const traces={schema:'digitalmate/cloud-traces@1',generated_at:'2026-11-10T12:00:00Z',read_log_count:2,binding_count:3,days:[{date:'2026-11-10',anomaly:{latency:{slow_requests:[{request_id:'digitalmate-test',gateway:1000}]},timeouts:{requests:[]}}}]};
 ctx.render({cloud_trace_collection:traces});
 assert.match(ctx.nodes['trace-picker'].innerHTML,/digitalmate-test/);
 assert.match(ctx.nodes['trace-picker'].innerHTML,/2 \/ 3/);
 assert.match(ctx.nodes['trace-result'].innerHTML,/执行轨迹/);
});


test('native read errors, unavailable records and conflicts are explained without exposing raw details',()=>{
 const item={scope:'cloud',gateway:1000,tool_events:[]};
 for (const [status,message] of [['read_error','原生轨迹数据库读取失败'],['unavailable','原生轨迹尚不可用'],['ambiguous','原生轨迹关联存在冲突']]) {
  assert.ok(c.html({...item,native_trace_state:status}).includes(message));
 }
 assert.doesNotMatch(c.html({...item,native_trace_state:'<private>'}), /<private>/);
});


test('lane overview does not align absent client or ADX timestamps to the native clock',()=>{
 const item={scope:'cloud',gateway:3000,native_trajectory:{duration_ms:2000,root_span_id:'a',spans:[
  {span_id:'b',parent_span_id:'a',kind:'phase',label:'输入准备',start_ms:0,duration_ms:200},
  {span_id:'c',parent_span_id:'b',kind:'model',label:'模型调用',start_ms:50,duration_ms:100},
  {span_id:'d',parent_span_id:'a',kind:'event',label:'记录点',start_ms:1000,duration_ms:0}]}};
 c.state.traceDisplay='native';c.state.traceFilter='all';
 const html=c.html(item);
 for(const label of ['端云请求总图','鸿蒙端侧','ADX Gateway · 建连','ADX Gateway · 转发','用户沙箱 · WorkSwarm','未采集','独立时间轴']) assert.ok(html.includes(label));
 assert.match(html,/class="trace-branch" open/);
 assert.match(html,/left:2\.500%;width:5\.000%/);
 assert.match(html,/trace-event trace-point/);
 assert.doesNotMatch(html,/3000ms/);
 assert.equal((html.split('用户沙箱 · WorkSwarm')[0].match(/class="trace-bar /g)||[]).length,0);
 assert.equal(c.rows(item)[2].parent_span_id,'b');
 c.state.traceFilter='models';
 const filtered=c.html(item).split('class="trace-event-list"')[1];
 assert.match(filtered,/模型调用/);
 assert.doesNotMatch(filtered,/输入准备/);
 c.state.traceFilter='all';
});

test('client and gateway evidence render on their own clocks',()=>{
 const item={scope:'cloud',gateway:12000,
  client_timeline:{first_bee_ms:12235,final_reply_ms:12400,frames_received:1,frames_expected:2,clock_error_ms:22},
  gateway_timeline:{connect_ms:50.847,note:'Gateway 仅开启建连观测，本次未采集消息帧。'},
  native_trajectory:{duration_ms:12000,root_span_id:'a',spans:[
   {span_id:'b',parent_span_id:'a',kind:'model',label:'正常轮模型调用',start_ms:1000,duration_ms:2367}]}};
 c.state.traceDisplay='native';c.state.traceFilter='all';
 const html=c.html(item);
 assert.match(html,/12\.235 s/);
 assert.match(html,/50\.847 ms/);
 assert.match(html,/已采结果帧 <b>1 \/ 2<\/b>/);
 assert.match(html,/已对齐至端侧请求发出/);
 assert.match(html,/Gateway 仅开启建连观测/);
 assert.match(html,/独立时间轴/);
 const events=c.perfetto(c.rows(item),'req-1');
 assert.equal(events[0].ph,'X');
 assert.equal(events[0].pid,1);
 assert.ok(events.every((event)=>Number.isFinite(event.ts)&&Number.isFinite(event.dur)));
});

test('views switch without losing the request evidence',()=>{
 const item={scope:'cloud',gateway:3000,native_trajectory:{duration_ms:2000,root_span_id:'a',spans:[
  {span_id:'b',parent_span_id:'a',kind:'model',label:'模型调用',start_ms:100,duration_ms:800},
  {span_id:'c',parent_span_id:'a',kind:'tool',label:'工具调用',start_ms:900,duration_ms:300}]}};
 c.state.traceDisplay='native';c.state.traceFilter='all';
 for (const view of ['waterfall','flame','hotspots','boundaries','coverage']) {
  c.state.traceView=view;
  const html=c.html(item);
  assert.match(html,new RegExp(`data-trace-view="${view}"`));
  assert.match(html,/端云请求总图/);
 }
 c.state.traceView='hotspots';
 assert.match(c.html(item),/模型调用/);
 c.state.traceView='boundaries';
 assert.match(c.html(item),/beebou_server_spans/);
 c.state.traceView='coverage';
 assert.match(c.html(item),/端侧校时误差上限/);
 c.state.traceView='overview';
});

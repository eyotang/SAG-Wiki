// @vitest-environment happy-dom
import {afterEach,expect,it,vi} from 'vitest';
import {mount,tick,unmount} from 'svelte';
import OnlineImport from '../src/components/OnlineImport.svelte';

const {api}=vi.hoisted(()=>({api:vi.fn()}));
vi.mock('../src/lib/api',()=>({api}));
vi.mock('../src/lib/web-connection',()=>({web:true,copyText:vi.fn()}));
vi.mock('@tauri-apps/plugin-dialog',()=>({open:vi.fn()}));
let mounted:ReturnType<typeof mount>|undefined;
afterEach(async()=>{if(mounted)await unmount(mounted);mounted=undefined;document.body.innerHTML='';vi.resetAllMocks();});

function button(text:string){return [...document.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()===text)!;}
function input(text:string){return [...document.querySelectorAll('label')].find(l=>l.textContent?.trim()===text)?.querySelector('input')!;}
async function fill(label:string,value:string){const field=input(label);field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));await tick();}

it.each(['feishu','lark'] as const)('configures %s in the browser with application credentials and no OAuth',async platform=>{
 api.mockImplementation(async(_command,{action})=>{
  if(action.action==='list')return {sources:[],documents:'/Documents'};
  if(action.action==='browse')return {items:[{id:'wiki:team',title:'Team wiki',expandable:false}],cursor:null};
  if(action.action==='save')return {...action.source,id:'saved'};
  throw new Error(`Unexpected action: ${action.action}`);
 });
 mounted=mount(OnlineImport,{target:document.body,props:{platform,onClose:vi.fn(),onImported:vi.fn(),onNotionZip:vi.fn()}});
 await vi.waitFor(()=>expect(input('App ID')).toBeDefined());
 expect(document.body.textContent).toContain('使用企业自建应用身份读取资料');
 expect(button('测试连接').disabled).toBe(true);
 await fill('App ID','application-id');
 await fill('App Secret','fixture-secret');
 expect(button('测试连接').disabled).toBe(false);
 button('测试连接').click();
 await vi.waitFor(()=>expect(input('Team wiki')).toBeDefined());
 expect(button('保存并导入').disabled).toBe(true);
 input('Team wiki').click();await tick();
 button('保存并导入').click();
 await vi.waitFor(()=>expect(api).toHaveBeenCalledWith('online_import',{action:expect.objectContaining({
  action:'save',secret:'fixture-secret',source:expect.objectContaining({resources:['wiki:team'],connection:expect.objectContaining({platform,app_id:'application-id',user_access:false})}),
 })}));
 expect(api.mock.calls.some(([,args])=>args?.action?.action==='account_login')).toBe(false);
});

it('requires a Drive folder and invalidates selection when application credentials change',async()=>{
 api.mockImplementation(async(_command,{action})=>action.action==='list'?{sources:[],documents:'/Documents'}:{items:[{id:'drive:folder',title:'Team folder',expandable:false}],cursor:null});
 mounted=mount(OnlineImport,{target:document.body,props:{platform:'feishu',onClose:vi.fn(),onImported:vi.fn(),onNotionZip:vi.fn()}});
 await vi.waitFor(()=>expect(input('App ID')).toBeDefined());
 const type=[...document.querySelectorAll('select')].find(s=>s.options[1]?.text==='云盘')!;
 type.value='drive';type.dispatchEvent(new Event('change',{bubbles:true}));await tick();
 await fill('App ID','application-id');await fill('App Secret','fixture-secret');
 expect(button('测试连接').disabled).toBe(true);
 await fill('云盘文件夹链接或标识','folder');
 button('测试连接').click();
 await vi.waitFor(()=>expect(input('Team folder')).toBeDefined());
 input('Team folder').click();await tick();
 expect(button('保存并导入').disabled).toBe(false);
 await fill('App ID','another-application');
 expect(input('Team folder')).toBeUndefined();
 expect(button('保存并导入').disabled).toBe(true);
});

it('reopens a saved application without exposing its secret',async()=>{
 const source={id:'saved',name:'Team',directory:'/Documents/team',connection:{platform:'feishu',app_id:'application-id',drive:false,user_access:false,address:''},resources:['wiki:team'],schedule:'manual',daily_time:'09:00',paused:false};
 api.mockImplementation(async()=>({sources:[{source,running:false}],documents:'/Documents'}));
 mounted=mount(OnlineImport,{target:document.body,props:{platform:'feishu',onClose:vi.fn(),onImported:vi.fn(),onNotionZip:vi.fn()}});
 await vi.waitFor(()=>expect(button('配置')).toBeDefined());
 button('配置').click();await tick();
 expect(input('App Secret').value).toBe('');
 expect(input('App Secret').placeholder).toBe('留空保留已有凭据');
 expect(button('测试连接').disabled).toBe(false);
});

it('selects an authorized wiki directory by link without requiring a space listing',async()=>{
 api.mockImplementation(async(_command,{action})=>{
  if(action.action==='list')return {sources:[],documents:'/Documents'};
  if(action.action==='browse')return {items:[{id:'wiki:space:allowed',title:'Authorized directory',expandable:true}],cursor:null};
  if(action.action==='save')return {...action.source,id:'saved'};
 });
 mounted=mount(OnlineImport,{target:document.body,props:{platform:'feishu',onClose:vi.fn(),onImported:vi.fn(),onNotionZip:vi.fn()}});
 await vi.waitFor(()=>expect(input('App ID')).toBeDefined());
 await fill('App ID','application-id');await fill('App Secret','fixture-secret');
 const link='https://team.feishu.cn/wiki/allowed';
 await fill('知识库子目录链接或标识（选填）',link);
 button('测试连接').click();
 await vi.waitFor(()=>expect(input('Authorized directory')).toBeDefined());
 expect(api).toHaveBeenCalledWith('online_import',{action:expect.objectContaining({action:'browse',connection:expect.objectContaining({address:link})})});
 input('Authorized directory').click();await tick();
 expect(button('保存并导入').disabled).toBe(false);
 await fill('知识库子目录链接或标识（选填）','https://team.feishu.cn/wiki/other');
 expect(input('Authorized directory')).toBeUndefined();
 expect(button('保存并导入').disabled).toBe(true);
});

it('refreshes running sync history and stops updating the page after returning',async()=>{
 vi.useFakeTimers();
 try{
  const source={id:'saved',name:'Team',directory:'/Documents/team',connection:{platform:'feishu',app_id:'application-id',drive:false,user_access:false,address:''},resources:['wiki:team'],schedule:'manual',daily_time:'09:00',paused:false};
  const report=(finished:number|null,imported:number)=>({started:100,finished,result:{status:finished?'success':'running',imported,updated:0,skipped:0,conflicts:0,failed:0,issues:[]}});
  let count=0;
  api.mockImplementation(async(_command,{action})=>{
   if(action.action==='list')return {sources:[{source,running:true,last:report(null,0)}],documents:'/Documents'};
   if(action.action==='history')return [report(++count===1?null:200,count===1?0:3)];
  });
  mounted=mount(OnlineImport,{target:document.body,props:{platform:'feishu',onClose:vi.fn(),onImported:vi.fn(),onNotionZip:vi.fn()}});
  await vi.waitFor(()=>expect(button('同步记录')).toBeDefined());
  button('同步记录').click();
  await vi.waitFor(()=>expect(document.body.textContent).toContain('新增 0'));
  await vi.advanceTimersByTimeAsync(1500);await tick();
  expect(document.body.textContent).toContain('新增 3');
  expect(document.body.textContent).toContain('同步完成');
  button('返回').click();await tick();
  const previous=count;
  await vi.advanceTimersByTimeAsync(1500);await tick();
  expect(count).toBe(previous);
  expect(document.body.textContent).not.toContain('新增 3');
 }finally{vi.useRealTimers();}
});

it('opts a GitLab connection into LAN access and retains the option when reopened',async()=>{
 const source={id:'saved',name:'Internal GitLab',directory:'/Documents/gitlab',connection:{platform:'gitlab',app_id:'',drive:false,user_access:false,address:'https://gitlab.example.net/group/project',allow_lan:true},resources:['gitlab:tree:main:'],schedule:'manual',daily_time:'09:00',paused:false};
 api.mockImplementation(async(_command,{action})=>{
  if(action.action==='list')return {sources:[],documents:'/Documents'};
  if(action.action==='browse')return {items:[{id:'gitlab:tree:main:',title:'main',expandable:true}],cursor:null};
  if(action.action==='save')return {...action.source,id:'saved'};
 });
 mounted=mount(OnlineImport,{target:document.body,props:{platform:'gitlab',onClose:vi.fn(),onImported:vi.fn(),onNotionZip:vi.fn()}});
 await vi.waitFor(()=>expect(input('GitLab 项目链接')).toBeDefined());
 const option=input('允许访问此 GitLab 域名的内网地址');
 expect(option).toBeDefined();expect(option.checked).toBe(false);
 await fill('GitLab 项目链接',source.connection.address);
 option.click();await tick();
 button('浏览分支').click();
 await vi.waitFor(()=>expect(input('main')).toBeDefined());
 expect(api).toHaveBeenCalledWith('online_import',{action:expect.objectContaining({action:'browse',connection:expect.objectContaining({allow_lan:true,address:source.connection.address})})});
 input('main').click();await tick();button('保存并导入').click();
 await vi.waitFor(()=>expect(api).toHaveBeenCalledWith('online_import',{action:expect.objectContaining({action:'save',source:expect.objectContaining({connection:expect.objectContaining({allow_lan:true})})})}));
 await unmount(mounted);mounted=undefined;document.body.innerHTML='';
 api.mockImplementation(async()=>({sources:[{source,running:false}],documents:'/Documents'}));
 mounted=mount(OnlineImport,{target:document.body,props:{platform:'gitlab',onClose:vi.fn(),onImported:vi.fn(),onNotionZip:vi.fn()}});
 await vi.waitFor(()=>expect(button('配置')).toBeDefined());button('配置').click();await tick();
 expect(input('允许访问此 GitLab 域名的内网地址').checked).toBe(true);
 input('允许访问此 GitLab 域名的内网地址').click();await tick();
 expect(button('保存').disabled).toBe(true);
});

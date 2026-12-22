// Isolated Python launcher. One JSON line per request/reply; notebook code travels on stdin, never through a shell.
export const bridge = String.raw`
import json, sys, time, os, queue
from jupyter_client import KernelManager
from jupyter_client.kernelspec import KernelSpecManager

km = client = pending = None
waiting = False

def available():
    return [k for k,v in KernelSpecManager().get_all_specs().items()
            if v['spec'].get('language','').lower() == 'python']

def close():
    global km, client, pending, waiting
    if client:
        client.stop_channels()
    if km and km.has_kernel:
        km.shutdown_kernel(now=True)
    km = client = pending = None
    waiting = False

def poll():
    global pending, waiting, count, failed, used, trimmed, messages
    deadline = time.monotonic()+0.5
    result = []
    while time.monotonic()<deadline:
        if debugging and client.stdin_channel.msg_ready():
            m = client.get_stdin_msg(timeout=1)
            if m['parent_header'].get('msg_id') == pending:
                waiting = True
                return dict(outputs=result,paused=True,count=count)
        try: m = client.get_iopub_msg(timeout=.03)
        except queue.Empty: continue
        if m['parent_header'].get('msg_id') != pending: continue
        t,c = m['msg_type'],m['content']
        if t=='status' and c['execution_state']=='idle':
            pending = None
            return dict(done=True,outputs=result,count=count,failed=failed)
        if t=='execute_input': count=c['execution_count']
        if t=='clear_output': result=[{'clear':True}]
        if t not in ('stream','error','display_data','execute_result'): continue
        if t=='error': failed=True
        if trimmed: continue
        item = {k:c[k] for k in ('name','text','data','metadata','execution_count','ename','evalue','traceback') if k in c}
        item['output_type']=t
        used += len(json.dumps(item))
        messages+=1
        if used>1800000 or messages>1000:
            trimmed=True
            result.append(dict(output_type='stream',name='stderr',text='Output truncated.'))
        else: result.append(item)
    if not km.is_alive(): raise RuntimeError('Kernel stopped')
    return dict(outputs=result,count=count)

def request(r):
    global km,client,pending,waiting,count,failed,debugging,used,trimmed,messages
    op=r['op']
    if op=='list': return dict(kernels=available())
    if op=='start':
        if r['kernel'] not in available(): raise ValueError('Unknown Python kernel')
        close()
        km=KernelManager(kernel_name=r['kernel'])
        folder=os.path.dirname(r['path'])
        if not os.path.isabs(folder) or not os.path.isdir(folder): raise ValueError('Notebook folder not on Pi server')
        km.start_kernel(cwd=folder,stdout=-3,stderr=-3)
        client=km.blocking_client()
        client.start_channels()
        client.wait_for_ready(timeout=20)
        return dict(ready=True)
    if not client: raise RuntimeError('Start kernel first')
    if op=='interrupt' and pending and not waiting:
        km.interrupt_kernel()
        return poll()
    if op=='debugCommand' and waiting:
        cmd=r['command']
        if cmd not in ('n','s','c','q','where','args','p locals().keys()') and not cmd.startswith(('p ','b ')): raise ValueError('Unknown debugger command')
        client.input(cmd)
        waiting=False
        return poll()
    if op=='poll' and pending and not waiting: return poll()
    if pending: raise RuntimeError('Kernel busy')
    code=r['code']
    if op in ('complete','inspect'):
        mid=getattr(client,op)(code,r['pos'])
        deadline=time.monotonic()+6
        while time.monotonic()<deadline:
            msg=client.get_shell_msg(timeout=6)
            if msg['parent_header'].get('msg_id')!=mid: continue
            c=msg['content']
            return dict(matches=c.get('matches',[])[:60],start=c.get('cursor_start'),end=c.get('cursor_end'),doc=c.get('data',{}).get('text/plain','')[:8000])
        raise TimeoutError('No completion reply')
    if op not in ('run','debug'): raise ValueError('Unknown operation')
    debugging=op=='debug'
    if debugging:
        code="import pdb as _pi_pdb, linecache as _pi_lines\n_pi_lines.cache['<cell>']=(0,None,"+repr(code.splitlines(True))+",'<cell>')\n_pi_pdb.Pdb(nosigint=True,readrc=False).run(compile("+repr(code)+",'<cell>','exec'),globals(),globals())"
    count=None
    failed=trimmed=False
    used=messages=0
    while client.shell_channel.msg_ready(): client.get_shell_msg(timeout=1)
    pending=client.execute(code,allow_stdin=debugging,stop_on_error=True)
    return poll()

try:
    for line in sys.stdin:
        try: answer=request(json.loads(line))
        except Exception as e: answer={'error':str(e) or type(e).__name__}
        print(json.dumps(answer,default=str),flush=True)
finally: close()
`;

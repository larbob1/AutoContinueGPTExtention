import asyncio, json, zipfile, sys, os
from pathlib import Path
from playwright.async_api import async_playwright
XPI=Path(sys.argv[1])
with zipfile.ZipFile(XPI) as z:
    assert z.testzip() is None
    LOOP=z.read('loop.js').decode(); HTML=z.read('popup.html').decode(); POPUP=z.read('popup.js').decode()
HTML=HTML.replace('<script src="popup.js"></script>','')
FIXTURE='''<main><section id="replies"></section><section id="composer">EDITOR<button data-testid="send-button" disabled>Send</button></section></main>
<script>
window.sent=[];window.completed=[];const editor=document.querySelector('#prompt-textarea'),button=document.querySelector('button'),replies=document.querySelector('#replies');
let busy=false;const fixtureDraft=()=>editor.tagName==='TEXTAREA'?editor.value:editor.innerText;
editor.addEventListener('input',()=>{button.disabled=busy||!fixtureDraft().trim()});
button.addEventListener('click',()=>{if(busy||!fixtureDraft().trim())return;window.sent.push(fixtureDraft());busy=true;if(editor.tagName==='TEXTAREA')editor.value='';else editor.textContent='';button.dataset.testid='stop-button';button.textContent='Stop';button.disabled=false;setTimeout(()=>{const a=document.createElement('div');a.dataset.messageAuthorRole='assistant';a.textContent='Synthetic answer '+window.sent.length;replies.append(a);window.completed.push(window.sent.length);busy=false;button.dataset.testid='send-button';button.textContent='Send';button.disabled=true},650)});
window.backgroundCalls=[];window.browser={runtime:{onMessage:{addListener(fn){window.receive=fn}},sendMessage(message){window.backgroundCalls.push(message.type);return Promise.reject(Error("Recovery worker unavailable"))}}};
</script>'''
async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium'),headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
        ctx=await browser.new_context(); pages={}; disk={}; tokens={i:f"offline-fixture-{i}" for i in range(3)}
        async def popup(id):
            ui=await ctx.new_page()
            ui.on("pageerror",lambda e: print("POPUP ERROR",str(e),flush=True))
            async def send(tab,msg):
                try: return await pages[tab].evaluate('(msg)=>window.receive(msg)',msg)
                except Exception as e: print("RPC ERROR",tab,str(e),flush=True);raise
            async def get(keys): return {k:disk[k] for k in ([keys] if isinstance(keys,str) else keys) if k in disk}
            async def set_(values): disk.update(values)
            async def get_token(tab,key): return tokens.get(tab)
            async def set_token(tab,key,value): tokens[tab]=value
            for name,fn in [('rpc',send),('getDisk',get),('setDisk',set_),('getToken',get_token),('setToken',set_token)]: await ui.expose_function(name,fn)
            await ui.set_content(HTML)
            await ui.evaluate('''id=>{window.browser={tabs:{query:async()=>[{id}],sendMessage:(tab,msg)=>rpc(tab,msg)},sessions:{getTabValue:getToken,setTabValue:setToken},storage:{local:{get:getDisk,set:setDisk}}};}''',id)
            await ui.add_script_tag(content=POPUP)
            await asyncio.sleep(.4)
            print("popup status",id,await ui.locator("#status").inner_text(),await ui.locator("#notice").inner_text(),flush=True)
            await ui.wait_for_function("document.querySelector('#status').textContent==='Stopped' || document.querySelector('#status').textContent.includes('Waiting') || document.querySelector('#status').textContent.includes('Sending')",timeout=4000)
            return ui
        for i in range(3):
            page=await ctx.new_page();pages[i]=page
            page.on("pageerror",lambda e:print("COMPOSER ERROR",str(e),flush=True))
            editor='<textarea id="prompt-textarea"></textarea>' if i==1 else '<div id="prompt-textarea" contenteditable="true" style="min-height:40px;border:1px solid black"></div>'
            await page.set_content(FIXTURE.replace("EDITOR",editor));await page.add_script_tag(content=LOOP)
            ui=await popup(i)
            for name,value in [('name',f'Project {i}'),('initial',f'Starter {i}'),('repeat',f'Repeat {i}')]:
                await ui.locator('#'+name).fill('');await ui.locator('#'+name).press_sequentially(value)
                assert await ui.locator('#'+name).input_value()==value
            assert not await ui.locator('#rollover').is_checked()
            if i!=1: await ui.locator('#rollover').check()
            await ui.locator('#start').click();await ui.wait_for_function("document.querySelector('#start').disabled")
            await ui.wait_for_function("document.querySelector('#status').textContent!=='Stopped'")
            await asyncio.sleep(.15);await ui.close()
        await pages[2].bring_to_front()
        await asyncio.gather(*(page.wait_for_function('window.sent.length>=3',timeout=30000,polling=250) for page in pages.values()))
        first={i:await page.evaluate('window.sent.slice()') for i,page in pages.items()}
        for i,seq in first.items(): assert seq[0]==f'Starter {i}' and all(s==f'Repeat {i}' for s in seq[1:]),(i,seq)
        print('PASS: three independent conversation pages, both editor types, three or more sends each; popups closed',first,flush=True)
        ui=await popup(0)
        await ui.wait_for_function("document.querySelector('#initial').value==='Starter 0' && document.querySelector('#repeat').value==='Repeat 0'")
        assert await ui.locator('#rollover').is_checked()
        await ui.locator('#stop').click();await ui.wait_for_function("document.querySelector('#status').textContent==='Stopped'")
        before={i:await page.evaluate('window.sent.length') for i,page in pages.items()}
        await ui.close();await pages[2].bring_to_front()
        await asyncio.gather(*(pages[i].wait_for_function(f'window.sent.length>{before[i]}',timeout=20000,polling=250) for i in (1,2)))
        assert await pages[0].evaluate('window.sent.length')==before[0]
        print('PASS: reopened popup restored tab-specific settings; Stop isolated to tab 0',flush=True)
        # Test a service limit on the final active page; no submission is attempted on it afterward.
        for i in (1,2):
            await pages[i].evaluate("()=>{let e=document.createElement('div');e.setAttribute('role','alert');e.textContent='Usage limit reached';document.body.append(e);const full=document.createElement('div');full.setAttribute('role','alert');full.textContent='This conversation has reached its maximum length';document.body.append(full)}")
        for i in (1,2): await pages[i].wait_for_function("window.receive({type:'status'}).then(s=>!s.running&&s.status.includes('Usage limit'))",polling=250)
        limited={i:await page.evaluate('window.sent.length') for i,page in pages.items()}
        await asyncio.sleep(3)
        for i,page in pages.items(): assert await page.evaluate('window.sent.length')==limited[i]
        for page in pages.values(): assert await page.evaluate('window.backgroundCalls.length')==0
        assert len([k for k in disk if k.startswith('autocontinue:v1:tab:')])==3
        print('PASS: usage-limit priority despite simultaneous length-limit alert, no calls to unavailable recovery worker, three isolated settings records',flush=True)
        print(json.dumps({'sent':{i:await page.evaluate('window.sent') for i,page in pages.items()},'saved_tab_settings':len([k for k in disk if k.startswith('autocontinue:v1:tab:')]),'transport':'simulated','browser':'Chromium','live_service':False},indent=2))
        await browser.close()
asyncio.run(main())

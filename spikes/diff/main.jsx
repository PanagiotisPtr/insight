import React,{useRef,useEffect,useMemo} from 'react';import {createRoot} from 'react-dom/client';
import {CodeView,WorkerPoolContextProvider} from '@pierre/diffs/react';import {processFile} from '@pierre/diffs';
const N=+(new URLSearchParams(location.search).get('n')||100000);
const src=['  const base = 1_000 * 2 ** (attempt - 1);','  await queue.schedule(delivery, { after: wait });',"  if (!delivery) throw new NotFound(id);",'  // Replays a delivery by hand from the queue.'];
let out=[`diff --git a/src/big.ts b/src/big.ts`,`--- a/src/big.ts`,`+++ b/src/big.ts`,`@@ -1,${N/2} +1,${N/2} @@`];
for(let i=0;i<N/2;i+=5){for(let k=0;k<5;k++)out.push('-'+src[(i+k)%4]+i);for(let k=0;k<5;k++)out.push('+'+src[(i+k)%4]+' '+(i+k));}
const patch=out.join('\n')+'\n';
function App(){const ref=useRef();const items=useMemo(()=>{performance.mark('p0');const fileDiff=processFile(patch,{cacheKey:'big',isGitDiff:true});performance.mark('p1');window.parseMs=performance.measure('p','p0','p1').duration;
return [{id:'big',type:'diff',fileDiff,annotations:[20,60,400,900].map(n=>({side:'additions',lineNumber:n,metadata:{n}}))}]},[]);
useEffect(()=>{window.cv=ref.current;const t=()=>{const s=document.querySelector('diffs-container')?.shadowRoot;if(s?.querySelector('[data-line]')){window.firstCode=performance.now()}else requestAnimationFrame(t)};t()},[]);
return <CodeView ref={ref} items={items} style={{height:'100%',overflow:'auto'}} className="cv" options={{theme:'pierre-dark',themeType:'dark',diffStyle:'unified',disableFileHeader:true,useTokenTransformer:true,onTokenEnter:e=>{window.tok=e.tokenText},searchOptions:{scrollBehavior:'smooth'},onSearchStateChange:s=>{window.ss=s}}} renderSearchPanel={()=>null} renderAnnotation={a=><div style={{padding:12,color:'#fff'}}>Thread at {a.metadata.n}<br/>reply<br/>reply</div>}/>}
createRoot(document.getElementById('root')).render(<WorkerPoolContextProvider poolOptions={{workerFactory:()=>new Worker(new URL('@pierre/diffs/worker/worker.js',import.meta.url),{type:'module'})}} highlighterOptions={{theme:'pierre-dark',langs:['typescript'],useTokenTransformer:true}}><App/></WorkerPoolContextProvider>);

/** Invalidate immediately on input/close, including before the next debounce fires. */
export function latestSearch() {
 let sequence=0;let controller:AbortController|undefined;
 const cancel=()=>{sequence++;controller?.abort();};
 return {cancel,async run<T>(fetcher:(signal:AbortSignal)=>Promise<T>,apply:(data:T)=>void,fail:()=>void){
  cancel();const current=sequence;controller=new AbortController();
  try{const data=await fetcher(controller.signal);if(current===sequence)apply(data);}
  catch{if(current===sequence)fail();}
 }};
}

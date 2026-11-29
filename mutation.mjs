// Shared by Simple and Debug views so recognition waits while any corpus change is in flight.
const target=new EventTarget();let count=0;
export function beginMutation(){
  count++;target.dispatchEvent(new Event('change'));let done=false;
  return ()=>{if(done)return;done=true;count--;target.dispatchEvent(new Event('change'));};
}
export const isMutating=()=>count>0;
export function onMutationChange(listener){const handler=()=>listener(count>0);target.addEventListener('change',handler);return ()=>target.removeEventListener('change',handler);}

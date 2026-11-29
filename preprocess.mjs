export function normalizeSpectrogram(input) {
  if (!(input instanceof Float32Array) || input.length !== 21504 || !input.every(Number.isFinite)) throw new Error('Expected finite 1x42x512 native model-domain input');
  let sum=0;
  for(const value of input)sum=Math.fround(sum+value);
  const mean=Math.fround(sum/21504);
  let varianceSum=0;
  for(const value of input){const delta=Math.fround(value-mean);varianceSum=Math.fround(varianceSum+Math.fround(delta*delta));}
  const variance=Math.fround(varianceSum/21504);
  const denominator=Math.fround(Math.sqrt(Math.fround(variance+Math.fround(1e-8))));
  const inverseStd=Math.fround(1/denominator);
  const bias=Math.fround(-mean*inverseStd);
  const output=Float32Array.from(input,value=>Math.fround(Math.fround(value*inverseStd)+bias));
  return {mean,variance,inverseStd,bias,output};
}

export function periodicBinary(left,right,operation){
  if(!(left instanceof Float32Array)||!(right instanceof Float32Array)||!right.length||left.length%right.length||!left.every(Number.isFinite)||!right.every(Number.isFinite))throw new Error('Expected finite tiled native operands');
  if(!['squareDifference','multiply','add'].includes(operation))throw new Error('Unsupported recovered operation');
  return Float32Array.from(left,(value,i)=>{
    const rhs=right[i%right.length];
    if(operation==='multiply')return Math.fround(value*rhs);
    if(operation==='add')return Math.fround(value+rhs);
    const delta=Math.fround(value-rhs);return Math.fround(delta*delta);
  });
}

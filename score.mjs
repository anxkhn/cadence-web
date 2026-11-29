const f=Math.fround;
export function softplus32(value){const x=f(value);return f(Math.max(x,0)+f(Math.log1p(f(Math.exp(-Math.abs(x))))));}
export function inverseSoftplus32(value){const x=f(value);if(x<0||Number.isNaN(x))throw new Error('Inverse softplus requires a nonnegative value');return f(x+f(Math.log(-f(Math.expm1(-x)))));}
export function sequenceScore(distances,{bias,scale,weights,metrics}){
  if(distances.length!==weights.length||distances.length!==metrics.length||!Number.isFinite(bias)||!Number.isFinite(scale))throw new Error('Invalid sequence scorer state');
  if(!distances.length)return -Infinity;
  let sum=0;
  for(let i=0;i<distances.length;i++){
    if(Number.isNaN(distances[i])||distances[i]===-Infinity||!Number.isFinite(weights[i])||weights[i]<0||!Number.isFinite(metrics[i]))throw new Error('Invalid sequence scorer value');
    const x=f(f(metrics[i])-f(f(distances[i])*f(scale)));
    sum=f(sum+f(f(weights[i])*softplus32(x)));
  }
  return f(f(bias)+inverseSoftplus32(sum));
}
export function queryWeights(embeddings,config){
  if(!embeddings.length||embeddings.length>60||embeddings.some(e=>e.length!==96||!e.every(Number.isFinite)))throw new Error('Expected bounded 96-D query embeddings');
  return Float32Array.from(embeddings,(left,i)=>{
    let sum=1;
    for(let j=0;j<embeddings.length;j++)if(i!==j){
      let distance=0;
      for(let k=0;k<96;k++){const delta=f(left[k]-embeddings[j][k]);distance=f(distance+f(delta*delta));}
      const x=f(f(config.redundancyOffset)-f(f(config.redundancySlope)*distance));
      const probability=f(1/f(1+f(Math.exp(-x))));
      sum=f(sum+probability);
    }
    return f(1/sum);
  });
}
export function densityMetric(minimum,kth,population,config){
  if(!Number.isFinite(minimum)||!Number.isFinite(kth)||kth<minimum||population<=0||!Number.isFinite(population))throw new Error('Invalid density bracket');
  const factor=f(Math.pow(f(f(config.densityFraction)*f(population)/(config.neighbors+1)),f(1/f(config.densityExponent))));
  const density=f(f(minimum)+f(f(kth-minimum)*factor));
  return {density,metric:f(f(config.densityOffset)+f(f(config.densitySlope)*density))};
}
export function scorerBias(weights,population,config){
  if(!weights.length||population<=0||!Number.isFinite(population))throw new Error('Invalid bias inputs');
  let weightSum=0;for(const weight of weights){if(!Number.isFinite(weight)||weight<0)throw new Error('Invalid query weight');weightSum=f(weightSum+f(weight));}
  const c=softplus32(config.biasCurve);
  const ratio=f(f(Math.expm1(-f(c*weightSum)))/f(Math.expm1(-c)));
  const correction=f(f(Math.log(ratio))+f(f(weightSum-1)*c));
  return f(f(f(config.biasOffset)-f(Math.log(f(population))))-correction);
}
export function parseNativeJson(text){
  return JSON.parse(text.replace(/"(?:\\.|[^"\\])*"|-?Infinity/g,match=>match[0]==='"'?match:match[0]==='-'?'-1e999':'1e999'));
}

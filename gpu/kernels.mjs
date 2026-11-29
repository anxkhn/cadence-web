// Independent NHWC kernels. Weights are supplied at runtime, never embedded here.
const bindings = `
struct Params {
  n:u32, c:u32, groups:u32, w:u32, gamma:u32, beta:u32,
  ih:u32, iw:u32, oh:u32, ow:u32, kh:u32, kw:u32,
  sh:u32, sw:u32, pt:u32, pl:u32,
}
@group(0) @binding(0) var<storage,read> x:array<f32>;
@group(0) @binding(1) var<storage,read> weights:array<f32>;
@group(0) @binding(2) var<storage,read_write> y:array<f32>;
@group(0) @binding(3) var<storage,read_write> stats:array<vec2f>;
@group(0) @binding(4) var<uniform> p:Params;
`;

export const shaders = {
  conv: bindings + `
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u) {
  let o=id.x; if(o>=p.n){return;}
  let co=o%p.c; let ox=(o/p.c)%p.ow; let oy=o/(p.c*p.ow);
  let ci=p.groups; var sum=0.0;
  for(var ky=0u;ky<p.kh;ky++) {
    let iy=i32(oy*p.sh+ky)-i32(p.pt);
    if(iy<0 || iy>=i32(p.ih)){continue;}
    for(var kx=0u;kx<p.kw;kx++) {
      let ix=i32(ox*p.sw+kx)-i32(p.pl);
      if(ix<0 || ix>=i32(p.iw)){continue;}
      for(var ch=0u;ch<ci;ch++) {
        let a=x[(u32(iy)*p.iw+u32(ix))*ci+ch];
        let b=weights[p.w+((ky*p.kw+kx)*ci+ch)*p.c+co];
        sum=sum+a*b;
      }
    }
  }
  y[o]=sum;
}`,
  statistics: bindings + `
var<workgroup> sums:array<f32,256>;
@compute @workgroup_size(256)
fn main(@builtin(local_invocation_index) lane:u32,@builtin(workgroup_id) gid:vec3u) {
  let group=gid.x; let width=p.c/p.groups; let count=p.n/p.groups;
  var sum=0.0;
  for(var j=lane;j<count;j+=256u) {
    sum+=x[(j/width)*p.c+group*width+j%width];
  }
  sums[lane]=sum; workgroupBarrier();
  for(var stride=128u;stride>0u;stride/=2u) {
    if(lane<stride){sums[lane]+=sums[lane+stride];} workgroupBarrier();
  }
  let mean=sums[0]/f32(count); workgroupBarrier();
  sum=0.0;
  for(var j=lane;j<count;j+=256u) {
    let d=x[(j/width)*p.c+group*width+j%width]-mean; sum+=d*d;
  }
  sums[lane]=sum; workgroupBarrier();
  for(var stride=128u;stride>0u;stride/=2u) {
    if(lane<stride){sums[lane]+=sums[lane+stride];} workgroupBarrier();
  }
  if(lane==0u) {
    let epsilon=select(0.1,0.0,p.groups==1u);
    stats[group]=vec2f(mean,inverseSqrt(sums[0]/f32(count)+epsilon));
  }
}`,
  normalize: bindings + `
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u) {
  let i=id.x; if(i>=p.n){return;}
  let channel=i%p.c; let st=stats[channel/(p.c/p.groups)];
  if(p.groups==1u){ y[i]=(x[i]-st.x)*st.y; return; }
  let scale=st.y*weights[p.gamma+channel];
  let v=x[i]*scale+(weights[p.beta+channel]-st.x*scale);
  y[i]=select(exp(v)-1.0,v,v>0.0);
}`,
  dense: bindings + `
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u) {
  let i=id.x; if(i>=1536u){return;}
  let branch=i/16u; let j=i%16u; var sum=0.0;
  // Raw 12288 values viewed as [128][96], not a transpose of NHWC.
  for(var c=0u;c<128u;c++) {
    sum+=x[c*96u+branch]*weights[p.w+(c*96u+branch)*16u+j];
  }
  y[i]=sum;
}`,
  head: bindings + `
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u) {
  let i=id.x; if(i>=96u){return;}
  var sum=weights[p.beta+i];
  // Raw [16][96] interpretation of the [96][16] dense output.
  for(var g=0u;g<16u;g++){sum+=x[g*96u+i]*weights[p.w+g*96u+i];}
  y[i]=sum;
}`,
  l2: bindings + `
var<workgroup> sums:array<f32,128>;
@compute @workgroup_size(128)
fn main(@builtin(local_invocation_index) lane:u32) {
  var v=0.0; if(lane<96u){v=x[lane];}
  sums[lane]=v*v; workgroupBarrier();
  for(var stride=64u;stride>0u;stride/=2u) {
    if(lane<stride){sums[lane]+=sums[lane+stride];} workgroupBarrier();
  }
  if(lane<96u){y[lane]=v*inverseSqrt(sums[0]);}
}`,
};

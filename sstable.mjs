import { varint, fields, metadata } from './proto.mjs';

const MAX_BLOCK = 64 * 1024 * 1024;
const MAGIC = 0xdb4775248b80fb57n;

export function compareKeys(left,right){
  for(let i=0;i<Math.min(left.length,right.length);i++)if(left[i]!==right[i])return left[i]-right[i];
  return left.length-right.length;
}

export function crc32c(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0x82f63b78 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function snappy(bytes, maxBytes = MAX_BLOCK) {
  const [length, start] = varint(bytes);
  if (length > maxBytes) throw new Error('Snappy output exceeds block budget');
  const out = new Uint8Array(length);
  let input = start, output = 0;
  while (input < bytes.length) {
    const tag = bytes[input++], kind = tag & 3;
    let count, offset;
    if (kind === 0) {
      count = tag >>> 2;
      if (count < 60) count++;
      else {
        const width = count - 59;
        if (input + width > bytes.length) throw new Error('Truncated Snappy literal length');
        count = 0;
        for (let i = 0; i < width; i++) count += bytes[input++] * 2 ** (8 * i);
        count++;
      }
      if (count > bytes.length - input || count > length - output) throw new Error('Truncated Snappy literal');
      out.set(bytes.subarray(input, input + count), output);
      input += count; output += count;
    } else {
      const width = kind === 1 ? 1 : kind === 2 ? 2 : 4;
      if (input + width > bytes.length) throw new Error('Truncated Snappy copy');
      count = kind === 1 ? 4 + ((tag >>> 2) & 7) : 1 + (tag >>> 2);
      offset = kind === 1 ? (tag & 0xe0) * 8 : 0;
      for (let i = 0; i < width; i++) offset += bytes[input++] * 2 ** (8 * i);
      if (!offset || offset > output || count > length - output) throw new Error('Invalid Snappy copy');
      for (let i = 0; i < count; i++) { out[output] = out[output - offset]; output++; }
    }
  }
  if (output !== length) throw new Error('Snappy output length mismatch');
  return out;
}

export function* entries(bytes) {
  if (bytes.length < 4) throw new Error('Truncated SSTable block');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const restarts = view.getUint32(bytes.length - 4, true);
  if (!restarts || restarts > (bytes.length - 4) / 4) throw new Error('Invalid restart array');
  const end = bytes.length - 4 - restarts * 4;
  let previous = new Uint8Array(), pos = 0, lastRestart = -1;
  const boundaries = new Set();
  while (pos < end) {
    boundaries.add(pos);
    let shared, unshared, length;
    [shared, pos] = varint(bytes, pos);
    [unshared, pos] = varint(bytes, pos);
    [length, pos] = varint(bytes, pos);
    if (shared > previous.length || unshared + length > end - pos) throw new Error('Invalid SSTable entry');
    const key = new Uint8Array(shared + unshared);
    key.set(previous.subarray(0, shared)); key.set(bytes.subarray(pos, pos + unshared), shared);
    pos += unshared;
    const value = bytes.subarray(pos, pos + length); pos += length;
    previous = key;
    yield { key, value };
  }
  if (pos !== end) throw new Error('Entry crosses restart array');
  for (let i = 0; i < restarts; i++) {
    const restart = view.getUint32(end + i * 4, true);
    if ((end && !boundaries.has(restart)) || (!end && restart !== 0) || restart <= lastRestart) throw new Error('Invalid restart offset');
    if (end && bytes[restart] !== 0) throw new Error('Restart has shared key');
    lastRestart = restart;
  }
}

function handle(bytes, pos = 0) {
  let offset, size;
  [offset, pos] = varint(bytes, pos); [size, pos] = varint(bytes, pos);
  return { offset, size, pos };
}

export class SSTable {
  constructor(blob) {
    if (!Number.isSafeInteger(blob.size) || blob.size < 48) throw new Error('SSTable too short');
    this.blob = blob;
    this.largestCompressedBlock = 0;
    this.largestDecodedBlock = 0;
    this.blockCache = new Map();
  }
  async block({offset, size}) {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || size > MAX_BLOCK || offset < 0 || size < 0 || offset + size + 5 > this.blob.size - 48) throw new Error('SSTable block outside file/budget');
    const raw = new Uint8Array(await this.blob.slice(offset, offset + size + 5).arrayBuffer());
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const crc = crc32c(raw.subarray(0, size + 1));
    const masked = (((crc >>> 15) | (crc << 17)) + 0xa282ead8) >>> 0;
    if (masked !== view.getUint32(size + 1, true)) throw new Error('SSTable CRC32C mismatch');
    let decoded;
    if (raw[size] === 0) decoded = raw.subarray(0, size);
    else if (raw[size] === 1) decoded = snappy(raw.subarray(0, size));
    else throw new Error(`Unsupported SSTable compression ${raw[size]}`);
    this.largestCompressedBlock = Math.max(this.largestCompressedBlock, size);
    this.largestDecodedBlock = Math.max(this.largestDecodedBlock, decoded.length);
    return decoded;
  }
  async index() {
    if(this.indexEntries)return this.indexEntries;
    const footer = new Uint8Array(await this.blob.slice(-48).arrayBuffer());
    if (new DataView(footer.buffer).getBigUint64(40, true) !== MAGIC) throw new Error('Invalid SSTable magic');
    const meta = handle(footer), index = handle(footer, meta.pos);
    if (index.pos > 40) throw new Error('Footer handles overflow');
    this.metaindexOffset=meta.offset;
    const result=[];
    for (const {key,value} of entries(await this.block(index))) {
      const data = handle(value);
      if (data.pos !== value.length) throw new Error('Invalid block handle length');
      if(result.length&&compareKeys(result.at(-1).key,key)>=0)throw new Error('Unsorted SSTable index');
      result.push({key,handle:data});
    }
    this.indexEntries=result;
    return result;
  }
  async *scan() {
    for(const item of await this.index())yield* entries(await this.block(item.handle));
  }
  async approximateOffset(key){
    const index=await this.index();let low=0,high=index.length;
    while(low<high){const middle=(low+high)>>>1;if(compareKeys(index[middle].key,key)<0)low=middle+1;else high=middle;}
    return low<index.length?index[low].handle.offset:this.metaindexOffset;
  }
  async referenceSpan(){
    return Math.max(0,await this.approximateOffset(Uint8Array.of(83))-await this.approximateOffset(Uint8Array.of(82)));
  }
  async lookup(key){
    const index=await this.index();let low=0,high=index.length;
    while(low<high){const middle=(low+high)>>>1;if(compareKeys(index[middle].key,key)<0)low=middle+1;else high=middle;}
    if(low===index.length)return null;
    const handle=index[low].handle;
    let block=this.blockCache.get(handle.offset);
    if(!block){block=[...entries(await this.block(handle))];this.blockCache.set(handle.offset,block);if(this.blockCache.size>2)this.blockCache.delete(this.blockCache.keys().next().value);}
    for(const entry of block){const comparison=compareKeys(entry.key,key);if(!comparison)return entry.value.slice();if(comparison>0)break;}
    return null;
  }
  async inspect() {
    const result = {bytes: this.blob.size, metadata: 0, references: 0, leaves: 0, ahCodes: 0, referenceBytes: 0, sample: []};
    const leafIds = new Set();
    for await (const {key, value} of this.scan()) {
      if (key.length !== 4) continue;
      if (key[0] === 77) { result.metadata++; if (result.sample.length < 3) result.sample.push(metadata(value)); }
      if (key[0] === 82) { result.references++; result.referenceBytes += value.length; }
      if (key[0] === 84) {
        const leafId = key[1] + key[2] * 256 + key[3] * 65536;
        if (leafId >= 1000 || leafIds.has(leafId)) throw new Error('Invalid or duplicate v3 leaf ID');
        leafIds.add(leafId);
        result.leaves++;
        for (const field of fields(value)) if (field.number === 1 && field.wire === 2) {
          if (field.value.length % 12) throw new Error('AH code width does not match v3');
          result.ahCodes += field.value.length / 12;
        }
      }
    }
    return {...result,largestCompressedBlock:this.largestCompressedBlock,largestDecodedBlock:this.largestDecodedBlock};
  }
}

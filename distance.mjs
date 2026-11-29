export async function distanceKernel(bytes) {
  const {instance} = await WebAssembly.instantiate(bytes);
  if (instance.exports.abi_version() !== 1) throw new Error('Unsupported WASM ABI');
  const memory = instance.exports.memory;
  return (query, vectors) => {
    if (!(query instanceof Float32Array) || query.length !== 96 || !(vectors instanceof Float32Array) || !vectors.length || vectors.length % 96 || vectors.length > 96000) throw new Error('Expected 96-D query and up to 1000 vectors');
    if (!query.every(Number.isFinite) || !vectors.every(Number.isFinite)) throw new Error('Non-finite distance input');
    // Keep scratch above the Rust linker stack and static data. No allocator is used.
    const base = 2 * 1024 * 1024, count = vectors.length / 96;
    const required = base + (96 + vectors.length + count) * 4;
    if (memory.buffer.byteLength < required) memory.grow(Math.ceil((required - memory.buffer.byteLength) / 65536));
    new Float32Array(memory.buffer, base, 96).set(query);
    new Float32Array(memory.buffer, base + 384, vectors.length).set(vectors);
    const output = base + 384 + vectors.byteLength;
    if (instance.exports.squared_l2_96(base, base + 384, count, output) !== 0) throw new Error('WASM distance rejected input');
    return new Float32Array(memory.buffer, output, count).slice();
  };
}

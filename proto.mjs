export function varint(bytes, start = 0) {
  let value = 0n;
  for (let i = 0; i < 10; i++) {
    const pos = start + i;
    if (pos >= bytes.length) throw new Error('Truncated varint');
    const byte = bytes[pos];
    if (i === 9 && byte > 1) throw new Error('Varint exceeds uint64');
    value |= BigInt(byte & 127) << BigInt(i * 7);
    if (!(byte & 128)) {
      if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Varint exceeds safe integer');
      return [Number(value), pos + 1];
    }
  }
  throw new Error('Invalid varint');
}

export function* fields(bytes) {
  let pos = 0;
  while (pos < bytes.length) {
    let tag;
    [tag, pos] = varint(bytes, pos);
    const number = Math.floor(tag / 8), wire = tag % 8;
    if (!number || number > 536870911) throw new Error('Invalid protobuf field');
    let value;
    if (wire === 0) [value, pos] = varint(bytes, pos);
    else {
      let length;
      if (wire === 2) [length, pos] = varint(bytes, pos);
      else if (wire === 1) length = 8;
      else if (wire === 5) length = 4;
      else throw new Error(`Unsupported protobuf wire type ${wire}`);
      if (length > bytes.length - pos) throw new Error('Truncated protobuf field');
      value = bytes.subarray(pos, pos + length);
      pos += length;
    }
    yield { number, wire, value };
  }
}

export function metadata(bytes) {
  const result = {};
  const names = {1: 'id1', 2: 'id2', 3: 'title', 4: 'artist', 8: 'googleId', 13: 'album'};
  const decoder = new TextDecoder();
  for (const {number, wire, value} of fields(bytes)) {
    if (wire === 2 && names[number]) result[names[number]] = decoder.decode(value);
    else if (number === 6 && wire === 1) result.duration = new DataView(value.buffer, value.byteOffset, 8).getFloat64(0, true);
    else if (number === 14 && wire === 0) result.year = value;
  }
  return result;
}

#[no_mangle]
pub extern "C" fn squared_l2_96(
    query: *const f32,
    vectors: *const f32,
    count: u32,
    out: *mut f32,
) -> i32 {
    if query.is_null() || vectors.is_null() || out.is_null() || count > 1000 {
        return -1;
    }
    // The JS caller validates non-overlapping ranges in the exported linear memory.
    unsafe {
        for row in 0..count as usize {
            let mut sum = 0.0f32;
            for dim in 0..96 {
                let delta = *query.add(dim) - *vectors.add(row * 96 + dim);
                sum += delta * delta;
            }
            *out.add(row) = sum;
        }
    }
    0
}

#[no_mangle]
pub extern "C" fn abi_version() -> u32 {
    1
}

#[no_mangle]
pub extern "C" fn normalize_21504(input: *const f32, out: *mut f32, stats: *mut f32) -> i32 {
    if input.is_null() || out.is_null() || stats.is_null() {
        return -1;
    }
    unsafe {
        let mut sum = 0.0f32;
        for i in 0..21504 {
            sum += *input.add(i);
        }
        let mean = sum / 21504.0;
        let mut variance_sum = 0.0f32;
        for i in 0..21504 {
            let delta = *input.add(i) - mean;
            variance_sum += delta * delta;
        }
        let variance = variance_sum / 21504.0;
        let inverse_std = 1.0 / (variance + 1e-8f32).sqrt();
        let bias = -mean * inverse_std;
        for i in 0..21504 {
            *out.add(i) = *input.add(i) * inverse_std + bias;
        }
        *stats = mean;
        *stats.add(1) = variance;
        *stats.add(2) = inverse_std;
        *stats.add(3) = bias;
    }
    0
}

#[no_mangle]
pub extern "C" fn first_patches(input: *const f32, out: *mut f32) -> i32 {
    if input.is_null() || out.is_null() {
        return -1;
    }
    unsafe {
        for time in 0..42 {
            for frequency in 0..256 {
                for kernel in 0..4 {
                    let source = frequency * 2 + kernel;
                    *out.add((time * 256 + frequency) * 4 + kernel) = if source == 0 || source > 512
                    {
                        0.0
                    } else {
                        *input.add(time * 512 + source - 1)
                    };
                }
            }
        }
    }
    0
}

#[no_mangle]
pub extern "C" fn first_conv(patches: *const f32, weights: *const f32, out: *mut f32) -> i32 {
    if patches.is_null() || weights.is_null() || out.is_null() {
        return -1;
    }
    unsafe {
        for patch in 0..10752 {
            for channel in 0..16 {
                let mut sum = 0.0f32;
                for kernel in 0..4 {
                    sum = (*weights.add(kernel * 16 + channel))
                        .mul_add(*patches.add(patch * 4 + kernel), sum);
                }
                *out.add(patch * 16 + channel) = sum;
            }
        }
    }
    0
}

#[no_mangle]
pub extern "C" fn alloc_floats(count: u32) -> *mut f32 {
    if count == 0 || count > 1_000_000 {
        return std::ptr::null_mut();
    }
    Box::into_raw(vec![0.0f32; count as usize].into_boxed_slice()) as *mut f32
}

#[no_mangle]
pub extern "C" fn free_floats(pointer: *mut f32, count: u32) {
    if !pointer.is_null() && count > 0 && count <= 1_000_000 {
        unsafe {
            drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(
                pointer,
                count as usize,
            )));
        }
    }
}

#[no_mangle]
pub extern "C" fn fingerprint_21504(
    input: *const f32,
    parameters: *const f32,
    out: *mut f32,
) -> i32 {
    if input.is_null() || parameters.is_null() || out.is_null() {
        return -1;
    }
    unsafe {
        let input = std::slice::from_raw_parts(input, 21504);
        let parameters = std::slice::from_raw_parts(parameters, 887712);
        if !input.iter().all(|v| v.is_finite()) || !parameters.iter().all(|v| v.is_finite()) {
            return -2;
        }
        let result = model::fingerprint(input, parameters);
        if !result.iter().all(|v| v.is_finite()) {
            return -3;
        }
        std::slice::from_raw_parts_mut(out, 96).copy_from_slice(&result);
    }
    0
}
mod model;

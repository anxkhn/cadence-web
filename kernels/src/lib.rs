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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn abi_version_is_one() {
        assert_eq!(abi_version(), 1);
    }

    #[test]
    fn squared_l2_96_validates_inputs_and_computes_distances() {
        let query = [1.0f32; 96];
        let mut vectors = vec![1.0f32; 96 * 2];
        // Second row differs by 2.0 in every dimension: 96 * 4.0 = 384.0.
        vectors[96..].fill(3.0);
        let mut out = [-1.0f32; 2];

        assert_eq!(
            squared_l2_96(std::ptr::null(), vectors.as_ptr(), 2, out.as_mut_ptr()),
            -1
        );
        assert_eq!(
            squared_l2_96(query.as_ptr(), std::ptr::null(), 2, out.as_mut_ptr()),
            -1
        );
        assert_eq!(
            squared_l2_96(query.as_ptr(), vectors.as_ptr(), 2, std::ptr::null_mut()),
            -1
        );
        assert_eq!(out, [-1.0; 2]);

        let oversized_vectors = vec![1.0f32; 96 * 1001];
        let mut oversized_out = vec![-1.0f32; 1001];
        assert_eq!(
            squared_l2_96(
                query.as_ptr(),
                oversized_vectors.as_ptr(),
                1001,
                oversized_out.as_mut_ptr(),
            ),
            -1
        );
        assert_eq!(oversized_out[0], -1.0);

        assert_eq!(
            squared_l2_96(query.as_ptr(), vectors.as_ptr(), 0, out.as_mut_ptr()),
            0
        );
        assert_eq!(out, [-1.0; 2]);

        assert_eq!(
            squared_l2_96(query.as_ptr(), vectors.as_ptr(), 2, out.as_mut_ptr()),
            0
        );
        assert!((out[0] - 0.0).abs() < 1e-6);
        assert!((out[1] - 384.0).abs() < 1e-4);
    }

    #[test]
    fn normalize_21504_standardizes_shifted_signal() {
        let mut input = vec![0.0f32; 21504];
        // Alternating 1.0 and 5.0 gives mean = 3.0, variance = 4.0, inv_std = 0.5, bias = -1.5.
        for (i, v) in input.iter_mut().enumerate() {
            *v = if i % 2 == 0 { 5.0 } else { 1.0 };
        }
        let mut out = vec![-99.0f32; 21504];
        let mut stats = [-99.0f32; 4];

        assert_eq!(
            normalize_21504(std::ptr::null(), out.as_mut_ptr(), stats.as_mut_ptr()),
            -1
        );
        assert_eq!(
            normalize_21504(input.as_ptr(), std::ptr::null_mut(), stats.as_mut_ptr()),
            -1
        );
        assert_eq!(
            normalize_21504(input.as_ptr(), out.as_mut_ptr(), std::ptr::null_mut()),
            -1
        );
        assert_eq!(out[0], -99.0);
        assert_eq!(stats, [-99.0; 4]);

        assert_eq!(
            normalize_21504(input.as_ptr(), out.as_mut_ptr(), stats.as_mut_ptr()),
            0
        );
        assert!((stats[0] - 3.0).abs() < 1e-6);
        assert!((stats[1] - 4.0).abs() < 1e-6);
        assert!((stats[2] - 0.5).abs() < 1e-5);
        assert!((stats[3] + 1.5).abs() < 1e-5);
        assert!((out[0] - 1.0).abs() < 1e-5);
        assert!((out[1] + 1.0).abs() < 1e-5);
    }

    #[test]
    fn first_patches_applies_zero_padding_at_edges() {
        let mut input = vec![0.0f32; 42 * 512];
        input[0] = 7.5;
        input[511] = -3.25;
        input[41 * 512] = 2.25;
        let mut out = vec![-1.0f32; 42 * 256 * 4];

        assert_eq!(first_patches(std::ptr::null(), out.as_mut_ptr()), -1);
        assert_eq!(first_patches(input.as_ptr(), std::ptr::null_mut()), -1);
        assert_eq!(out[0], -1.0);

        assert_eq!(first_patches(input.as_ptr(), out.as_mut_ptr()), 0);

        // frequency=0, kernel=0 -> source=0 (zero-padded); kernel=1 -> source=1 -> input[0]
        assert_eq!(out[0], 0.0);
        assert_eq!(out[1], 7.5);
        // frequency=255, kernel=2 -> source=512 -> input[511]; kernel=3 -> source=513 (zero-padded)
        let last_freq_base = 255 * 4;
        assert_eq!(out[last_freq_base + 2], -3.25);
        assert_eq!(out[last_freq_base + 3], 0.0);
        // time=41, frequency=0, kernel=1 -> input[41 * 512]
        assert_eq!(out[(41 * 256) * 4 + 1], 2.25);
    }

    #[test]
    fn first_conv_computes_channel_dot_products() {
        let mut patches = vec![0.0f32; 10752 * 4];
        patches[0] = 1.0;
        patches[1] = 2.0;
        patches[2] = 3.0;
        patches[3] = 4.0;

        let mut weights = vec![0.0f32; 4 * 16];
        for k in 0..4 {
            weights[k * 16] = (k + 1) as f32;
            weights[k * 16 + 1] = -1.0;
        }
        let mut out = vec![-1.0f32; 10752 * 16];

        assert_eq!(
            first_conv(std::ptr::null(), weights.as_ptr(), out.as_mut_ptr()),
            -1
        );
        assert_eq!(
            first_conv(patches.as_ptr(), std::ptr::null(), out.as_mut_ptr()),
            -1
        );
        assert_eq!(
            first_conv(patches.as_ptr(), weights.as_ptr(), std::ptr::null_mut()),
            -1
        );
        assert_eq!(out[0], -1.0);

        assert_eq!(
            first_conv(patches.as_ptr(), weights.as_ptr(), out.as_mut_ptr()),
            0
        );
        // channel 0: 1*1 + 2*2 + 3*3 + 4*4 = 30; channel 1: -(1+2+3+4) = -10
        assert!((out[0] - 30.0).abs() < 1e-6);
        assert!((out[1] + 10.0).abs() < 1e-6);
    }

    #[test]
    fn alloc_and_free_floats_enforces_bounds() {
        assert!(alloc_floats(0).is_null());
        assert!(alloc_floats(1_000_001).is_null());
        free_floats(std::ptr::null_mut(), 0);

        let ptr = alloc_floats(16);
        assert!(!ptr.is_null());
        unsafe {
            let slice = std::slice::from_raw_parts(ptr, 16);
            assert!(slice.iter().all(|&v| v == 0.0));
        }
        free_floats(ptr, 16);
    }

    #[test]
    fn fingerprint_21504_rejects_null_and_non_finite_inputs() {
        let mut input = vec![0.0f32; 21504];
        let mut params = vec![0.0f32; 887712];
        let mut out = [-7.0f32; 96];

        assert_eq!(
            fingerprint_21504(std::ptr::null(), params.as_ptr(), out.as_mut_ptr()),
            -1
        );
        assert_eq!(
            fingerprint_21504(input.as_ptr(), std::ptr::null(), out.as_mut_ptr()),
            -1
        );
        assert_eq!(
            fingerprint_21504(input.as_ptr(), params.as_ptr(), std::ptr::null_mut()),
            -1
        );

        input[42] = f32::NAN;
        assert_eq!(
            fingerprint_21504(input.as_ptr(), params.as_ptr(), out.as_mut_ptr()),
            -2
        );
        assert_eq!(out, [-7.0; 96]);

        input[42] = 0.0;
        params[10] = f32::INFINITY;
        assert_eq!(
            fingerprint_21504(input.as_ptr(), params.as_ptr(), out.as_mut_ptr()),
            -2
        );
        assert_eq!(out, [-7.0; 96]);
    }
}

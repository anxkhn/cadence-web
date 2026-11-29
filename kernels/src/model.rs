#[cfg(not(all(feature = "simd", target_arch = "wasm32", target_feature = "simd128")))]
fn convolution(
    input: &[f32],
    h: usize,
    w: usize,
    cin: usize,
    cout: usize,
    kh: usize,
    kw: usize,
    sh: usize,
    sw: usize,
    weights: &[f32],
) -> (Vec<f32>, usize, usize) {
    let oh = h.div_ceil(sh);
    let ow = w.div_ceil(sw);
    let ph = ((oh - 1) * sh + kh).saturating_sub(h) / 2;
    let pw = ((ow - 1) * sw + kw).saturating_sub(w) / 2;
    let mut output = vec![0.0f32; oh * ow * cout];
    for y in 0..oh {
        for x in 0..ow {
            for out_channel in 0..cout {
                let mut sum = 0.0f32;
                for ky in 0..kh {
                    for kx in 0..kw {
                        let iy = y * sh + ky;
                        let ix = x * sw + kx;
                        if iy < ph || iy >= h + ph || ix < pw || ix >= w + pw {
                            continue;
                        }
                        let base = ((iy - ph) * w + ix - pw) * cin;
                        let kernel = (ky * kw + kx) * cin;
                        for channel in 0..cin {
                            sum = weights[(kernel + channel) * cout + out_channel]
                                .mul_add(input[base + channel], sum);
                        }
                    }
                }
                output[(y * ow + x) * cout + out_channel] = sum;
            }
        }
    }
    (output, oh, ow)
}

#[cfg(all(feature = "simd", target_arch = "wasm32", target_feature = "simd128"))]
fn convolution(
    input: &[f32],
    h: usize,
    w: usize,
    cin: usize,
    cout: usize,
    kh: usize,
    kw: usize,
    sh: usize,
    sw: usize,
    weights: &[f32],
) -> (Vec<f32>, usize, usize) {
    use std::arch::wasm32::{f32x4_add, f32x4_mul, f32x4_splat, v128_load, v128_store};
    let oh = h.div_ceil(sh);
    let ow = w.div_ceil(sw);
    let ph = ((oh - 1) * sh + kh).saturating_sub(h) / 2;
    let pw = ((ow - 1) * sw + kw).saturating_sub(w) / 2;
    let mut output = vec![0.0f32; oh * ow * cout];
    for y in 0..oh {
        for x in 0..ow {
            for out_channel in (0..cout).step_by(4) {
                let mut sum = f32x4_splat(0.0);
                for ky in 0..kh {
                    for kx in 0..kw {
                        let iy = y * sh + ky;
                        let ix = x * sw + kx;
                        if iy < ph || iy >= h + ph || ix < pw || ix >= w + pw {
                            continue;
                        }
                        let base = ((iy - ph) * w + ix - pw) * cin;
                        let kernel = (ky * kw + kx) * cin;
                        for channel in 0..cin {
                            let offset = (kernel + channel) * cout + out_channel;
                            let vector = unsafe { v128_load(weights.as_ptr().add(offset).cast()) };
                            sum = f32x4_add(
                                sum,
                                f32x4_mul(vector, f32x4_splat(input[base + channel])),
                            );
                        }
                    }
                }
                unsafe {
                    v128_store(
                        output
                            .as_mut_ptr()
                            .add((y * ow + x) * cout + out_channel)
                            .cast(),
                        sum,
                    );
                }
            }
        }
    }
    (output, oh, ow)
}

fn group_norm_elu(input: &mut [f32], channels: usize, gamma: &[f32], beta: &[f32]) {
    let positions = input.len() / channels;
    let per_group = channels / 16;
    let count = (positions * per_group) as f32;
    for group in 0..16 {
        let mut mean = 0.0f32;
        for position in 0..positions {
            for k in 0..per_group {
                mean += input[position * channels + group * per_group + k];
            }
        }
        mean /= count;
        let mut variance = 0.0f32;
        for position in 0..positions {
            for k in 0..per_group {
                let delta = input[position * channels + group * per_group + k] - mean;
                variance += delta * delta;
            }
        }
        let inverse_std = 1.0 / (variance / count + 0.1f32).sqrt();
        let negative_mean = -mean * inverse_std;
        for k in 0..per_group {
            let channel = group * per_group + k;
            let scale = inverse_std * gamma[channel];
            let bias = negative_mean * gamma[channel] + beta[channel];
            for position in 0..positions {
                let value = input[position * channels + channel] * scale + bias;
                input[position * channels + channel] = if value < 0.0 {
                    value.exp() - 1.0
                } else {
                    value
                };
            }
        }
    }
}

fn depthwise_full_width(
    input: &[f32],
    width: usize,
    channels: usize,
    multiplier: usize,
    weights: &[f32],
) -> Vec<f32> {
    let mut output = vec![0.0f32; channels * multiplier];
    for channel in 0..channels {
        for out_channel in 0..multiplier {
            let mut sum = 0.0f32;
            for k in 0..width {
                let product = input[k * channels + channel]
                    * weights[(k * channels + channel) * multiplier + out_channel];
                sum += product;
            }
            output[channel * multiplier + out_channel] = sum;
        }
    }
    output
}

pub fn fingerprint(input: &[f32], parameters: &[f32]) -> [f32; 96] {
    let mut tensor = vec![0.0f32; 21504];
    let mut stats = [0.0f32; 4];
    super::normalize_21504(input.as_ptr(), tensor.as_mut_ptr(), stats.as_mut_ptr());
    let (mut h, mut w, mut cin, mut p) = (42usize, 512usize, 1usize, 0usize);
    let layers = [
        (16, 1, 4, 1, 2),
        (32, 4, 1, 2, 1),
        (48, 1, 4, 1, 2),
        (64, 4, 1, 2, 1),
        (96, 1, 4, 1, 2),
        (128, 4, 1, 2, 1),
        (192, 1, 4, 1, 2),
        (256, 4, 1, 2, 1),
        (192, 1, 4, 1, 1),
        (128, 4, 1, 1, 1),
    ];
    for (cout, kh, kw, sh, sw) in layers {
        let count = cout * cin * kh * kw;
        let (mut output, oh, ow) = convolution(
            &tensor,
            h,
            w,
            cin,
            cout,
            kh,
            kw,
            sh,
            sw,
            &parameters[p..p + count],
        );
        p += count;
        group_norm_elu(
            &mut output,
            cout,
            &parameters[p..p + cout],
            &parameters[p + cout..p + 2 * cout],
        );
        p += 2 * cout;
        tensor = output;
        h = oh;
        w = ow;
        cin = cout;
    }
    let mut head = depthwise_full_width(&tensor, 128, 96, 16, &parameters[p..p + 196608]);
    p += 196608;
    group_norm_elu(
        &mut head,
        1536,
        &parameters[p..p + 1536],
        &parameters[p + 1536..p + 3072],
    );
    p += 3072;
    let mut result = depthwise_full_width(&head, 16, 96, 1, &parameters[p..p + 1536]);
    p += 1536;
    for i in 0..96 {
        result[i] += parameters[p + i];
    }
    p += 96;
    assert_eq!(p, 887712);
    let mut sum = 0.0f32;
    for value in &result {
        sum += value * value;
    }
    let scale = 1.0 / sum.max(1e-12f32).sqrt();
    let mut output = [0.0f32; 96];
    for i in 0..96 {
        output[i] = result[i] * scale;
    }
    output
}

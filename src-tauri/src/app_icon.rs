use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DynamicIconPalette {
    pub(crate) seed: String,
    pub(crate) is_dark: bool,
    pub(crate) grad_start: String,
    pub(crate) grad_end: String,
    pub(crate) glow: String,
    pub(crate) tile_tint: String,
    pub(crate) rim_tint: String,
}

impl Default for DynamicIconPalette {
    fn default() -> Self {
        // Classic Akane warm coral fallback before the first wallpaper seed resolves.
        Self {
            seed: "#d96b6b".into(),
            is_dark: false,
            grad_start: "#eca49e".into(),
            grad_end: "#be5668".into(),
            glow: "#ffd8d2".into(),
            tile_tint: "#fffafa".into(),
            rim_tint: "#ffe4e0".into(),
        }
    }
}

impl DynamicIconPalette {
    pub(crate) fn palette_hash(&self) -> String {
        let mut hasher = Sha1::new();
        hasher.update(
            format!(
                "v1|{}|{}|{}|{}|{}|{}|{}",
                self.seed.trim().to_ascii_lowercase(),
                self.is_dark,
                self.grad_start.trim().to_ascii_lowercase(),
                self.grad_end.trim().to_ascii_lowercase(),
                self.glow.trim().to_ascii_lowercase(),
                self.tile_tint.trim().to_ascii_lowercase(),
                self.rim_tint.trim().to_ascii_lowercase(),
            )
            .as_bytes(),
        );
        let full = hex::encode(hasher.finalize());
        full[..12].to_string()
    }
}

fn parse_hex_rgb(hex: &str) -> (f32, f32, f32) {
    let s = hex.trim().trim_start_matches('#');
    let expanded = if s.len() == 3 {
        let mut out = String::with_capacity(6);
        for ch in s.chars() {
            out.push(ch);
            out.push(ch);
        }
        out
    } else if s.len() >= 6 {
        s[..6].to_string()
    } else {
        return (236.0, 164.0, 158.0);
    };
    if let (Ok(r), Ok(g), Ok(b)) = (
        u8::from_str_radix(&expanded[0..2], 16),
        u8::from_str_radix(&expanded[2..4], 16),
        u8::from_str_radix(&expanded[4..6], 16),
    ) {
        (r as f32, g as f32, b as f32)
    } else {
        (236.0, 164.0, 158.0)
    }
}

fn sdf_round_rect(x: f32, y: f32, x0: f32, y0: f32, x1: f32, y1: f32, r: f32) -> f32 {
    let cx = (x0 + x1) * 0.5;
    let cy = (y0 + y1) * 0.5;
    let hx = (x1 - x0) * 0.5 - r;
    let hy = (y1 - y0) * 0.5 - r;
    let dx = (x - cx).abs() - hx;
    let dy = (y - cy).abs() - hy;
    dx.max(0.0).hypot(dy.max(0.0)) + dx.max(dy).min(0.0) - r
}

pub(crate) fn render_aura_icon_rgba(size: usize, palette: &DynamicIconPalette) -> Vec<u8> {
    let mut rgba = vec![0u8; size * size * 4];
    let n = size as f32;
    let pad = n * 0.05;
    let outer_r = n * 0.26;
    let tile_r = n * 0.09;
    let rim_width = (n * 0.024).max(0.75);
    let aa_edge = (n / 64.0).clamp(0.55, 1.4);

    let (sr, sg, sb) = parse_hex_rgb(&palette.grad_start);
    let (er, eg, eb) = parse_hex_rgb(&palette.grad_end);
    let (gr, gg, gb) = parse_hex_rgb(&palette.glow);
    let (tr, tg, tb) = parse_hex_rgb(&palette.tile_tint);
    let (rr, rg, rb) = parse_hex_rgb(&palette.rim_tint);

    let tiles: [((f32, f32, f32, f32), f32); 3] = [
        ((n * 0.215, n * 0.215, n * 0.475, n * 0.470), 0.96),
        ((n * 0.215, n * 0.530, n * 0.475, n * 0.785), 0.58),
        ((n * 0.525, n * 0.215, n * 0.785, n * 0.785), 0.84),
    ];

    let ss: usize = if size <= 32 { 3 } else { 2 };
    let inv_ss = 1.0 / ss as f32;
    let ss_total = (ss * ss) as f32;
    let shadow_off_y = n * 0.018;
    let shadow_soft = (n * 0.042).max(1.0);
    let enable_shadow = size >= 48;
    let enable_rim = size >= 24;
    let enable_depth = size >= 32;

    for y in 0..size {
        for x in 0..size {
            let mut ar = 0.0f32;
            let mut ag = 0.0f32;
            let mut ab = 0.0f32;
            let mut aa = 0.0f32;

            for sy in 0..ss {
                let fy = y as f32 + (sy as f32 + 0.5) * inv_ss;
                for sx in 0..ss {
                    let fx = x as f32 + (sx as f32 + 0.5) * inv_ss;
                    let d_out = sdf_round_rect(fx, fy, pad, pad, n - pad, n - pad, outer_r);
                    if d_out > aa_edge {
                        continue;
                    }
                    let a_out = (0.5 - d_out / (aa_edge * 1.15)).clamp(0.0, 1.0);

                    let t = (((fx - pad) * 0.52 + (fy - pad) * 0.48) / (n - 2.0 * pad))
                        .clamp(0.0, 1.0);
                    let mut r = sr + (er - sr) * t;
                    let mut g = sg + (eg - sg) * t;
                    let mut b = sb + (eb - sb) * t;

                    // Soft top-left radial glow
                    let dist = ((fx - n * 0.22) / (n * 0.65)).hypot((fy - n * 0.18) / (n * 0.65));
                    let glow_blend = (1.0 - dist).max(0.0).powf(1.35) * 0.24;
                    r += (gr - r) * glow_blend;
                    g += (gg - g) * glow_blend;
                    b += (gb - b) * glow_blend;

                    // Subtle bottom-right inner depth shade
                    if enable_depth {
                        let depth_t = ((t - 0.52) / 0.48).clamp(0.0, 1.0);
                        let shade = depth_t * depth_t * 0.10;
                        r *= 1.0 - shade;
                        g *= 1.0 - shade;
                        b *= 1.0 - shade;
                    }

                    // Crisp inner glass rim along the squircle perimeter
                    if enable_rim && d_out > -rim_width - aa_edge {
                        let rim_band = (1.0 - ((d_out + rim_width * 0.5).abs() / (rim_width * 0.72)))
                            .clamp(0.0, 1.0);
                        let top_bias = (1.0 - t * 0.62).clamp(0.28, 1.0);
                        let rim_a = rim_band * top_bias * 0.30;
                        r += (rr - r) * rim_a;
                        g += (rg - g) * rim_a;
                        b += (rb - b) * rim_a;
                    }

                    // Subtle soft drop shadow beneath bento tiles on larger sizes
                    if enable_shadow {
                        let mut sh = 0.0f32;
                        for &((x0, y0, x1, y1), alpha_w) in &tiles {
                            let ds = sdf_round_rect(
                                fx,
                                fy - shadow_off_y,
                                x0,
                                y0,
                                x1,
                                y1,
                                tile_r,
                            );
                            if ds < shadow_soft {
                                let falloff = (1.0 - (ds.max(0.0) / shadow_soft)).clamp(0.0, 1.0);
                                let s_val = falloff * falloff * alpha_w * 0.14;
                                if s_val > sh {
                                    sh = s_val;
                                }
                            }
                        }
                        if sh > 0.001 {
                            r *= 1.0 - sh;
                            g *= 1.0 - sh;
                            b *= 1.0 - sh;
                        }
                    }

                    // 3 asymmetric frosted bento tiles
                    for &((x0, y0, x1, y1), alpha_w) in &tiles {
                        let d = sdf_round_rect(fx, fy, x0, y0, x1, y1, tile_r);
                        if d < aa_edge {
                            let cov = (0.5 - d / (aa_edge * 1.1)).clamp(0.0, 1.0) * alpha_w;
                            r += (tr - r) * cov;
                            g += (tg - g) * cov;
                            b += (tb - b) * cov;
                        }
                    }

                    ar += r.clamp(0.0, 255.0) * a_out;
                    ag += g.clamp(0.0, 255.0) * a_out;
                    ab += b.clamp(0.0, 255.0) * a_out;
                    aa += a_out;
                }
            }

            let idx = (y * size + x) * 4;
            if aa > 0.001 {
                rgba[idx] = (ar / aa).round() as u8;
                rgba[idx + 1] = (ag / aa).round() as u8;
                rgba[idx + 2] = (ab / aa).round() as u8;
                rgba[idx + 3] = ((aa / ss_total) * 255.0).round() as u8;
            }
        }
    }

    rgba
}

pub(crate) fn render_tauri_image(
    size: usize,
    palette: &DynamicIconPalette,
) -> tauri::image::Image<'static> {
    let rgba = render_aura_icon_rgba(size, palette);
    tauri::image::Image::new_owned(rgba, size as u32, size as u32)
}

fn encode_png_rgba(size: usize, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(size * size);
    {
        let mut encoder = png::Encoder::new(&mut out, size as u32, size as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        let mut writer = encoder
            .write_header()
            .map_err(|e| format!("PNG header failed: {e}"))?;
        writer
            .write_image_data(rgba)
            .map_err(|e| format!("PNG encode failed: {e}"))?;
    }
    Ok(out)
}

pub(crate) fn encode_ico(palette: &DynamicIconPalette) -> Result<Vec<u8>, String> {
    const SIZES: [usize; 7] = [16, 24, 32, 48, 64, 128, 256];
    let mut frames = Vec::with_capacity(SIZES.len());
    for &s in &SIZES {
        let rgba = render_aura_icon_rgba(s, palette);
        let png_bytes = encode_png_rgba(s, &rgba)?;
        frames.push((s, png_bytes));
    }

    let header_len = 6 + frames.len() * 16;
    let total_len: usize = header_len + frames.iter().map(|(_, b)| b.len()).sum::<usize>();
    let mut ico = Vec::with_capacity(total_len);

    // ICONDIR header
    ico.extend_from_slice(&0u16.to_le_bytes()); // reserved
    ico.extend_from_slice(&1u16.to_le_bytes()); // type = icon
    ico.extend_from_slice(&(frames.len() as u16).to_le_bytes());

    let mut offset = header_len as u32;
    for (s, bytes) in &frames {
        let dim = if *s >= 256 { 0u8 } else { *s as u8 };
        ico.push(dim); // width
        ico.push(dim); // height
        ico.push(0); // color count
        ico.push(0); // reserved
        ico.extend_from_slice(&1u16.to_le_bytes()); // planes
        ico.extend_from_slice(&32u16.to_le_bytes()); // bit count
        ico.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
        ico.extend_from_slice(&offset.to_le_bytes());
        offset += bytes.len() as u32;
    }

    for (_, bytes) in &frames {
        ico.extend_from_slice(bytes);
    }

    Ok(ico)
}

fn palette_cache_path(data_dir: &Path) -> PathBuf {
    data_dir.join("dynamic-icon.json")
}

pub(crate) fn load_cached_palette(data_dir: &Path) -> DynamicIconPalette {
    let path = palette_cache_path(data_dir);
    fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<DynamicIconPalette>(&bytes).ok())
        .unwrap_or_default()
}

pub(crate) fn save_cached_palette(data_dir: &Path, palette: &DynamicIconPalette) {
    let path = palette_cache_path(data_dir);
    if let Ok(bytes) = serde_json::to_vec_pretty(palette) {
        let _ = crate::atomic_write(&path, &bytes);
    }
}

pub(crate) fn write_dynamic_ico(
    data_dir: &Path,
    palette: &DynamicIconPalette,
) -> Result<PathBuf, String> {
    let dir = data_dir.join("dynamic-icons");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建图标缓存目录: {e}"))?;

    let hash = palette.palette_hash();
    let target = dir.join(format!("aura-{hash}.ico"));
    let exists_ok = fs::metadata(&target).map(|m| m.len() > 0).unwrap_or(false);
    if !exists_ok {
        let bytes = encode_ico(palette)?;
        crate::atomic_write(&target, &bytes).map_err(|e| format!("无法写入动态图标: {e}"))?;
    }

    // Keep the newest 2 dynamic .ico files (current + immediate previous) to prevent races with Explorer.
    let mut entries: Vec<(PathBuf, SystemTime)> = fs::read_dir(&dir)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            let name = p.file_name()?.to_str()?;
            if !(name.starts_with("aura-") && name.ends_with(".ico")) {
                return None;
            }
            let mtime = e
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            Some((p, mtime))
        })
        .collect();

    if entries.len() > 2 {
        // Ensure the newly written target is always retained even on coarse filesystem timestamps.
        entries.sort_by(|a, b| {
            let a_cur = a.0 == target;
            let b_cur = b.0 == target;
            b_cur.cmp(&a_cur).then_with(|| b.1.cmp(&a.1))
        });
        for (old_path, _) in entries.into_iter().skip(2) {
            let _ = fs::remove_file(old_path);
        }
    }

    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn encode_ico_produces_valid_multi_res_ico() {
        let palette = DynamicIconPalette::default();
        let ico = encode_ico(&palette).expect("encode_ico should succeed");
        assert!(ico.len() > 6 + 7 * 16);
        assert_eq!(u16::from_le_bytes([ico[0], ico[1]]), 0);
        assert_eq!(u16::from_le_bytes([ico[2], ico[3]]), 1);
        let count = u16::from_le_bytes([ico[4], ico[5]]);
        assert_eq!(count, 7);

        let png_magic = [0x89u8, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        let expected_dims: [u8; 7] = [16, 24, 32, 48, 64, 128, 0];
        for i in 0..7 {
            let e = &ico[6 + i * 16..6 + (i + 1) * 16];
            assert_eq!(e[0], expected_dims[i]);
            assert_eq!(e[1], expected_dims[i]);
            assert_eq!(u16::from_le_bytes([e[4], e[5]]), 1);
            assert_eq!(u16::from_le_bytes([e[6], e[7]]), 32);
            let len = u32::from_le_bytes([e[8], e[9], e[10], e[11]]) as usize;
            let off = u32::from_le_bytes([e[12], e[13], e[14], e[15]]) as usize;
            assert!(len > 8 && off + len <= ico.len());
            assert_eq!(&ico[off..off + 8], &png_magic);
        }
    }

    #[test]
    fn different_palettes_produce_distinct_renders() {
        let blue = DynamicIconPalette {
            seed: "#2563eb".into(),
            is_dark: false,
            grad_start: "#60a5fa".into(),
            grad_end: "#1d4ed8".into(),
            glow: "#dbeafe".into(),
            tile_tint: "#f8fafc".into(),
            rim_tint: "#eff6ff".into(),
        };
        let green = DynamicIconPalette {
            seed: "#16a34a".into(),
            is_dark: false,
            grad_start: "#4ade80".into(),
            grad_end: "#15803d".into(),
            glow: "#dcfce7".into(),
            tile_tint: "#f7fee7".into(),
            rim_tint: "#f0fdf4".into(),
        };
        assert_ne!(blue.palette_hash(), green.palette_hash());

        let px_blue = render_aura_icon_rgba(32, &blue);
        let px_green = render_aura_icon_rgba(32, &green);
        assert_eq!(px_blue.len(), 32 * 32 * 4);
        assert_ne!(px_blue, px_green);

        // Background area inside squircle but outside tiles (near top edge) must differ sharply.
        let sample_idx = (5 * 32 + 16) * 4;
        assert!(px_blue[sample_idx + 2] > px_green[sample_idx + 2]);
        assert!(px_green[sample_idx + 1] > px_blue[sample_idx + 1]);
    }

    #[test]
    fn write_dynamic_ico_writes_and_prunes() {
        let dir = std::env::temp_dir().join(format!("aura-dyn-icon-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();

        let make = |seed: &str, start: &str, end: &str| DynamicIconPalette {
            seed: seed.into(),
            is_dark: false,
            grad_start: start.into(),
            grad_end: end.into(),
            glow: "#ffffff".into(),
            tile_tint: "#ffffff".into(),
            rim_tint: "#ffffff".into(),
        };

        let mut last = PathBuf::new();
        for (i, (seed, s, e)) in [
            ("#2563eb", "#60a5fa", "#1d4ed8"),
            ("#16a34a", "#4ade80", "#15803d"),
            ("#e11d48", "#fb7185", "#be123c"),
            ("#7c3aed", "#a78bfa", "#6d28d9"),
        ]
        .iter()
        .enumerate()
        {
            if i > 0 {
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
            last = write_dynamic_ico(&dir, &make(seed, s, e)).unwrap();
            assert!(last.exists());
        }

        let ico_files: Vec<PathBuf> = fs::read_dir(dir.join("dynamic-icons"))
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().and_then(|x| x.to_str()) == Some("ico"))
            .collect();
        assert_eq!(ico_files.len(), 2);
        assert!(ico_files.contains(&last));

        let _ = fs::remove_dir_all(&dir);
    }
}

//! Pure-Rust structural RFC 9649 WebP validator (static `VP8 `, `VP8L`, and `VP8X`).

use super::types::{AssetValidationError, MAX_ASSET_BYTES, MAX_ASSET_DIMENSION};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum BitstreamKind {
    LossyVp8,
    LosslessVp8L,
}

struct Chunk<'a> {
    fourcc: [u8; 4],
    payload: &'a [u8],
}

/// Validates a static WebP image per RFC 9649 and returns its `(width, height)` in pixels.
pub fn validate_webp(raw: &[u8]) -> Result<(u16, u16), AssetValidationError> {
    if raw.is_empty() {
        return Err(AssetValidationError::EmptyAsset);
    }
    if raw.len() > MAX_ASSET_BYTES {
        return Err(AssetValidationError::AssetTooLarge {
            bytes: raw.len(),
            max: MAX_ASSET_BYTES,
        });
    }
    if raw.len() < 12 || &raw[0..4] != b"RIFF" || &raw[8..12] != b"WEBP" {
        return Err(invalid_webp("missing or invalid RIFF WEBP header"));
    }

    let riff_size = u32::from_le_bytes([raw[4], raw[5], raw[6], raw[7]]) as usize;
    if riff_size.checked_add(8) != Some(raw.len()) {
        return Err(invalid_webp(
            "RIFF size does not match exact file length (truncated or trailing bytes)",
        ));
    }

    let chunks = walk_chunks(raw)?;
    let Some(first) = chunks.first() else {
        return Err(invalid_webp("WebP container contains no chunks"));
    };

    match &first.fourcc {
        b"VP8 " => {
            if chunks.len() != 1 {
                return Err(invalid_webp("simple VP8 WebP must contain only one chunk"));
            }
            parse_vp8_dimensions(first.payload)
        }
        b"VP8L" => {
            if chunks.len() != 1 {
                return Err(invalid_webp("simple VP8L WebP must contain only one chunk"));
            }
            parse_vp8l_dimensions(first.payload)
        }
        b"VP8X" => validate_vp8x(&chunks),
        _ => Err(invalid_webp(format!(
            "unexpected first WebP chunk '{}'",
            fourcc_str(&first.fourcc)
        ))),
    }
}

fn walk_chunks(raw: &[u8]) -> Result<Vec<Chunk<'_>>, AssetValidationError> {
    let mut chunks = Vec::new();
    let mut offset = 12usize;

    while offset < raw.len() {
        if raw.len() - offset < 8 {
            return Err(invalid_webp("truncated WebP chunk header"));
        }
        let fourcc = [
            raw[offset],
            raw[offset + 1],
            raw[offset + 2],
            raw[offset + 3],
        ];
        let size = u32::from_le_bytes([
            raw[offset + 4],
            raw[offset + 5],
            raw[offset + 6],
            raw[offset + 7],
        ]) as usize;
        let payload_start = offset + 8;
        let payload_end = payload_start
            .checked_add(size)
            .ok_or_else(|| invalid_webp("WebP chunk size overflow"))?;
        if payload_end > raw.len() {
            return Err(invalid_webp("truncated WebP chunk payload"));
        }
        let next_offset = if size % 2 == 1 {
            if payload_end >= raw.len() {
                return Err(invalid_webp("missing even-alignment padding byte"));
            }
            if raw[payload_end] != 0 {
                return Err(invalid_webp(
                    "WebP chunk alignment padding byte must be zero",
                ));
            }
            payload_end + 1
        } else {
            payload_end
        };

        chunks.push(Chunk {
            fourcc,
            payload: &raw[payload_start..payload_end],
        });
        offset = next_offset;
    }

    Ok(chunks)
}

fn validate_vp8x(chunks: &[Chunk<'_>]) -> Result<(u16, u16), AssetValidationError> {
    let header = chunks[0].payload;
    if header.len() != 10 {
        return Err(invalid_webp("VP8X chunk payload must be exactly 10 bytes"));
    }

    let flags = header[0];
    // RFC 9649 §2.7: bits 7, 6 (0xC0) and bit 0 (0x01) are reserved and must be 0.
    if (flags & 0xC1) != 0 {
        return Err(invalid_webp("VP8X reserved flag bits must be zero"));
    }
    if (flags & 0x02) != 0 {
        return Err(invalid_webp(
            "animated WebP (VP8X animation flag) is not allowed",
        ));
    }
    if header[1..4] != [0, 0, 0] {
        return Err(invalid_webp("VP8X reserved header bytes must be zero"));
    }

    let canvas_w = u32::from_le_bytes([header[4], header[5], header[6], 0]) + 1;
    let canvas_h = u32::from_le_bytes([header[7], header[8], header[9], 0]) + 1;
    let (canvas_w, canvas_h) = check_dimensions(canvas_w, canvas_h)?;

    let alpha_flag = (flags & 0x10) != 0;
    let mut seen_alph = false;
    let mut prev_was_alph = false;
    let mut bitstream: Option<BitstreamKind> = None;

    for chunk in &chunks[1..] {
        match &chunk.fourcc {
            b"VP8X" => return Err(invalid_webp("duplicate VP8X chunk")),
            b"ANIM" | b"ANMF" => {
                return Err(invalid_webp(format!(
                    "animated WebP chunk '{}' is not allowed",
                    fourcc_str(&chunk.fourcc)
                )));
            }
            b"ALPH" => {
                if seen_alph {
                    return Err(invalid_webp("duplicate ALPH chunk"));
                }
                if bitstream.is_some() {
                    return Err(invalid_webp("ALPH chunk must precede VP8 bitstream"));
                }
                if chunk.payload.is_empty() {
                    return Err(invalid_webp("ALPH chunk payload cannot be empty"));
                }
                seen_alph = true;
                prev_was_alph = true;
            }
            b"VP8 " => {
                if bitstream.is_some() {
                    return Err(invalid_webp("multiple image bitstream chunks in VP8X WebP"));
                }
                if seen_alph && !prev_was_alph {
                    return Err(invalid_webp(
                        "ALPH chunk must immediately precede VP8 chunk",
                    ));
                }
                let (w, h) = parse_vp8_dimensions(chunk.payload)?;
                if (w, h) != (canvas_w, canvas_h) {
                    return Err(invalid_webp(format!(
                        "VP8 dimensions {w}x{h} do not match VP8X canvas {canvas_w}x{canvas_h}"
                    )));
                }
                bitstream = Some(BitstreamKind::LossyVp8);
                prev_was_alph = false;
            }
            b"VP8L" => {
                if bitstream.is_some() {
                    return Err(invalid_webp("multiple image bitstream chunks in VP8X WebP"));
                }
                if seen_alph {
                    return Err(invalid_webp(
                        "ALPH chunk is forbidden when VP8X bitstream is lossless VP8L",
                    ));
                }
                let (w, h) = parse_vp8l_dimensions(chunk.payload)?;
                if (w, h) != (canvas_w, canvas_h) {
                    return Err(invalid_webp(format!(
                        "VP8L dimensions {w}x{h} do not match VP8X canvas {canvas_w}x{canvas_h}"
                    )));
                }
                bitstream = Some(BitstreamKind::LosslessVp8L);
                prev_was_alph = false;
            }
            _ => {
                prev_was_alph = false;
            }
        }
    }

    let Some(kind) = bitstream else {
        return Err(invalid_webp(
            "VP8X container is missing VP8 or VP8L bitstream",
        ));
    };

    match kind {
        BitstreamKind::LossyVp8 => {
            if alpha_flag && !seen_alph {
                return Err(invalid_webp(
                    "VP8X alpha flag is set for lossy VP8 image but ALPH chunk is missing",
                ));
            }
            if !alpha_flag && seen_alph {
                return Err(invalid_webp(
                    "ALPH chunk is present but VP8X alpha flag is not set",
                ));
            }
        }
        BitstreamKind::LosslessVp8L => {
            if seen_alph {
                return Err(invalid_webp(
                    "ALPH chunk is forbidden when VP8X bitstream is lossless VP8L",
                ));
            }
        }
    }

    Ok((canvas_w, canvas_h))
}

fn parse_vp8_dimensions(payload: &[u8]) -> Result<(u16, u16), AssetValidationError> {
    if payload.len() < 10 {
        return Err(invalid_webp("VP8 bitstream header is truncated"));
    }
    // RFC 6386 §9.1: bit 0 of frame tag must be 0 (keyframe).
    if (payload[0] & 0x01) != 0 {
        return Err(invalid_webp("VP8 frame is not a keyframe"));
    }
    let first_part_size =
        ((u32::from(payload[0]) | (u32::from(payload[1]) << 8) | (u32::from(payload[2]) << 16))
            >> 5) as usize;
    if 10usize.saturating_add(first_part_size) > payload.len() {
        return Err(invalid_webp("VP8 first partition exceeds chunk length"));
    }
    if payload[3..6] != [0x9d, 0x01, 0x2a] {
        return Err(invalid_webp(
            "missing VP8 keyframe start code 0x9d 0x01 0x2a",
        ));
    }
    let width = u32::from(u16::from_le_bytes([payload[6], payload[7]]) & 0x3FFF);
    let height = u32::from(u16::from_le_bytes([payload[8], payload[9]]) & 0x3FFF);
    check_dimensions(width, height)
}

fn parse_vp8l_dimensions(payload: &[u8]) -> Result<(u16, u16), AssetValidationError> {
    if payload.len() < 5 {
        return Err(invalid_webp("VP8L bitstream header is truncated"));
    }
    if payload[0] != 0x2f {
        return Err(invalid_webp("missing VP8L signature byte 0x2f"));
    }
    let bits = u32::from_le_bytes([payload[1], payload[2], payload[3], payload[4]]);
    let version = (bits >> 29) & 0x07;
    if version != 0 {
        return Err(invalid_webp(format!("unsupported VP8L version {version}")));
    }
    let width = (bits & 0x3FFF) + 1;
    let height = ((bits >> 14) & 0x3FFF) + 1;
    check_dimensions(width, height)
}

fn check_dimensions(width: u32, height: u32) -> Result<(u16, u16), AssetValidationError> {
    if width == 0
        || height == 0
        || width > u32::from(MAX_ASSET_DIMENSION)
        || height > u32::from(MAX_ASSET_DIMENSION)
    {
        return Err(AssetValidationError::InvalidDimensions {
            width,
            height,
            max: MAX_ASSET_DIMENSION,
        });
    }
    Ok((width as u16, height as u16))
}

fn fourcc_str(fourcc: &[u8; 4]) -> String {
    fourcc
        .iter()
        .map(|&b| {
            if b.is_ascii_graphic() || b == b' ' {
                b as char
            } else {
                '?'
            }
        })
        .collect()
}

fn invalid_webp(reason: impl Into<String>) -> AssetValidationError {
    AssetValidationError::InvalidWebp {
        reason: reason.into(),
    }
}

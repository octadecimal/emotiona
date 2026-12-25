//! Pure-Rust structural PNG validator with IEEE 802.3 CRC-32 verification.

use super::types::{AssetValidationError, MAX_ASSET_BYTES, MAX_ASSET_DIMENSION};

const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
const MAX_CHUNK_LENGTH: u32 = 0x7FFF_FFFF;

const CRC32_TABLE: [u32; 256] = {
    let mut table = [0u32; 256];
    let mut i = 0;
    while i < 256 {
        let mut crc = i as u32;
        let mut bit = 0;
        while bit < 8 {
            if (crc & 1) != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
            bit += 1;
        }
        table[i] = crc;
        i += 1;
    }
    table
};

/// Computes IEEE 802.3 CRC-32 over the concatenation of `parts`.
pub fn crc32_ieee(parts: &[&[u8]]) -> u32 {
    let mut crc = 0xFFFF_FFFF_u32;
    for part in parts {
        for &byte in *part {
            let idx = ((crc ^ u32::from(byte)) & 0xFF) as usize;
            crc = (crc >> 8) ^ CRC32_TABLE[idx];
        }
    }
    crc ^ 0xFFFF_FFFF
}

/// Validates a static PNG image and returns its `(width, height)` in pixels.
pub fn validate_png(raw: &[u8]) -> Result<(u16, u16), AssetValidationError> {
    if raw.is_empty() {
        return Err(AssetValidationError::EmptyAsset);
    }
    if raw.len() > MAX_ASSET_BYTES {
        return Err(AssetValidationError::AssetTooLarge {
            bytes: raw.len(),
            max: MAX_ASSET_BYTES,
        });
    }
    if raw.len() < PNG_SIGNATURE.len() || raw[..8] != PNG_SIGNATURE {
        return Err(invalid_png("missing or corrupted 8-byte PNG signature"));
    }

    let mut offset = 8usize;
    let mut seen_ihdr = false;
    let mut seen_plte = false;
    let mut seen_idat = false;
    let mut in_idat_sequence = false;
    let mut has_non_empty_idat = false;
    let mut seen_iend = false;

    let mut width: u16 = 0;
    let mut height: u16 = 0;
    let mut bit_depth: u8 = 0;
    let mut color_type: u8 = 0;

    while offset < raw.len() {
        if raw.len() - offset < 12 {
            return Err(invalid_png("truncated PNG chunk header"));
        }
        let length = u32::from_be_bytes([
            raw[offset],
            raw[offset + 1],
            raw[offset + 2],
            raw[offset + 3],
        ]);
        if length > MAX_CHUNK_LENGTH {
            return Err(invalid_png("chunk length exceeds 2^31 - 1"));
        }
        let chunk_type = [
            raw[offset + 4],
            raw[offset + 5],
            raw[offset + 6],
            raw[offset + 7],
        ];
        if !chunk_type.iter().all(u8::is_ascii_alphabetic) {
            return Err(invalid_png("chunk type contains non-ASCII-letter bytes"));
        }
        let data_start = offset + 8;
        let data_end = data_start
            .checked_add(length as usize)
            .ok_or_else(|| invalid_png("chunk length arithmetic overflow"))?;
        let crc_end = data_end
            .checked_add(4)
            .ok_or_else(|| invalid_png("chunk CRC arithmetic overflow"))?;
        if crc_end > raw.len() {
            return Err(invalid_png("truncated PNG chunk payload or CRC"));
        }

        let data = &raw[data_start..data_end];
        let expected_crc = u32::from_be_bytes([
            raw[data_end],
            raw[data_end + 1],
            raw[data_end + 2],
            raw[data_end + 3],
        ]);
        let actual_crc = crc32_ieee(&[&chunk_type, data]);
        if actual_crc != expected_crc {
            return Err(invalid_png(format!(
                "CRC-32 mismatch in chunk {}",
                chunk_name(&chunk_type)
            )));
        }

        if matches!(&chunk_type, b"acTL" | b"fcTL" | b"fdAT") {
            return Err(invalid_png(format!(
                "animated PNG (APNG) chunk '{}' is not allowed",
                chunk_name(&chunk_type)
            )));
        }

        let is_critical = (chunk_type[0] & 0x20) == 0;
        if is_critical && !matches!(&chunk_type, b"IHDR" | b"PLTE" | b"IDAT" | b"IEND") {
            return Err(invalid_png(format!(
                "unknown critical chunk '{}'",
                chunk_name(&chunk_type)
            )));
        }

        if !seen_ihdr {
            if &chunk_type != b"IHDR" {
                return Err(invalid_png("first PNG chunk must be IHDR"));
            }
            if data.len() != 13 {
                return Err(invalid_png("IHDR chunk length must be 13 bytes"));
            }
            let raw_w = u32::from_be_bytes([data[0], data[1], data[2], data[3]]);
            let raw_h = u32::from_be_bytes([data[4], data[5], data[6], data[7]]);
            if raw_w == 0
                || raw_h == 0
                || raw_w > u32::from(MAX_ASSET_DIMENSION)
                || raw_h > u32::from(MAX_ASSET_DIMENSION)
            {
                return Err(AssetValidationError::InvalidDimensions {
                    width: raw_w,
                    height: raw_h,
                    max: MAX_ASSET_DIMENSION,
                });
            }
            width = raw_w as u16;
            height = raw_h as u16;
            bit_depth = data[8];
            color_type = data[9];
            let compression = data[10];
            let filter = data[11];
            let interlace = data[12];

            if !valid_color_bit_depth(color_type, bit_depth) {
                return Err(invalid_png(format!(
                    "invalid PNG color_type={color_type} / bit_depth={bit_depth} combination"
                )));
            }
            if compression != 0 {
                return Err(invalid_png("unsupported PNG compression method"));
            }
            if filter != 0 {
                return Err(invalid_png("unsupported PNG filter method"));
            }
            if interlace > 1 {
                return Err(invalid_png("unsupported PNG interlace method"));
            }
            seen_ihdr = true;
            offset = crc_end;
            continue;
        }

        match &chunk_type {
            b"IHDR" => {
                return Err(invalid_png("duplicate IHDR chunk"));
            }
            b"PLTE" => {
                if seen_plte {
                    return Err(invalid_png("duplicate PLTE chunk"));
                }
                if seen_idat {
                    return Err(invalid_png("PLTE chunk must appear before IDAT"));
                }
                if color_type == 0 || color_type == 4 {
                    return Err(invalid_png("PLTE chunk is forbidden for grayscale PNG"));
                }
                if data.len() < 3 || data.len() > 768 || !data.len().is_multiple_of(3) {
                    return Err(invalid_png(
                        "PLTE length must be 3..=768 and divisible by 3",
                    ));
                }
                if color_type == 3 {
                    let entries = data.len() / 3;
                    let max_entries = 1usize << bit_depth;
                    if entries > max_entries {
                        return Err(invalid_png(
                            "PLTE entry count exceeds indexed color bit depth",
                        ));
                    }
                }
                seen_plte = true;
                in_idat_sequence = false;
            }
            b"IDAT" => {
                if seen_idat && !in_idat_sequence {
                    return Err(invalid_png("IDAT chunks must be contiguous"));
                }
                seen_idat = true;
                in_idat_sequence = true;
                if !data.is_empty() {
                    has_non_empty_idat = true;
                }
            }
            b"IEND" => {
                if !data.is_empty() {
                    return Err(invalid_png("IEND chunk must have length 0"));
                }
                if crc_end != raw.len() {
                    return Err(invalid_png("trailing bytes after IEND chunk are forbidden"));
                }
                seen_iend = true;
                break;
            }
            _ => {
                in_idat_sequence = false;
            }
        }

        offset = crc_end;
    }

    if !seen_ihdr {
        return Err(invalid_png("missing IHDR chunk"));
    }
    if !seen_iend {
        return Err(invalid_png("missing IEND chunk"));
    }
    if !seen_idat || !has_non_empty_idat {
        return Err(invalid_png(
            "PNG must contain at least one non-empty IDAT chunk",
        ));
    }
    if color_type == 3 && !seen_plte {
        return Err(invalid_png(
            "indexed-color PNG requires a PLTE chunk before IDAT",
        ));
    }

    Ok((width, height))
}

fn valid_color_bit_depth(color_type: u8, bit_depth: u8) -> bool {
    match color_type {
        0 => matches!(bit_depth, 1 | 2 | 4 | 8 | 16),
        2 | 4 | 6 => matches!(bit_depth, 8 | 16),
        3 => matches!(bit_depth, 1 | 2 | 4 | 8),
        _ => false,
    }
}

fn chunk_name(chunk_type: &[u8; 4]) -> &str {
    std::str::from_utf8(chunk_type).unwrap_or("????")
}

fn invalid_png(reason: impl Into<String>) -> AssetValidationError {
    AssetValidationError::InvalidPng {
        reason: reason.into(),
    }
}

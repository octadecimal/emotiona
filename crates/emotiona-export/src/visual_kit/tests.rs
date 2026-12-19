use std::collections::BTreeMap;

use super::png::{crc32_ieee, validate_png};
use super::svg::sanitize_svg;
use super::webp::validate_webp;
use super::*;

// --- Binary fixture builders -------------------------------------------------

fn png_chunk(chunk_type: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + data.len());
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(chunk_type);
    out.extend_from_slice(data);
    let crc = crc32_ieee(&[chunk_type, data]);
    out.extend_from_slice(&crc.to_be_bytes());
    out
}

fn ihdr_data(
    width: u32,
    height: u32,
    bit_depth: u8,
    color_type: u8,
    compression: u8,
    filter: u8,
    interlace: u8,
) -> [u8; 13] {
    let mut data = [0u8; 13];
    data[0..4].copy_from_slice(&width.to_be_bytes());
    data[4..8].copy_from_slice(&height.to_be_bytes());
    data[8] = bit_depth;
    data[9] = color_type;
    data[10] = compression;
    data[11] = filter;
    data[12] = interlace;
    data
}

fn build_png(chunks: &[(&[u8; 4], &[u8])]) -> Vec<u8> {
    let mut out = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    for (kind, data) in chunks {
        out.extend_from_slice(&png_chunk(kind, data));
    }
    out
}

pub(crate) fn sample_valid_png(width: u32, height: u32) -> Vec<u8> {
    let ihdr = ihdr_data(width, height, 8, 6, 0, 0, 0);
    // Minimal non-empty zlib stream bytes (structural validator checks PNG container framing).
    let idat = [0x78, 0x9C, 0x63, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01];
    build_png(&[(b"IHDR", &ihdr), (b"IDAT", &idat), (b"IEND", &[])])
}

fn webp_chunk(fourcc: &[u8; 4], payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(8 + payload.len() + (payload.len() % 2));
    out.extend_from_slice(fourcc);
    out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    out.extend_from_slice(payload);
    if payload.len() % 2 == 1 {
        out.push(0);
    }
    out
}

fn build_webp(chunks: &[(&[u8; 4], &[u8])]) -> Vec<u8> {
    let mut body = Vec::new();
    for (fourcc, payload) in chunks {
        body.extend_from_slice(&webp_chunk(fourcc, payload));
    }
    let riff_size = (4 + body.len()) as u32;
    let mut out = Vec::with_capacity(12 + body.len());
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_size.to_le_bytes());
    out.extend_from_slice(b"WEBP");
    out.extend_from_slice(&body);
    out
}

fn vp8_payload(width: u16, height: u16, extra_bytes: usize) -> Vec<u8> {
    let first_part_size = extra_bytes as u32;
    let tag: u32 = (first_part_size << 5) | (1 << 4); // keyframe (bit 0 = 0), show_frame = 1
    let mut payload = Vec::with_capacity(10 + extra_bytes);
    payload.push((tag & 0xFF) as u8);
    payload.push(((tag >> 8) & 0xFF) as u8);
    payload.push(((tag >> 16) & 0xFF) as u8);
    payload.extend_from_slice(&[0x9d, 0x01, 0x2a]);
    payload.extend_from_slice(&(width & 0x3FFF).to_le_bytes());
    payload.extend_from_slice(&(height & 0x3FFF).to_le_bytes());
    payload.resize(10 + extra_bytes, 0x55);
    payload
}

fn vp8l_payload(width: u16, height: u16, alpha_used: bool, version: u32) -> Vec<u8> {
    let bits: u32 = ((u32::from(width) - 1) & 0x3FFF)
        | (((u32::from(height) - 1) & 0x3FFF) << 14)
        | (u32::from(alpha_used) << 28)
        | ((version & 0x07) << 29);
    let mut payload = vec![0x2f];
    payload.extend_from_slice(&bits.to_le_bytes());
    payload.push(0x00); // minimal bitstream byte
    payload
}

fn vp8x_payload(flags: u8, width: u32, height: u32) -> [u8; 10] {
    let w = (width - 1).to_le_bytes();
    let h = (height - 1).to_le_bytes();
    [flags, 0, 0, 0, w[0], w[1], w[2], h[0], h[1], h[2]]
}

/// A kit with an SVG logo whose symbols cycle through PNG, WebP and SVG artwork.
/// `symbol_ids` must be sorted.
pub(crate) fn sample_bundle(symbol_ids: &[&str]) -> VisualKitBundle {
    let svg = |fill: &str| {
        format!(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="{fill}"/></svg>"##
        )
    };
    let logo = validate_asset(AssetMimeType::Svg, svg("#3dd6a3").as_bytes()).unwrap();
    let mut assets = BTreeMap::from([(logo.asset_id.clone(), logo.clone())]);
    let symbols = symbol_ids
        .iter()
        .enumerate()
        .map(|(index, id)| {
            let size = 8 + index as u16;
            let asset = match index % 3 {
                0 => validate_asset(
                    AssetMimeType::Png,
                    &sample_valid_png(size.into(), size.into()),
                ),
                1 => validate_asset(
                    AssetMimeType::Webp,
                    &build_webp(&[(b"VP8L", &vp8l_payload(size, size, false, 0))]),
                ),
                _ => validate_asset(AssetMimeType::Svg, svg(&format!("#{index:06x}")).as_bytes()),
            }
            .unwrap();
            let artwork = asset.to_asset_ref(Some(SymbolArtworkFit::Contain));
            assets.insert(asset.asset_id.clone(), asset);
            VisualKitSymbol {
                id: (*id).to_owned(),
                name: format!("{id} name"),
                color: Some("#f7d06b".to_owned()),
                icon: Some("★".to_owned()),
                artwork: Some(artwork),
            }
        })
        .collect();
    let manifest = VisualKitManifest {
        version: VISUAL_KIT_MANIFEST_VERSION,
        theme_kit: VisualThemeKit::preset_defaults(ThemePresetId::EmeraldVelvet),
        symbols,
        logo: Some(logo.to_asset_ref(None)),
    };
    VisualKitBundle::new(manifest, assets).unwrap()
}

// --- PNG tests ---------------------------------------------------------------

#[test]
fn png_accepts_valid_static_variants_and_bounds() {
    let png = sample_valid_png(64, 48);
    let validated = validate_asset(AssetMimeType::Png, &png).expect("valid RGBA PNG");
    assert_eq!((validated.width, validated.height), (64, 48));
    assert_eq!(validated.bytes, png);
    assert_eq!(validated.asset_id, sha256_hex(&png));
    assert!(is_valid_asset_id(&validated.asset_id));

    // Exact 1x1 and 1024x1024 boundaries
    assert_eq!(validate_png(&sample_valid_png(1, 1)), Ok((1, 1)));
    assert_eq!(
        validate_png(&sample_valid_png(1024, 1024)),
        Ok((1024, 1024))
    );

    // Grayscale (color type 0, bit depth 1) + ancillary chunk + contiguous multi-IDAT
    let gray_ihdr = ihdr_data(16, 16, 1, 0, 0, 0, 1);
    let gray = build_png(&[
        (b"IHDR", &gray_ihdr),
        (b"sRGB", &[0]),
        (b"IDAT", &[1, 2]),
        (b"IDAT", &[3, 4]),
        (b"IEND", &[]),
    ]);
    assert_eq!(validate_png(&gray), Ok((16, 16)));

    // Indexed color (color type 3, bit depth 4) with valid PLTE
    let idx_ihdr = ihdr_data(32, 32, 4, 3, 0, 0, 0);
    let plte = [255, 0, 0, 0, 255, 0, 0, 0, 255];
    let indexed = build_png(&[
        (b"IHDR", &idx_ihdr),
        (b"PLTE", &plte),
        (b"IDAT", &[0x01, 0x02]),
        (b"IEND", &[]),
    ]);
    assert_eq!(validate_png(&indexed), Ok((32, 32)));
}

#[test]
fn png_rejects_corrupted_polyglot_apng_and_invalid_structures() {
    assert_eq!(validate_png(&[]), Err(AssetValidationError::EmptyAsset));

    let oversized = vec![0u8; MAX_ASSET_BYTES + 1];
    assert!(matches!(
        validate_png(&oversized),
        Err(AssetValidationError::AssetTooLarge { .. })
    ));

    // Bad signature
    assert!(matches!(
        validate_png(b"not a png file at all"),
        Err(AssetValidationError::InvalidPng { .. })
    ));

    // CRC mismatch
    let mut bad_crc = sample_valid_png(32, 32);
    let last_idx = bad_crc.len() - 1;
    bad_crc[last_idx] ^= 0xFF;
    assert!(matches!(
        validate_png(&bad_crc),
        Err(AssetValidationError::InvalidPng { .. })
    ));

    // Trailing polyglot bytes after IEND
    let mut polyglot = sample_valid_png(32, 32);
    polyglot.extend_from_slice(b"<script>alert(1)</script>");
    assert!(matches!(
        validate_png(&polyglot),
        Err(AssetValidationError::InvalidPng { .. })
    ));

    // APNG chunks rejected
    let ihdr = ihdr_data(32, 32, 8, 6, 0, 0, 0);
    for apng_chunk in [b"acTL", b"fcTL", b"fdAT"] {
        let apng = build_png(&[
            (b"IHDR", &ihdr),
            (apng_chunk, &[0; 8]),
            (b"IDAT", &[1, 2]),
            (b"IEND", &[]),
        ]);
        assert!(matches!(
            validate_png(&apng),
            Err(AssetValidationError::InvalidPng { .. })
        ));
    }

    // Unknown critical chunk (uppercase first byte)
    let unknown_crit = build_png(&[
        (b"IHDR", &ihdr),
        (b"AbCd", &[1, 2, 3]),
        (b"IDAT", &[1, 2]),
        (b"IEND", &[]),
    ]);
    assert!(matches!(
        validate_png(&unknown_crit),
        Err(AssetValidationError::InvalidPng { .. })
    ));

    // Duplicate IHDR
    let dup_ihdr = build_png(&[
        (b"IHDR", &ihdr),
        (b"IHDR", &ihdr),
        (b"IDAT", &[1, 2]),
        (b"IEND", &[]),
    ]);
    assert!(matches!(
        validate_png(&dup_ihdr),
        Err(AssetValidationError::InvalidPng { .. })
    ));

    // Dimensions out of bounds (1025 and 0)
    assert!(matches!(
        validate_png(&sample_valid_png(1025, 32)),
        Err(AssetValidationError::InvalidDimensions { width: 1025, .. })
    ));
    assert!(matches!(
        validate_png(&sample_valid_png(32, 0)),
        Err(AssetValidationError::InvalidDimensions { height: 0, .. })
    ));

    // Invalid color_type / bit_depth matrix
    let bad_depth = ihdr_data(16, 16, 4, 2, 0, 0, 0);
    let bad_depth_png = build_png(&[(b"IHDR", &bad_depth), (b"IDAT", &[1]), (b"IEND", &[])]);
    assert!(matches!(
        validate_png(&bad_depth_png),
        Err(AssetValidationError::InvalidPng { .. })
    ));

    // Invalid PLTE: forbidden on grayscale 0/4, missing on indexed 3, bad length, duplicate
    let gray_ihdr = ihdr_data(16, 16, 8, 0, 0, 0, 0);
    let gray_plte = build_png(&[
        (b"IHDR", &gray_ihdr),
        (b"PLTE", &[0, 0, 0]),
        (b"IDAT", &[1]),
        (b"IEND", &[]),
    ]);
    assert!(matches!(
        validate_png(&gray_plte),
        Err(AssetValidationError::InvalidPng { .. })
    ));

    let idx_ihdr = ihdr_data(16, 16, 8, 3, 0, 0, 0);
    let missing_plte = build_png(&[(b"IHDR", &idx_ihdr), (b"IDAT", &[1]), (b"IEND", &[])]);
    assert!(matches!(
        validate_png(&missing_plte),
        Err(AssetValidationError::InvalidPng { .. })
    ));

    let bad_plte_len = build_png(&[
        (b"IHDR", &idx_ihdr),
        (b"PLTE", &[0, 0, 0, 1]),
        (b"IDAT", &[1]),
        (b"IEND", &[]),
    ]);
    assert!(matches!(
        validate_png(&bad_plte_len),
        Err(AssetValidationError::InvalidPng { .. })
    ));

    let dup_plte = build_png(&[
        (b"IHDR", &idx_ihdr),
        (b"PLTE", &[0, 0, 0]),
        (b"PLTE", &[1, 1, 1]),
        (b"IDAT", &[1]),
        (b"IEND", &[]),
    ]);
    assert!(matches!(
        validate_png(&dup_plte),
        Err(AssetValidationError::InvalidPng { .. })
    ));

    // Non-contiguous IDAT
    let split_idat = build_png(&[
        (b"IHDR", &ihdr),
        (b"IDAT", &[1]),
        (b"tEXt", b"k\0v"),
        (b"IDAT", &[2]),
        (b"IEND", &[]),
    ]);
    assert!(matches!(
        validate_png(&split_idat),
        Err(AssetValidationError::InvalidPng { .. })
    ));

    // Empty-only IDAT
    let empty_idat = build_png(&[(b"IHDR", &ihdr), (b"IDAT", &[]), (b"IEND", &[])]);
    assert!(matches!(
        validate_png(&empty_idat),
        Err(AssetValidationError::InvalidPng { .. })
    ));

    // Non-empty IEND
    let bad_iend = build_png(&[(b"IHDR", &ihdr), (b"IDAT", &[1]), (b"IEND", &[0])]);
    assert!(matches!(
        validate_png(&bad_iend),
        Err(AssetValidationError::InvalidPng { .. })
    ));
}

// --- WebP tests --------------------------------------------------------------

#[test]
fn webp_accepts_valid_vp8_vp8l_and_vp8x_variants() {
    // Simple lossy VP8 with odd payload size (exercises zero padding)
    let vp8 = build_webp(&[(b"VP8 ", &vp8_payload(128, 96, 5))]);
    let validated = validate_asset(AssetMimeType::Webp, &vp8).expect("valid VP8");
    assert_eq!((validated.width, validated.height), (128, 96));

    // Simple lossless VP8L
    let vp8l = build_webp(&[(b"VP8L", &vp8l_payload(1024, 512, true, 0))]);
    assert_eq!(validate_webp(&vp8l), Ok((1024, 512)));

    // VP8X + ALPH + lossy VP8 (alpha flag 0x10 set)
    let vp8x_hdr = vp8x_payload(0x10, 64, 64);
    let vp8_data = vp8_payload(64, 64, 4);
    let vp8x_lossy_alpha = build_webp(&[
        (b"VP8X", &vp8x_hdr),
        (b"ALPH", &[0x00, 0xAA, 0xBB]),
        (b"VP8 ", &vp8_data),
    ]);
    assert_eq!(validate_webp(&vp8x_lossy_alpha), Ok((64, 64)));

    // VP8X + lossless transparent VP8L (alpha flag 0x10 set, NO ALPH chunk per RFC 9649!)
    let vp8l_data = vp8l_payload(64, 64, true, 0);
    let vp8x_lossless_alpha = build_webp(&[
        (b"VP8X", &vp8x_hdr),
        (b"ICCP", &[1, 2, 3, 4]),
        (b"VP8L", &vp8l_data),
        (b"EXIF", &[5, 6]),
    ]);
    assert_eq!(validate_webp(&vp8x_lossless_alpha), Ok((64, 64)));
}

#[test]
fn webp_rejects_animated_vp8l_alph_mismatches_and_polyglots() {
    assert_eq!(validate_webp(&[]), Err(AssetValidationError::EmptyAsset));

    // Trailing polyglot bytes
    let mut polyglot = build_webp(&[(b"VP8L", &vp8l_payload(32, 32, false, 0))]);
    polyglot.extend_from_slice(b"EXTRA");
    assert!(matches!(
        validate_webp(&polyglot),
        Err(AssetValidationError::InvalidWebp { .. })
    ));

    // Truncated RIFF
    let truncated = &polyglot[..polyglot.len() - 8];
    assert!(matches!(
        validate_webp(truncated),
        Err(AssetValidationError::InvalidWebp { .. })
    ));

    // Non-zero odd alignment padding byte
    let mut bad_pad = build_webp(&[(b"VP8 ", &vp8_payload(32, 32, 3))]);
    let pad_idx = bad_pad.len() - 1;
    bad_pad[pad_idx] = 0x01;
    assert!(matches!(
        validate_webp(&bad_pad),
        Err(AssetValidationError::InvalidWebp { .. })
    ));

    // VP8 interframe (bit 0 = 1)
    let mut interframe_payload = vp8_payload(32, 32, 2);
    interframe_payload[0] |= 0x01;
    let interframe = build_webp(&[(b"VP8 ", &interframe_payload)]);
    assert!(matches!(
        validate_webp(&interframe),
        Err(AssetValidationError::InvalidWebp { .. })
    ));

    // VP8L non-zero version
    let bad_vp8l_ver = build_webp(&[(b"VP8L", &vp8l_payload(32, 32, false, 1))]);
    assert!(matches!(
        validate_webp(&bad_vp8l_ver),
        Err(AssetValidationError::InvalidWebp { .. })
    ));

    // Animated VP8X (flag 0x02) and ANIM/ANMF chunks
    let anim_hdr = vp8x_payload(0x02, 64, 64);
    let vp8l_64 = vp8l_payload(64, 64, false, 0);
    let anim_flag = build_webp(&[(b"VP8X", &anim_hdr), (b"VP8L", &vp8l_64)]);
    assert!(matches!(
        validate_webp(&anim_flag),
        Err(AssetValidationError::InvalidWebp { .. })
    ));

    let static_hdr = vp8x_payload(0x00, 64, 64);
    let anim_chunk = build_webp(&[
        (b"VP8X", &static_hdr),
        (b"ANIM", &[0; 6]),
        (b"VP8L", &vp8l_64),
    ]);
    assert!(matches!(
        validate_webp(&anim_chunk),
        Err(AssetValidationError::InvalidWebp { .. })
    ));

    // VP8X + VP8L + ALPH is forbidden per RFC 9649
    let alpha_hdr = vp8x_payload(0x10, 64, 64);
    let vp8x_vp8l_alph = build_webp(&[
        (b"VP8X", &alpha_hdr),
        (b"ALPH", &[0x00, 0x01]),
        (b"VP8L", &vp8l_64),
    ]);
    assert!(matches!(
        validate_webp(&vp8x_vp8l_alph),
        Err(AssetValidationError::InvalidWebp { .. })
    ));

    // VP8X + lossy VP8 with alpha flag set but missing ALPH
    let vp8_64 = vp8_payload(64, 64, 2);
    let missing_alph = build_webp(&[(b"VP8X", &alpha_hdr), (b"VP8 ", &vp8_64)]);
    assert!(matches!(
        validate_webp(&missing_alph),
        Err(AssetValidationError::InvalidWebp { .. })
    ));

    // VP8X + lossy VP8 with ALPH when alpha flag is NOT set
    let unexpected_alph = build_webp(&[
        (b"VP8X", &static_hdr),
        (b"ALPH", &[0x00, 0x01]),
        (b"VP8 ", &vp8_64),
    ]);
    assert!(matches!(
        validate_webp(&unexpected_alph),
        Err(AssetValidationError::InvalidWebp { .. })
    ));

    // VP8X canvas dimension mismatch with embedded VP8L
    let wrong_canvas = vp8x_payload(0x00, 128, 64);
    let mismatch = build_webp(&[(b"VP8X", &wrong_canvas), (b"VP8L", &vp8l_64)]);
    assert!(matches!(
        validate_webp(&mismatch),
        Err(AssetValidationError::InvalidWebp { .. })
    ));

    // Dimensions > 1024 rejected
    let too_big = build_webp(&[(b"VP8L", &vp8l_payload(1025, 32, false, 0))]);
    assert!(matches!(
        validate_webp(&too_big),
        Err(AssetValidationError::InvalidDimensions { width: 1025, .. })
    ));
}

// --- SVG sanitizer tests -----------------------------------------------------

#[test]
fn svg_sanitizes_real_world_export_and_is_idempotent() {
    let raw = concat!(
        "\u{FEFF}",
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n",
        "<!-- Generator: Figma 1.0 -->\n",
        "<svg viewBox=\"0 0 64 64\" xmlns=\"http://www.w3.org/2000/svg\">\n",
        "  <title>Golden Crown &amp; Star</title>\n",
        "  <desc>Exported icon</desc>\n",
        "  <metadata><rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\"><rdf:Description>ok</rdf:Description></rdf:RDF></metadata>\n",
        "  <defs>\n",
        "    <linearGradient id=\"grad_gold\" x1=\"0%\" y1=\"0%\" x2=\"100%\" y2=\"100%\">\n",
        "      <stop offset=\"0%\" stop-color=\"#ffd97d\" stop-opacity=\"1\"/>\n",
        "      <stop offset=\"100%\" stop-color=\"rgb(232, 185, 84)\" stop-opacity=\"0.9\"/>\n",
        "    </linearGradient>\n",
        "    <clipPath id=\"clip_box\"><rect x=\"2\" y=\"2\" width=\"60\" height=\"60\" rx=\"8\"/></clipPath>\n",
        "    <mask id=\"soft_mask\"><circle cx=\"32\" cy=\"32\" r=\"30\" fill=\"white\"/></mask>\n",
        "  </defs>\n",
        "  <!-- Main shape -->\n",
        "  <g clip-path=\"url(#clip_box)\" mask=\"url(#soft_mask)\" transform=\"translate(1, 2) rotate(5 32 32)\">\n",
        "    <path d=\"M8 48L14 18L32 30L50 18L56 48A4 4 0 0152 52H12A4 4 0 018 48Z\" fill=\"url(#grad_gold)\" stroke=\"rgba(20, 17, 14, 0.85)\" stroke-width=\"2\" stroke-linejoin=\"round\"/>\n",
        "    <polygon points=\"32,6 35,14 29,14\" fill=\"gold\"/>\n",
        "  </g>\n",
        "</svg>\n"
    );

    let validated = validate_asset(AssetMimeType::Svg, raw.as_bytes()).expect("valid SVG");
    assert_eq!((validated.width, validated.height), (64, 64));
    let canonical_str = std::str::from_utf8(&validated.bytes).expect("UTF-8 canonical SVG");

    assert!(!canonical_str.starts_with('\u{FEFF}'));
    assert!(!canonical_str.contains("<?xml"));
    assert!(!canonical_str.contains("<!--"));
    assert!(!canonical_str.contains("<title"));
    assert!(!canonical_str.contains("<desc"));
    assert!(!canonical_str.contains("<metadata"));
    assert!(canonical_str.contains("xmlns=\"http://www.w3.org/2000/svg\""));
    assert!(canonical_str.contains("height=\"64\" viewBox=\"0 0 64 64\" width=\"64\""));

    // Idempotency: sanitize(sanitize(x)) == sanitize(x)
    let second = validate_asset(AssetMimeType::Svg, &validated.bytes).expect("idempotent");
    assert_eq!(second, validated);
}

#[test]
fn svg_normalizes_dimensions_and_viewbox_idempotently() {
    // viewBox > 1024 without width/height -> proportional downscale preserving 2:1 aspect ratio
    let wide = br##"<svg viewBox="0 0 2048 1024"><rect x="0" y="0" width="2048" height="1024" fill="#ff0000"/></svg>"##;
    let (canon, w, h) = sanitize_svg(wide).expect("wide viewBox");
    assert_eq!((w, h), (1024, 512));
    let (canon2, w2, h2) = sanitize_svg(&canon).expect("idempotent wide");
    assert_eq!((canon, w, h), (canon2, w2, h2));

    // width="100%" height="100%" with viewBox -> normalizes cleanly
    let pct = br##"<svg width="100%" height="100%" viewBox="0 0 300 150"><circle cx="50" cy="50" r="20" fill="#0f0"/></svg>"##;
    let (canon_pct, wp, hp) = sanitize_svg(pct).expect("100% with viewBox");
    assert_eq!((wp, hp), (300, 150));
    assert_eq!(sanitize_svg(&canon_pct), Ok((canon_pct, wp, hp)));

    // Explicit width/height without viewBox -> synthesizes viewBox
    let no_vb = br#"<svg width="128px" height="64px"><line x1="0" y1="0" x2="128" y2="64" stroke="currentColor"/></svg>"#;
    let (canon_novb, wn, hn) = sanitize_svg(no_vb).expect("explicit w/h");
    assert_eq!((wn, hn), (128, 64));
    assert!(
        std::str::from_utf8(&canon_novb)
            .unwrap()
            .contains("viewBox=\"0 0 128 64\"")
    );
    assert_eq!(sanitize_svg(&canon_novb), Ok((canon_novb, wn, hn)));
}

#[test]
fn svg_rejects_xxe_dtd_cdata_pi_and_disallowed_elements() {
    let cases: &[(&str, &str)] = &[
        (
            "doctype",
            r#"<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg viewBox="0 0 10 10"/>"#,
        ),
        (
            "entity",
            r#"<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg viewBox="0 0 10 10"/>"#,
        ),
        (
            "cdata",
            r#"<svg viewBox="0 0 10 10"><![CDATA[<script>alert(1)</script>]]></svg>"#,
        ),
        (
            "xml-stylesheet PI",
            r#"<?xml-stylesheet type="text/xsl" href="evil.xsl"?><svg viewBox="0 0 10 10"/>"#,
        ),
        (
            "second xml PI",
            r#"<?xml version="1.0"?><?xml version="1.0"?><svg viewBox="0 0 10 10"/>"#,
        ),
        (
            "script",
            r#"<svg viewBox="0 0 10 10"><script>alert(1)</script></svg>"#,
        ),
        (
            "script in metadata",
            r#"<svg viewBox="0 0 10 10"><metadata><script>alert(1)</script></metadata></svg>"#,
        ),
        (
            "foreignObject",
            r#"<svg viewBox="0 0 10 10"><foreignObject width="10" height="10"/></svg>"#,
        ),
        ("iframe", r#"<svg viewBox="0 0 10 10"><iframe/></svg>"#),
        (
            "use DoS element",
            r##"<svg viewBox="0 0 10 10"><defs><rect id="r" width="1" height="1"/></defs><use href="#r"/></svg>"##,
        ),
        (
            "style element",
            r#"<svg viewBox="0 0 10 10"><style>rect{fill:red}</style></svg>"#,
        ),
        (
            "anchor element",
            r#"<svg viewBox="0 0 10 10"><a href="https://evil.example"><rect width="1" height="1"/></a></svg>"#,
        ),
        (
            "image element",
            r#"<svg viewBox="0 0 10 10"><image width="10" height="10"/></svg>"#,
        ),
        (
            "animate element",
            r#"<svg viewBox="0 0 10 10"><rect width="1" height="1"><animate attributeName="x" to="10"/></rect></svg>"#,
        ),
        (
            "set element",
            r#"<svg viewBox="0 0 10 10"><rect width="1" height="1"><set attributeName="x" to="10"/></rect></svg>"#,
        ),
        (
            "text element",
            r#"<svg viewBox="0 0 10 10"><text x="0" y="5">hi</text></svg>"#,
        ),
        (
            "nested svg",
            r#"<svg viewBox="0 0 10 10"><svg viewBox="0 0 5 5"/></svg>"#,
        ),
        (
            "text inside allowed element",
            r#"<svg viewBox="0 0 10 10"><g>hello</g></svg>"#,
        ),
        (
            "trailing element",
            r#"<svg viewBox="0 0 10 10"/><svg viewBox="0 0 10 10"/>"#,
        ),
    ];

    for (label, input) in cases {
        assert!(
            sanitize_svg(input.as_bytes()).is_err(),
            "expected SVG rejection for case '{label}'"
        );
    }
}

#[test]
fn svg_rejects_entity_obfuscation_event_handlers_and_bad_refs_or_cycles() {
    let cases: &[(&str, &str)] = &[
        (
            "onload attribute",
            r#"<svg viewBox="0 0 10 10" onload="alert(1)"/>"#,
        ),
        (
            "ONCLICK uppercase",
            r#"<svg viewBox="0 0 10 10"><rect width="5" height="5" ONCLICK="alert(1)"/></svg>"#,
        ),
        (
            "inline style attr",
            r#"<svg viewBox="0 0 10 10"><rect width="5" height="5" style="fill:red"/></svg>"#,
        ),
        (
            "entity-encoded javascript:",
            r#"<svg viewBox="0 0 10 10"><rect width="5" height="5" fill="&#x6a;avascript:alert(1)"/></svg>"#,
        ),
        (
            "entity-encoded http url",
            r#"<svg viewBox="0 0 10 10"><rect width="5" height="5" fill="url(&#x68;ttp://evil.example/a)"/></svg>"#,
        ),
        (
            "surrogate numeric char ref",
            r#"<svg viewBox="0 0 10 10"><rect id="a&#xD800;b" width="5" height="5"/></svg>"#,
        ),
        (
            "out of range numeric char ref",
            r#"<svg viewBox="0 0 10 10"><rect id="a&#x110000;b" width="5" height="5"/></svg>"#,
        ),
        (
            "NUL numeric char ref",
            r#"<svg viewBox="0 0 10 10"><rect id="a&#0;b" width="5" height="5"/></svg>"#,
        ),
        (
            "C0 control numeric char ref",
            r#"<svg viewBox="0 0 10 10"><rect fill="&#x09;red" width="5" height="5"/></svg>"#,
        ),
        (
            "C1 control numeric char ref",
            r#"<svg viewBox="0 0 10 10"><rect fill="&#x85;red" width="5" height="5"/></svg>"#,
        ),
        (
            "viewBox overflow exponent",
            r#"<svg viewBox="1e300 0 100 100"><rect width="5" height="5"/></svg>"#,
        ),
        (
            "viewBox > 4096",
            r#"<svg viewBox="0 0 4097 100"><rect width="5" height="5"/></svg>"#,
        ),
        (
            "explicit width > 1024",
            r#"<svg width="1025" height="64"><rect width="5" height="5"/></svg>"#,
        ),
        (
            "missing dimensions and viewBox",
            r#"<svg><rect width="5" height="5"/></svg>"#,
        ),
        (
            "wrong url target kind: fill -> clipPath",
            r#"<svg viewBox="0 0 10 10"><defs><clipPath id="c"><rect width="5" height="5"/></clipPath></defs><rect width="5" height="5" fill="url(#c)"/></svg>"#,
        ),
        (
            "wrong url target kind: clip-path -> linearGradient",
            r##"<svg viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect width="5" height="5" clip-path="url(#g)"/></svg>"##,
        ),
        (
            "wrong url target kind: mask -> clipPath",
            r#"<svg viewBox="0 0 10 10"><defs><clipPath id="c"><rect width="5" height="5"/></clipPath></defs><rect width="5" height="5" mask="url(#c)"/></svg>"#,
        ),
        (
            "unresolved url(#missing)",
            r#"<svg viewBox="0 0 10 10"><rect width="5" height="5" fill="url(#missing)"/></svg>"#,
        ),
        (
            "self-cyclic clipPath",
            r#"<svg viewBox="0 0 10 10"><defs><clipPath id="a" clip-path="url(#a)"><rect width="5" height="5"/></clipPath></defs></svg>"#,
        ),
        (
            "mutual cycle across clipPath children",
            r#"<svg viewBox="0 0 10 10"><defs><clipPath id="a"><g clip-path="url(#b)"/></clipPath><clipPath id="b"><g clip-path="url(#a)"/></clipPath></defs></svg>"#,
        ),
        (
            "cross cycle between clipPath and mask",
            r#"<svg viewBox="0 0 10 10"><defs><clipPath id="c"><rect width="5" height="5" mask="url(#m)"/></clipPath><mask id="m"><rect width="5" height="5" clip-path="url(#c)"/></mask></defs></svg>"#,
        ),
        (
            "duplicate id",
            r#"<svg viewBox="0 0 10 10"><rect id="dup" width="5" height="5"/><circle id="dup" cx="5" cy="5" r="2"/></svg>"#,
        ),
        (
            "prefixed namespace attribute",
            r#"<svg viewBox="0 0 10 10" xmlns:xlink="http://www.w3.org/1999/xlink"/>"#,
        ),
        (
            "bad transform function",
            r#"<svg viewBox="0 0 10 10"><g transform="expression(1)"/></svg>"#,
        ),
        (
            "bad path grammar",
            r#"<svg viewBox="0 0 10 10"><path d="L10 10"/></svg>"#,
        ),
        (
            "odd points count",
            r#"<svg viewBox="0 0 10 10"><polygon points="0,0 10,10 20"/></svg>"#,
        ),
        (
            "stop outside gradient",
            r##"<svg viewBox="0 0 10 10"><stop offset="0" stop-color="#000"/></svg>"##,
        ),
    ];

    for (label, input) in cases {
        assert!(
            sanitize_svg(input.as_bytes()).is_err(),
            "expected SVG rejection for case '{label}'"
        );
    }

    // Invalid UTF-8
    assert!(sanitize_svg(&[0xFF, 0xFE, 0x3C]).is_err());

    // Depth > 16 rejected
    let mut deep = String::from(r#"<svg viewBox="0 0 10 10">"#);
    for _ in 0..16 {
        deep.push_str("<g>");
    }
    for _ in 0..16 {
        deep.push_str("</g>");
    }
    deep.push_str("</svg>");
    assert!(sanitize_svg(deep.as_bytes()).is_err());

    // Elements > 512 rejected
    let mut many = String::from(r#"<svg viewBox="0 0 10 10">"#);
    for _ in 0..512 {
        many.push_str("<rect width=\"1\" height=\"1\"/>");
    }
    many.push_str("</svg>");
    assert!(sanitize_svg(many.as_bytes()).is_err());
}

// --- VisualKit types, presets, manifest, & bundle tests ----------------------

#[test]
fn theme_presets_and_palette_validation() {
    let presets = [
        ThemePresetId::StudioSlate,
        ThemePresetId::ObsidianGold,
        ThemePresetId::EmeraldVelvet,
        ThemePresetId::NeonArcade,
        ThemePresetId::CrimsonRoyal,
        ThemePresetId::ArcticCrystal,
        ThemePresetId::Custom,
    ];
    for preset in presets {
        let kit = VisualThemeKit::preset_defaults(preset);
        assert_eq!(kit.preset_id, preset);
        kit.validate().expect("preset defaults must be valid");
        let json = serde_json::to_string(&kit).expect("serialize");
        let parsed: VisualThemeKit = serde_json::from_str(&json).expect("deserialize");
        assert_eq!(parsed, kit);
    }

    // Invalid hex colors rejected
    let mut bad = VisualThemeKit::default();
    bad.palette.accent_color = "#68E5CA".to_owned(); // uppercase rejected
    assert!(matches!(
        bad.validate(),
        Err(AssetValidationError::InvalidColor { field, .. }) if field == "accentColor"
    ));

    bad.palette.accent_color = "#fff".to_owned();
    assert!(matches!(
        bad.validate(),
        Err(AssetValidationError::InvalidColor { .. })
    ));
}

#[test]
fn visual_kit_bundle_manifest_and_par_sheet_deduplication() {
    let png = validate_asset(AssetMimeType::Png, &sample_valid_png(64, 64)).expect("png");
    let svg = validate_asset(
        AssetMimeType::Svg,
        br##"<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#68e5ca"/></svg>"##,
    )
    .expect("svg");

    let manifest = VisualKitManifest {
        version: VISUAL_KIT_MANIFEST_VERSION,
        theme_kit: VisualThemeKit::preset_defaults(ThemePresetId::ObsidianGold),
        symbols: vec![
            VisualKitSymbol {
                id: "crown".to_owned(),
                name: "Crown".to_owned(),
                color: Some("#e8b954".to_owned()),
                icon: Some("crown".to_owned()),
                artwork: Some(png.to_asset_ref(Some(SymbolArtworkFit::Contain))),
            },
            VisualKitSymbol {
                id: "wild".to_owned(),
                name: "Wild".to_owned(),
                color: Some("#68e5ca".to_owned()),
                icon: None,
                // Share the same PNG asset across two symbols to test deduplication
                artwork: Some(png.to_asset_ref(Some(SymbolArtworkFit::Cover))),
            },
        ],
        logo: Some(svg.to_asset_ref(None)),
    };

    // Canonical JSON round-trip
    let canonical = manifest.to_canonical_json().expect("canonical manifest");
    assert!(canonical.ends_with(b"\n"));
    let parsed = VisualKitManifest::from_canonical_json(&canonical).expect("parse canonical");
    assert_eq!(parsed, manifest);

    let mut assets = BTreeMap::new();
    assets.insert(png.asset_id.clone(), png.clone());
    assets.insert(svg.asset_id.clone(), svg.clone());

    let bundle = VisualKitBundle::new(manifest.clone(), assets.clone()).expect("valid bundle");
    let par_visuals = bundle.to_par_sheet_visuals();
    assert_eq!(par_visuals.assets.len(), 2); // deduplicated across crown + wild + logo
    assert_eq!(
        par_visuals.logo_asset_id.as_deref(),
        Some(svg.asset_id.as_str())
    );
    assert!(
        par_visuals.assets[&svg.asset_id]
            .data_uri()
            .starts_with("data:image/svg+xml;base64,")
    );

    // Orphan asset rejected
    let extra_webp = validate_asset(
        AssetMimeType::Webp,
        &build_webp(&[(b"VP8L", &vp8l_payload(16, 16, false, 0))]),
    )
    .expect("webp");
    let mut orphan_assets = assets.clone();
    orphan_assets.insert(extra_webp.asset_id.clone(), extra_webp);
    assert!(matches!(
        VisualKitBundle::new(manifest.clone(), orphan_assets),
        Err(AssetValidationError::OrphanAsset { .. })
    ));

    // Missing referenced asset rejected
    let mut missing_assets = assets.clone();
    missing_assets.remove(&svg.asset_id);
    assert!(matches!(
        VisualKitBundle::new(manifest.clone(), missing_assets),
        Err(AssetValidationError::MissingAsset { .. })
    ));

    // Unsorted symbols rejected
    let mut unsorted = manifest.clone();
    unsorted.symbols.reverse();
    assert_eq!(
        unsorted.validate(),
        Err(AssetValidationError::UnsortedSymbols)
    );

    // > MAX_GAME_ASSETS rejected
    let mut too_many_symbols = Vec::new();
    let mut too_many_assets = BTreeMap::new();
    for i in 0..=MAX_GAME_ASSETS {
        let svg_doc = format!(
            r##"<svg viewBox="0 0 32 32"><rect x="{i}" y="0" width="1" height="1" fill="#fff"/></svg>"##
        );
        let asset = validate_asset(AssetMimeType::Svg, svg_doc.as_bytes()).expect("unique svg");
        too_many_symbols.push(VisualKitSymbol {
            id: format!("sym_{i:02}"),
            name: format!("Sym {i}"),
            color: None,
            icon: None,
            artwork: Some(asset.to_asset_ref(None)),
        });
        too_many_assets.insert(asset.asset_id.clone(), asset);
    }
    let big_manifest = VisualKitManifest {
        version: VISUAL_KIT_MANIFEST_VERSION,
        theme_kit: VisualThemeKit::default(),
        symbols: too_many_symbols,
        logo: None,
    };
    assert!(matches!(
        VisualKitBundle::new(big_manifest, too_many_assets),
        Err(AssetValidationError::TooManyAssets { count: 33, max: 32 })
    ));

    // > MAX_GAME_ASSET_BYTES rejected (17 distinct 250 KiB PNGs > 4 MiB)
    let mut byte_cap_symbols = Vec::new();
    let mut byte_cap_assets = BTreeMap::new();
    let ihdr = ihdr_data(16, 16, 8, 6, 0, 0, 0);
    for i in 0..17u8 {
        let mut payload = vec![i; 250_000];
        payload[0] = i.wrapping_add(1);
        let raw_png = build_png(&[(b"IHDR", &ihdr), (b"IDAT", &payload), (b"IEND", &[])]);
        let asset = validate_asset(AssetMimeType::Png, &raw_png).expect("250 KiB PNG");
        byte_cap_symbols.push(VisualKitSymbol {
            id: format!("big_{i:02}"),
            name: format!("Big {i}"),
            color: None,
            icon: None,
            artwork: Some(asset.to_asset_ref(None)),
        });
        byte_cap_assets.insert(asset.asset_id.clone(), asset);
    }
    let byte_cap_manifest = VisualKitManifest {
        version: VISUAL_KIT_MANIFEST_VERSION,
        theme_kit: VisualThemeKit::default(),
        symbols: byte_cap_symbols,
        logo: None,
    };
    assert!(matches!(
        VisualKitBundle::new(byte_cap_manifest, byte_cap_assets),
        Err(AssetValidationError::BundleTooLarge { .. })
    ));
}

#[test]
fn svg_color_table_is_strictly_sorted_and_manifest_rejects_tampering() {
    let colors = super::svg::CSS_NAMED_COLORS;
    assert!(colors.windows(2).all(|pair| pair[0] < pair[1]));

    // Valid named/rgb/rgba/currentColor paints accepted, out-of-range rgb rejected
    let ok = br##"<svg viewBox="0 0 24 24"><rect width="10" height="10" fill="rebeccapurple" stroke="rgb(10%, 20%, 30%)"/><circle cx="12" cy="12" r="4" fill="rgba(255, 128, 0, 50%)" stroke="currentColor"/></svg>"##;
    assert!(sanitize_svg(ok).is_ok());
    assert!(
        sanitize_svg(br#"<svg viewBox="0 0 24 24"><rect width="10" height="10" fill="rgb(256, 0, 0)"/></svg>"#).is_err()
    );
    assert!(
        sanitize_svg(br#"<svg viewBox="0 0 24 24"><rect width="10" height="10" fill="rgb(+10, 0, 0)"/></svg>"#).is_err()
    );

    // Non-canonical JSON (missing newline or unsorted keys) rejected
    let manifest = VisualKitManifest {
        version: VISUAL_KIT_MANIFEST_VERSION,
        theme_kit: VisualThemeKit::default(),
        symbols: Vec::new(),
        logo: None,
    };
    let mut canonical = manifest.to_canonical_json().expect("canonical");
    canonical.pop(); // drop trailing '\n'
    assert!(VisualKitManifest::from_canonical_json(&canonical).is_err());

    // Path traversal or mismatched extension in VisualKitAssetRef rejected
    let png = validate_asset(AssetMimeType::Png, &sample_valid_png(16, 16)).expect("png");
    let mut bad_ref = png.to_asset_ref(None);
    bad_ref.path = format!("assets/{}.webp", png.asset_id);
    assert!(matches!(
        bad_ref.validate(),
        Err(AssetValidationError::InvalidAssetPath { .. })
    ));
    bad_ref.path = "../escape.png".to_owned();
    assert!(matches!(
        bad_ref.validate(),
        Err(AssetValidationError::InvalidAssetPath { .. })
    ));

    // MIME type parsing & error code stability
    assert_eq!(AssetMimeType::parse("image/png"), Ok(AssetMimeType::Png));
    assert_eq!(AssetMimeType::parse("image/webp"), Ok(AssetMimeType::Webp));
    assert_eq!(
        AssetMimeType::parse("image/svg+xml"),
        Ok(AssetMimeType::Svg)
    );
    let err = AssetMimeType::parse("image/gif").unwrap_err();
    assert_eq!(err.code(), "asset_unsupported_mime_type");
    assert!(err.to_string().contains("image/gif"));
}

#[test]
fn svg_scientific_notation_viewbox_is_strictly_idempotent() {
    let cases: &[&[u8]] = &[
        br#"<svg viewBox="1e-31 0 100 100"/>"#,
        br#"<svg viewBox="-1e-30 1e-31 100 100"/>"#,
        br#"<svg viewBox="5e-324 0 100 100"/>"#,
        br#"<svg viewBox="0 -5e-324 1e-308 100"/>"#,
    ];
    for raw in cases {
        let (canonical, w, h) = sanitize_svg(raw).expect("valid scientific-notation viewBox");
        let (second, w2, h2) =
            sanitize_svg(&canonical).expect("re-sanitizing canonical output must succeed");
        assert_eq!((second, w2, h2), (canonical, w, h));
    }
}

#[test]
fn svg_rejects_explicit_subpixel_root_dimensions_below_one() {
    let subpixel_cases: &[&[u8]] = &[
        br#"<svg width="0.1" height="0.1"/>"#,
        br#"<svg viewBox="0 0 100 100" width="0.1" height="0.1"/>"#,
        br#"<svg viewBox="0 0 100 100" width="0.99" height="10"/>"#,
        br#"<svg viewBox="0 0 100 100" width="10" height="0.5px"/>"#,
    ];
    for raw in subpixel_cases {
        assert!(
            matches!(
                sanitize_svg(raw),
                Err(AssetValidationError::InvalidDimensions { .. })
            ),
            "expected InvalidDimensions for {}",
            std::str::from_utf8(raw).unwrap()
        );
    }

    // Exact 1x1 lower boundary remains accepted
    let (canon, w, h) =
        sanitize_svg(br#"<svg viewBox="0 0 100 100" width="1" height="1"/>"#).expect("1x1 valid");
    assert_eq!((w, h), (1, 1));
    assert_eq!(sanitize_svg(&canon), Ok((canon, 1, 1)));
}

#[test]
fn manifest_from_canonical_json_rejects_explicit_null_optional_fields() {
    let png = validate_asset(AssetMimeType::Png, &sample_valid_png(32, 32)).expect("png");
    let base_manifest = VisualKitManifest {
        version: VISUAL_KIT_MANIFEST_VERSION,
        theme_kit: VisualThemeKit::default(),
        symbols: vec![VisualKitSymbol {
            id: "crown".to_owned(),
            name: "Crown".to_owned(),
            color: None,
            icon: None,
            artwork: Some(png.to_asset_ref(None)),
        }],
        logo: None,
    };

    let canonical_bytes = |mut value: serde_json::Value| -> Vec<u8> {
        value.sort_all_objects();
        let mut out = serde_json::to_vec(&value).expect("serialize");
        out.push(b'\n');
        out
    };

    let base_val = serde_json::to_value(&base_manifest).expect("to_value");

    // 1. "logo": null
    let mut with_null_logo = base_val.clone();
    with_null_logo["logo"] = serde_json::Value::Null;
    assert!(
        VisualKitManifest::from_canonical_json(&canonical_bytes(with_null_logo)).is_err(),
        "logo: null must be rejected"
    );

    // 2. "symbols[0].color": null
    let mut with_null_color = base_val.clone();
    with_null_color["symbols"][0]["color"] = serde_json::Value::Null;
    assert!(
        VisualKitManifest::from_canonical_json(&canonical_bytes(with_null_color)).is_err(),
        "color: null must be rejected"
    );

    // 3. "symbols[0].icon": null
    let mut with_null_icon = base_val.clone();
    with_null_icon["symbols"][0]["icon"] = serde_json::Value::Null;
    assert!(
        VisualKitManifest::from_canonical_json(&canonical_bytes(with_null_icon)).is_err(),
        "icon: null must be rejected"
    );

    // 4. "symbols[0].artwork": null
    let mut with_null_artwork = base_val.clone();
    with_null_artwork["symbols"][0]["artwork"] = serde_json::Value::Null;
    assert!(
        VisualKitManifest::from_canonical_json(&canonical_bytes(with_null_artwork)).is_err(),
        "artwork: null must be rejected"
    );

    // 5. "symbols[0].artwork.fit": null
    let mut with_null_fit = base_val;
    with_null_fit["symbols"][0]["artwork"]["fit"] = serde_json::Value::Null;
    assert!(
        VisualKitManifest::from_canonical_json(&canonical_bytes(with_null_fit)).is_err(),
        "fit: null must be rejected"
    );
}

#[test]
fn symbol_ids_follow_the_contract_rule() {
    let longest = "x".repeat(64);
    for id in ["A.B", "_A", "-A", ".A", "A", "wild_x2", longest.as_str()] {
        assert!(is_valid_symbol_id(id), "{id}");
        let bundle = sample_bundle(&[id]);
        let encoded = bundle.manifest.to_canonical_json().unwrap();
        assert_eq!(
            VisualKitManifest::from_canonical_json(&encoded).unwrap(),
            bundle.manifest
        );
    }
    let too_long = "x".repeat(65);
    for id in ["", "A B", "A/B", "é", "A\n", "=A", too_long.as_str()] {
        assert!(!is_valid_symbol_id(id), "{id:?}");
        let mut symbol = sample_bundle(&["A"]).manifest.symbols.remove(0);
        symbol.id = id.to_owned();
        assert_eq!(
            symbol.validate().unwrap_err().code(),
            "visual_kit_invalid_symbol_id"
        );
    }
}

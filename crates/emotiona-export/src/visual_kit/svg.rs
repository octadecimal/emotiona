//! Strict pure-Rust fail-closed SVG XML parser, allowlist validator, cycle
//! detector, and canonical UTF-8 XML re-serializer.

use std::collections::{BTreeMap, HashMap, HashSet};

use super::types::{AssetValidationError, MAX_ASSET_BYTES, MAX_ASSET_DIMENSION};

const MAX_SVG_DEPTH: usize = 16;
const MAX_SVG_ELEMENTS: usize = 512;
const MAX_SVG_ATTRS: usize = 32;
const MAX_VIEWBOX_COORD: f64 = 4096.0;
const MAX_NUMBER_ABS: f64 = 1_000_000.0;
const MAX_POINTS_NUMBERS: usize = 4096;
const MAX_DASHARRAY_ENTRIES: usize = 64;
const SVG_XMLNS: &str = "http://www.w3.org/2000/svg";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SvgTag {
    Svg,
    G,
    Defs,
    ClipPath,
    Mask,
    Path,
    Circle,
    Ellipse,
    Rect,
    Line,
    Polyline,
    Polygon,
    LinearGradient,
    RadialGradient,
    Stop,
}

impl SvgTag {
    fn from_name(name: &str) -> Option<Self> {
        match name {
            "svg" => Some(Self::Svg),
            "g" => Some(Self::G),
            "defs" => Some(Self::Defs),
            "clipPath" => Some(Self::ClipPath),
            "mask" => Some(Self::Mask),
            "path" => Some(Self::Path),
            "circle" => Some(Self::Circle),
            "ellipse" => Some(Self::Ellipse),
            "rect" => Some(Self::Rect),
            "line" => Some(Self::Line),
            "polyline" => Some(Self::Polyline),
            "polygon" => Some(Self::Polygon),
            "linearGradient" => Some(Self::LinearGradient),
            "radialGradient" => Some(Self::RadialGradient),
            "stop" => Some(Self::Stop),
            _ => None,
        }
    }

    const fn as_str(self) -> &'static str {
        match self {
            Self::Svg => "svg",
            Self::G => "g",
            Self::Defs => "defs",
            Self::ClipPath => "clipPath",
            Self::Mask => "mask",
            Self::Path => "path",
            Self::Circle => "circle",
            Self::Ellipse => "ellipse",
            Self::Rect => "rect",
            Self::Line => "line",
            Self::Polyline => "polyline",
            Self::Polygon => "polygon",
            Self::LinearGradient => "linearGradient",
            Self::RadialGradient => "radialGradient",
            Self::Stop => "stop",
        }
    }

    const fn allows_presentation_attrs(self) -> bool {
        matches!(
            self,
            Self::Svg
                | Self::G
                | Self::Mask
                | Self::Path
                | Self::Circle
                | Self::Ellipse
                | Self::Rect
                | Self::Line
                | Self::Polyline
                | Self::Polygon
        )
    }

    const fn allows_transform_and_clip(self) -> bool {
        matches!(
            self,
            Self::G
                | Self::ClipPath
                | Self::Mask
                | Self::Path
                | Self::Circle
                | Self::Ellipse
                | Self::Rect
                | Self::Line
                | Self::Polyline
                | Self::Polygon
        )
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RefKind {
    PaintServer,
    ClipPath,
    Mask,
}

struct RefEdge {
    from: usize,
    target_id: String,
    kind: RefKind,
}

struct SvgNode {
    tag: SvgTag,
    attrs: BTreeMap<String, String>,
    children: Vec<usize>,
}

/// Validates and canonically re-serializes an SVG asset.
///
/// Returns `(canonical_utf8_bytes, normalized_width, normalized_height)`.
/// Re-sanitizing the returned canonical bytes is strictly idempotent.
pub fn sanitize_svg(raw: &[u8]) -> Result<(Vec<u8>, u16, u16), AssetValidationError> {
    if raw.is_empty() {
        return Err(AssetValidationError::EmptyAsset);
    }
    if raw.len() > MAX_ASSET_BYTES {
        return Err(AssetValidationError::AssetTooLarge {
            bytes: raw.len(),
            max: MAX_ASSET_BYTES,
        });
    }

    let text = std::str::from_utf8(raw).map_err(|_| invalid_svg("SVG must be valid UTF-8"))?;
    let text = text.strip_prefix('\u{FEFF}').unwrap_or(text);

    for ch in text.chars() {
        let code = ch as u32;
        if (code < 0x20 && !matches!(ch, '\t' | '\n' | '\r')) || (0x7F..=0x9F).contains(&code) {
            return Err(invalid_svg("SVG contains disallowed control characters"));
        }
    }

    let mut parser = Parser::new(text);
    parser.consume_optional_xml_decl()?;
    parser.skip_ws_and_comments()?;

    if !parser.starts_with("<") || parser.starts_with("</") {
        return Err(invalid_svg(
            "SVG document must start with a root <svg> element",
        ));
    }

    let root_idx = parser.parse_element(None, 1)?;
    if parser.nodes[root_idx].tag != SvgTag::Svg {
        return Err(invalid_svg("SVG root element must be <svg>"));
    }

    parser.skip_ws_and_comments()?;
    if !parser.is_eof() {
        return Err(invalid_svg("unexpected trailing content after root </svg>"));
    }

    let (width, height) = validate_and_normalize_tree(&mut parser.nodes, root_idx)?;

    let mut output = String::with_capacity(text.len().min(MAX_ASSET_BYTES));
    serialize_node(&parser.nodes, root_idx, &mut output);
    let canonical = output.into_bytes();
    if canonical.len() > MAX_ASSET_BYTES {
        return Err(AssetValidationError::AssetTooLarge {
            bytes: canonical.len(),
            max: MAX_ASSET_BYTES,
        });
    }

    Ok((canonical, width, height))
}

struct Parser<'a> {
    src: &'a str,
    pos: usize,
    element_count: usize,
    nodes: Vec<SvgNode>,
}

impl<'a> Parser<'a> {
    fn new(src: &'a str) -> Self {
        Self {
            src,
            pos: 0,
            element_count: 0,
            nodes: Vec::new(),
        }
    }

    fn rest(&self) -> &'a str {
        &self.src[self.pos..]
    }

    fn is_eof(&self) -> bool {
        self.pos >= self.src.len()
    }

    fn starts_with(&self, prefix: &str) -> bool {
        self.rest().starts_with(prefix)
    }

    fn bump(&mut self, n: usize) {
        self.pos += n;
    }

    fn skip_ws(&mut self) {
        while let Some(&b) = self.rest().as_bytes().first() {
            if matches!(b, b' ' | b'\t' | b'\n' | b'\r') {
                self.pos += 1;
            } else {
                break;
            }
        }
    }

    fn consume_optional_xml_decl(&mut self) -> Result<(), AssetValidationError> {
        if !self.starts_with("<?xml") {
            return Ok(());
        }
        let after = &self.rest()["<?xml".len()..];
        let Some(&next) = after.as_bytes().first() else {
            return Err(invalid_svg("unterminated XML declaration"));
        };
        if !matches!(next, b' ' | b'\t' | b'\n' | b'\r') {
            return Err(invalid_svg("processing instructions are not allowed"));
        }
        let Some(end_rel) = after.find("?>") else {
            return Err(invalid_svg("unterminated XML declaration"));
        };
        let body = &after[..end_rel];
        if body.contains('<') {
            return Err(invalid_svg("malformed XML declaration"));
        }
        self.bump("<?xml".len() + end_rel + 2);
        Ok(())
    }

    fn skip_ws_and_comments(&mut self) -> Result<(), AssetValidationError> {
        loop {
            self.skip_ws();
            if self.starts_with("<!--") {
                self.consume_comment()?;
            } else if self.starts_with("<!") {
                return Err(invalid_svg(
                    "DTD, ENTITY, CDATA, and other XML declarations are forbidden",
                ));
            } else if self.starts_with("<?") {
                return Err(invalid_svg("XML processing instructions are forbidden"));
            } else {
                return Ok(());
            }
        }
    }

    fn consume_comment(&mut self) -> Result<(), AssetValidationError> {
        self.bump(4); // "<!--"
        let Some(end_rel) = self.rest().find("-->") else {
            return Err(invalid_svg("unterminated XML comment"));
        };
        let body = &self.rest()[..end_rel];
        if body.contains("--") || body.ends_with('-') {
            return Err(invalid_svg("XML comment cannot contain '--'"));
        }
        self.bump(end_rel + 3);
        Ok(())
    }

    fn parse_name(&mut self, allow_colon: bool) -> Result<&'a str, AssetValidationError> {
        let start = self.pos;
        let bytes = self.rest().as_bytes();
        let Some(&first) = bytes.first() else {
            return Err(invalid_svg("expected XML name"));
        };
        if !(first.is_ascii_alphabetic() || first == b'_') {
            return Err(invalid_svg("invalid XML name start character"));
        }
        let mut len = 1usize;
        while len < bytes.len() {
            let b = bytes[len];
            if b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.') {
                len += 1;
            } else if b == b':' {
                if !allow_colon {
                    return Err(invalid_svg(
                        "namespace-prefixed elements and attributes are forbidden",
                    ));
                }
                len += 1;
            } else {
                break;
            }
        }
        self.pos += len;
        Ok(&self.src[start..self.pos])
    }

    fn parse_attributes(
        &mut self,
        allow_colon: bool,
    ) -> Result<(BTreeMap<String, String>, bool), AssetValidationError> {
        let mut attrs = BTreeMap::new();
        loop {
            let ws_before = self.pos;
            self.skip_ws();
            if self.starts_with("/>") {
                self.bump(2);
                return Ok((attrs, true));
            }
            if self.starts_with(">") {
                self.bump(1);
                return Ok((attrs, false));
            }
            if self.is_eof() {
                return Err(invalid_svg("unterminated start tag"));
            }
            if self.pos == ws_before {
                return Err(invalid_svg("expected whitespace before attribute name"));
            }
            if attrs.len() >= MAX_SVG_ATTRS {
                return Err(invalid_svg(format!(
                    "element exceeds maximum of {MAX_SVG_ATTRS} attributes"
                )));
            }

            let name = self.parse_name(allow_colon)?;
            self.skip_ws();
            if !self.starts_with("=") {
                return Err(invalid_svg("expected '=' after attribute name"));
            }
            self.bump(1);
            self.skip_ws();

            let quote = match self.rest().as_bytes().first() {
                Some(&b'"') => '"',
                Some(&b'\'') => '\'',
                _ => return Err(invalid_svg("expected quoted attribute value")),
            };
            self.bump(1);

            let Some(rel_end) = self.rest().find(quote) else {
                return Err(invalid_svg("unterminated attribute value"));
            };
            let raw_val = &self.rest()[..rel_end];
            if raw_val.contains('<') {
                return Err(invalid_svg(
                    "unescaped '<' is forbidden in attribute values",
                ));
            }
            self.bump(rel_end + 1);

            let decoded = decode_xml_entities(raw_val, true)?;
            if attrs.insert(name.to_owned(), decoded).is_some() {
                return Err(invalid_svg(format!("duplicate attribute '{name}'")));
            }
        }
    }

    fn parse_element(
        &mut self,
        parent_tag: Option<SvgTag>,
        depth: usize,
    ) -> Result<usize, AssetValidationError> {
        if depth > MAX_SVG_DEPTH {
            return Err(invalid_svg(format!(
                "SVG nesting depth exceeds maximum {MAX_SVG_DEPTH}"
            )));
        }
        self.element_count += 1;
        if self.element_count > MAX_SVG_ELEMENTS {
            return Err(invalid_svg(format!(
                "SVG element count exceeds maximum {MAX_SVG_ELEMENTS}"
            )));
        }

        if !self.starts_with("<")
            || self.starts_with("</")
            || self.starts_with("<!")
            || self.starts_with("<?")
        {
            return Err(invalid_svg("expected XML start tag"));
        }
        self.bump(1);

        let tag_name = self.parse_name(false)?;
        let Some(tag) = SvgTag::from_name(tag_name) else {
            return Err(invalid_svg(format!("disallowed SVG element <{tag_name}>")));
        };
        if parent_tag.is_none() && tag != SvgTag::Svg {
            return Err(invalid_svg("SVG root element must be <svg>"));
        }
        if parent_tag.is_some() && tag == SvgTag::Svg {
            return Err(invalid_svg("nested <svg> elements are forbidden"));
        }
        if tag == SvgTag::Stop
            && !matches!(
                parent_tag,
                Some(SvgTag::LinearGradient | SvgTag::RadialGradient)
            )
        {
            return Err(invalid_svg(
                "<stop> is only allowed inside <linearGradient> or <radialGradient>",
            ));
        }

        let (attrs, self_closing) = self.parse_attributes(false)?;
        let node_idx = self.nodes.len();
        self.nodes.push(SvgNode {
            tag,
            attrs,
            children: Vec::new(),
        });

        if self_closing {
            return Ok(node_idx);
        }

        loop {
            self.skip_ws_and_comments()?;
            if self.is_eof() {
                return Err(invalid_svg(format!("unclosed element <{}>", tag.as_str())));
            }
            if self.starts_with("</") {
                self.consume_end_tag(tag.as_str(), false)?;
                return Ok(node_idx);
            }
            if self.starts_with("<") {
                if self.peek_is_benign_metadata_tag() {
                    self.skip_benign_metadata_subtree(depth + 1)?;
                    continue;
                }
                let child_idx = self.parse_element(Some(tag), depth + 1)?;
                self.nodes[node_idx].children.push(child_idx);
            } else {
                return Err(invalid_svg(format!(
                    "non-whitespace text content is forbidden inside <{}>",
                    tag.as_str()
                )));
            }
        }
    }

    fn peek_is_benign_metadata_tag(&self) -> bool {
        let rest = self.rest();
        for name in ["title", "desc", "metadata"] {
            if let Some(after) = rest.strip_prefix('<').and_then(|s| s.strip_prefix(name))
                && matches!(
                    after.as_bytes().first(),
                    Some(b' ' | b'\t' | b'\n' | b'\r' | b'>' | b'/')
                )
            {
                return true;
            }
        }
        false
    }

    fn skip_benign_metadata_subtree(&mut self, depth: usize) -> Result<(), AssetValidationError> {
        if depth > MAX_SVG_DEPTH {
            return Err(invalid_svg(format!(
                "SVG nesting depth exceeds maximum {MAX_SVG_DEPTH}"
            )));
        }
        self.element_count += 1;
        if self.element_count > MAX_SVG_ELEMENTS {
            return Err(invalid_svg(format!(
                "SVG element count exceeds maximum {MAX_SVG_ELEMENTS}"
            )));
        }

        self.bump(1); // '<'
        let tag_name = self.parse_name(true)?;
        let local_name = tag_name.rsplit(':').next().unwrap_or(tag_name);
        if local_name.eq_ignore_ascii_case("script")
            || local_name.eq_ignore_ascii_case("foreignObject")
            || local_name.eq_ignore_ascii_case("iframe")
            || local_name.eq_ignore_ascii_case("object")
            || local_name.eq_ignore_ascii_case("embed")
        {
            return Err(invalid_svg(format!(
                "disallowed element <{tag_name}> inside metadata subtree"
            )));
        }
        let (attrs, self_closing) = self.parse_attributes(true)?;
        for name in attrs.keys() {
            if name.len() >= 2 && name[..2].eq_ignore_ascii_case("on") {
                return Err(invalid_svg(format!(
                    "event handler attribute '{name}' is forbidden"
                )));
            }
        }
        if self_closing {
            return Ok(());
        }

        loop {
            if self.is_eof() {
                return Err(invalid_svg(format!(
                    "unclosed metadata element <{tag_name}>"
                )));
            }
            if self.starts_with("<!--") {
                self.consume_comment()?;
            } else if self.starts_with("<!") {
                return Err(invalid_svg(
                    "DTD, ENTITY, CDATA, and other XML declarations are forbidden",
                ));
            } else if self.starts_with("<?") {
                return Err(invalid_svg("XML processing instructions are forbidden"));
            } else if self.starts_with("</") {
                self.consume_end_tag(tag_name, true)?;
                return Ok(());
            } else if self.starts_with("<") {
                self.skip_benign_metadata_subtree(depth + 1)?;
            } else {
                let next_lt = self.rest().find('<').unwrap_or(self.rest().len());
                let text_chunk = &self.rest()[..next_lt];
                // Still validate entities so malformed/surrogate/control refs fail closed.
                let _ = decode_xml_entities(text_chunk, false)?;
                self.bump(next_lt);
            }
        }
    }

    fn consume_end_tag(
        &mut self,
        expected: &str,
        allow_colon: bool,
    ) -> Result<(), AssetValidationError> {
        self.bump(2); // "</"
        let end_name = self.parse_name(allow_colon)?;
        self.skip_ws();
        if !self.starts_with(">") {
            return Err(invalid_svg("expected '>' to close end tag"));
        }
        self.bump(1);
        if end_name != expected {
            return Err(invalid_svg(format!(
                "mismatched closing tag </{end_name}> for <{expected}>"
            )));
        }
        Ok(())
    }
}

fn decode_xml_entities(raw: &str, normalize_attr_ws: bool) -> Result<String, AssetValidationError> {
    let mut out = String::with_capacity(raw.len());
    let mut i = 0usize;
    let bytes = raw.as_bytes();

    while i < bytes.len() {
        let b = bytes[i];
        if b == b'&' {
            let rest = &raw[i + 1..];
            let Some(semi) = rest.find(';') else {
                return Err(invalid_svg("unterminated XML entity reference"));
            };
            let entity = &rest[..semi];
            if let Some(hex) = entity.strip_prefix("#x") {
                if hex.is_empty() || hex.len() > 6 || !hex.bytes().all(|c| c.is_ascii_hexdigit()) {
                    return Err(invalid_svg("invalid hexadecimal XML character reference"));
                }
                let code = u32::from_str_radix(hex, 16)
                    .map_err(|_| invalid_svg("invalid hexadecimal XML character reference"))?;
                let ch = validate_numeric_char_ref(code)?;
                out.push(ch);
            } else if let Some(dec) = entity.strip_prefix('#') {
                if dec.is_empty() || dec.len() > 7 || !dec.bytes().all(|c| c.is_ascii_digit()) {
                    return Err(invalid_svg("invalid decimal XML character reference"));
                }
                let code = dec
                    .parse::<u32>()
                    .map_err(|_| invalid_svg("invalid decimal XML character reference"))?;
                let ch = validate_numeric_char_ref(code)?;
                out.push(ch);
            } else {
                let decoded = match entity {
                    "lt" => '<',
                    "gt" => '>',
                    "amp" => '&',
                    "quot" => '"',
                    "apos" => '\'',
                    _ => {
                        return Err(invalid_svg(format!(
                            "unknown or disallowed XML entity '&{entity};'"
                        )));
                    }
                };
                out.push(decoded);
            }
            i += 1 + semi + 1;
        } else if normalize_attr_ws && matches!(b, b'\t' | b'\n' | b'\r') {
            out.push(' ');
            i += 1;
        } else {
            let ch = raw[i..]
                .chars()
                .next()
                .ok_or_else(|| invalid_svg("invalid UTF-8"))?;
            out.push(ch);
            i += ch.len_utf8();
        }
    }

    Ok(out)
}

fn validate_numeric_char_ref(code: u32) -> Result<char, AssetValidationError> {
    if code == 0 || code > 0x10_FFFF || (0xD800..=0xDFFF).contains(&code) {
        return Err(invalid_svg(
            "invalid or surrogate XML numeric character reference",
        ));
    }
    if code < 0x20 || (0x7F..=0x9F).contains(&code) {
        return Err(invalid_svg(
            "C0/C1/NUL control numeric character references are forbidden",
        ));
    }
    char::from_u32(code)
        .ok_or_else(|| invalid_svg("invalid Unicode scalar in XML character reference"))
}

fn validate_and_normalize_tree(
    nodes: &mut [SvgNode],
    root_idx: usize,
) -> Result<(u16, u16), AssetValidationError> {
    let mut id_to_node: HashMap<String, usize> = HashMap::new();
    let mut ref_edges: Vec<RefEdge> = Vec::new();
    let mut root_view_box: Option<(f64, f64, f64, f64)> = None;
    let mut root_width: Option<RootLength> = None;
    let mut root_height: Option<RootLength> = None;

    for (idx, node) in nodes.iter_mut().enumerate() {
        let mut normalized_attrs = BTreeMap::new();
        for (name, raw_value) in std::mem::take(&mut node.attrs) {
            let trimmed = raw_value.trim();

            if name == "xmlns" {
                if node.tag != SvgTag::Svg {
                    return Err(invalid_svg("xmlns is only allowed on root <svg>"));
                }
                if trimmed != SVG_XMLNS {
                    return Err(invalid_svg(
                        "root <svg> xmlns must be http://www.w3.org/2000/svg",
                    ));
                }
                continue;
            }

            if name.len() >= 2 && name[..2].eq_ignore_ascii_case("on") {
                return Err(invalid_svg(format!(
                    "event handler attribute '{name}' is forbidden"
                )));
            }
            if name == "style" || name == "href" || name.contains(':') {
                return Err(invalid_svg(format!("attribute '{name}' is forbidden")));
            }

            reject_forbidden_uri(trimmed)?;

            if name == "id" {
                if !is_valid_svg_id(trimmed) {
                    return Err(invalid_svg(format!("invalid SVG id '{trimmed}'")));
                }
                if id_to_node.insert(trimmed.to_owned(), idx).is_some() {
                    return Err(invalid_svg(format!("duplicate SVG id '{trimmed}'")));
                }
                normalized_attrs.insert(name, trimmed.to_owned());
                continue;
            }

            if node.tag == SvgTag::Svg {
                match name.as_str() {
                    "viewBox" => {
                        root_view_box = Some(parse_view_box(trimmed)?);
                        continue;
                    }
                    "width" => {
                        root_width = Some(parse_root_length(trimmed)?);
                        continue;
                    }
                    "height" => {
                        root_height = Some(parse_root_length(trimmed)?);
                        continue;
                    }
                    _ => {}
                }
            }

            validate_element_attribute(node.tag, &name, trimmed, idx, &mut ref_edges)?;
            normalized_attrs.insert(name, trimmed.to_owned());
        }
        node.attrs = normalized_attrs;
    }

    let (out_w, out_h, canonical_view_box) =
        normalize_root_dimensions(root_view_box, root_width, root_height)?;
    {
        let root = &mut nodes[root_idx];
        root.attrs.insert("xmlns".to_owned(), SVG_XMLNS.to_owned());
        root.attrs.insert("viewBox".to_owned(), canonical_view_box);
        root.attrs.insert("width".to_owned(), out_w.to_string());
        root.attrs.insert("height".to_owned(), out_h.to_string());
    }

    // Validate all url(#id) target kinds and build directed dependency graph.
    let mut graph: Vec<Vec<usize>> = nodes.iter().map(|n| n.children.clone()).collect();
    for edge in ref_edges {
        let Some(&target_idx) = id_to_node.get(&edge.target_id) else {
            return Err(invalid_svg(format!(
                "unresolved local reference url(#{})",
                edge.target_id
            )));
        };
        let target_tag = nodes[target_idx].tag;
        let kind_ok = match edge.kind {
            RefKind::PaintServer => {
                matches!(target_tag, SvgTag::LinearGradient | SvgTag::RadialGradient)
            }
            RefKind::ClipPath => target_tag == SvgTag::ClipPath,
            RefKind::Mask => target_tag == SvgTag::Mask,
        };
        if !kind_ok {
            return Err(invalid_svg(format!(
                "url(#{}) points to <{}> which is invalid for this attribute",
                edge.target_id,
                target_tag.as_str()
            )));
        }
        graph[edge.from].push(target_idx);
    }

    detect_cycles(&graph)?;

    Ok((out_w, out_h))
}

fn detect_cycles(graph: &[Vec<usize>]) -> Result<(), AssetValidationError> {
    // 0 = unvisited, 1 = visiting (on active DFS stack), 2 = done
    let mut state = vec![0u8; graph.len()];
    for start in 0..graph.len() {
        if state[start] != 0 {
            continue;
        }
        let mut stack: Vec<(usize, usize)> = vec![(start, 0)];
        state[start] = 1;
        while let Some((node, next_edge)) = stack.last_mut() {
            let current = *node;
            if *next_edge < graph[current].len() {
                let neighbor = graph[current][*next_edge];
                *next_edge += 1;
                match state[neighbor] {
                    1 => {
                        return Err(invalid_svg(
                            "cyclic url(#id) reference detected across SVG elements",
                        ));
                    }
                    0 => {
                        state[neighbor] = 1;
                        stack.push((neighbor, 0));
                    }
                    _ => {}
                }
            } else {
                state[current] = 2;
                stack.pop();
            }
        }
    }
    Ok(())
}

#[derive(Clone, Copy, Debug)]
enum RootLength {
    Pixels(f64),
    FullPercent,
}

fn parse_root_length(val: &str) -> Result<RootLength, AssetValidationError> {
    if val == "100%" {
        return Ok(RootLength::FullPercent);
    }
    let num_str = val.strip_suffix("px").unwrap_or(val);
    let num = parse_finite_number(num_str)?;
    if num <= 0.0 {
        return Err(AssetValidationError::InvalidDimensions {
            width: 0,
            height: 0,
            max: MAX_ASSET_DIMENSION,
        });
    }
    Ok(RootLength::Pixels(num))
}

fn parse_view_box(val: &str) -> Result<(f64, f64, f64, f64), AssetValidationError> {
    let nums = parse_number_list(val, 4)?;
    if nums.len() != 4 {
        return Err(invalid_svg("viewBox must contain exactly 4 finite numbers"));
    }
    let (min_x, min_y, width, height) = (nums[0], nums[1], nums[2], nums[3]);
    if !(-MAX_VIEWBOX_COORD..=MAX_VIEWBOX_COORD).contains(&min_x)
        || !(-MAX_VIEWBOX_COORD..=MAX_VIEWBOX_COORD).contains(&min_y)
        || !(width > 0.0 && width <= MAX_VIEWBOX_COORD)
        || !(height > 0.0 && height <= MAX_VIEWBOX_COORD)
    {
        return Err(invalid_svg(
            "viewBox coordinates must have min-x/min-y in [-4096, 4096] and 0 < width, height <= 4096",
        ));
    }
    Ok((min_x, min_y, width, height))
}

fn normalize_root_dimensions(
    view_box: Option<(f64, f64, f64, f64)>,
    width: Option<RootLength>,
    height: Option<RootLength>,
) -> Result<(u16, u16, String), AssetValidationError> {
    let max_dim = f64::from(MAX_ASSET_DIMENSION);

    match view_box {
        Some((vx, vy, vw, vh)) => {
            let explicit_w = match width {
                Some(RootLength::Pixels(w)) => {
                    if w > max_dim {
                        return Err(AssetValidationError::InvalidDimensions {
                            width: w.ceil().min(f64::from(u32::MAX)) as u32,
                            height: vh.ceil().min(f64::from(u32::MAX)) as u32,
                            max: MAX_ASSET_DIMENSION,
                        });
                    }
                    Some(w)
                }
                Some(RootLength::FullPercent) | None => None,
            };
            let explicit_h = match height {
                Some(RootLength::Pixels(h)) => {
                    if h > max_dim {
                        return Err(AssetValidationError::InvalidDimensions {
                            width: vw.ceil().min(f64::from(u32::MAX)) as u32,
                            height: h.ceil().min(f64::from(u32::MAX)) as u32,
                            max: MAX_ASSET_DIMENSION,
                        });
                    }
                    Some(h)
                }
                Some(RootLength::FullPercent) | None => None,
            };

            let (out_w, out_h) = match (explicit_w, explicit_h) {
                (Some(w), Some(h)) => (round_clamped_dim(w), round_clamped_dim(h)),
                (Some(w), None) => {
                    let derived_h = w * (vh / vw);
                    if derived_h > max_dim {
                        return Err(AssetValidationError::InvalidDimensions {
                            width: round_clamped_dim(w) as u32,
                            height: derived_h.ceil().min(f64::from(u32::MAX)) as u32,
                            max: MAX_ASSET_DIMENSION,
                        });
                    }
                    (round_clamped_dim(w), round_clamped_dim(derived_h))
                }
                (None, Some(h)) => {
                    let derived_w = h * (vw / vh);
                    if derived_w > max_dim {
                        return Err(AssetValidationError::InvalidDimensions {
                            width: derived_w.ceil().min(f64::from(u32::MAX)) as u32,
                            height: round_clamped_dim(h) as u32,
                            max: MAX_ASSET_DIMENSION,
                        });
                    }
                    (round_clamped_dim(derived_w), round_clamped_dim(h))
                }
                (None, None) => {
                    if vw <= max_dim && vh <= max_dim {
                        (round_clamped_dim(vw), round_clamped_dim(vh))
                    } else {
                        let scale = max_dim / vw.max(vh);
                        (round_clamped_dim(vw * scale), round_clamped_dim(vh * scale))
                    }
                }
            };

            let vb = format!(
                "{} {} {} {}",
                format_svg_number(vx),
                format_svg_number(vy),
                format_svg_number(vw),
                format_svg_number(vh)
            );
            Ok((out_w, out_h, vb))
        }
        None => {
            let (Some(RootLength::Pixels(w)), Some(RootLength::Pixels(h))) = (width, height) else {
                return Err(invalid_svg(
                    "root <svg> requires explicit viewBox or positive numeric width and height",
                ));
            };
            if w > max_dim || h > max_dim {
                return Err(AssetValidationError::InvalidDimensions {
                    width: w.ceil().min(f64::from(u32::MAX)) as u32,
                    height: h.ceil().min(f64::from(u32::MAX)) as u32,
                    max: MAX_ASSET_DIMENSION,
                });
            }
            let out_w = round_clamped_dim(w);
            let out_h = round_clamped_dim(h);
            let vb = format!("0 0 {} {}", format_svg_number(w), format_svg_number(h));
            Ok((out_w, out_h, vb))
        }
    }
}

fn round_clamped_dim(v: f64) -> u16 {
    v.round().clamp(1.0, f64::from(MAX_ASSET_DIMENSION)) as u16
}

fn format_svg_number(v: f64) -> String {
    let v = if v == 0.0 { 0.0 } else { v };
    if v.fract() == 0.0 && v.abs() <= 1e12 {
        format!("{}", v as i64)
    } else {
        v.to_string()
    }
}

fn validate_element_attribute(
    tag: SvgTag,
    name: &str,
    val: &str,
    node_idx: usize,
    ref_edges: &mut Vec<RefEdge>,
) -> Result<(), AssetValidationError> {
    if tag.allows_transform_and_clip() {
        match name {
            "transform" => return validate_transform(val),
            "clip-path" => {
                if val != "none" {
                    let target = parse_local_url_ref(val)?;
                    ref_edges.push(RefEdge {
                        from: node_idx,
                        target_id: target,
                        kind: RefKind::ClipPath,
                    });
                }
                return Ok(());
            }
            "mask" if tag != SvgTag::ClipPath => {
                if val != "none" {
                    let target = parse_local_url_ref(val)?;
                    ref_edges.push(RefEdge {
                        from: node_idx,
                        target_id: target,
                        kind: RefKind::Mask,
                    });
                }
                return Ok(());
            }
            _ => {}
        }
    }

    if tag.allows_presentation_attrs() {
        match name {
            "fill" | "stroke" => {
                if let Some(target) = validate_paint(val)? {
                    ref_edges.push(RefEdge {
                        from: node_idx,
                        target_id: target,
                        kind: RefKind::PaintServer,
                    });
                }
                return Ok(());
            }
            "opacity" | "fill-opacity" | "stroke-opacity" => return validate_unit_interval(val),
            "fill-rule" | "clip-rule" => {
                return validate_enum(name, val, &["nonzero", "evenodd"]);
            }
            "stroke-width" => return validate_length_or_percent(val, false),
            "stroke-linecap" => return validate_enum(name, val, &["butt", "round", "square"]),
            "stroke-linejoin" => return validate_enum(name, val, &["miter", "round", "bevel"]),
            "stroke-miterlimit" => {
                let n = parse_finite_number(val)?;
                if !(1.0..=1000.0).contains(&n) {
                    return Err(invalid_svg("stroke-miterlimit must be in 1..=1000"));
                }
                return Ok(());
            }
            "stroke-dasharray" => return validate_dasharray(val),
            "stroke-dashoffset" => return validate_length_or_percent(val, true),
            "color" => return validate_color(val),
            "visibility" => return validate_enum(name, val, &["visible", "hidden", "collapse"]),
            "display" => return validate_enum(name, val, &["inline", "block", "none"]),
            "vector-effect" => return validate_enum(name, val, &["none", "non-scaling-stroke"]),
            "shape-rendering" => {
                return validate_enum(
                    name,
                    val,
                    &["auto", "optimizeSpeed", "crispEdges", "geometricPrecision"],
                );
            }
            "paint-order" => return validate_paint_order(val),
            _ => {}
        }
    }

    match (tag, name) {
        (SvgTag::Svg, "preserveAspectRatio") => validate_preserve_aspect_ratio(val),
        (SvgTag::ClipPath, "clipPathUnits") => {
            validate_enum(name, val, &["userSpaceOnUse", "objectBoundingBox"])
        }
        (SvgTag::Mask, "maskUnits" | "maskContentUnits") => {
            validate_enum(name, val, &["userSpaceOnUse", "objectBoundingBox"])
        }
        (SvgTag::Mask, "x" | "y") => validate_length_or_percent(val, true),
        (SvgTag::Mask, "width" | "height") => validate_length_or_percent(val, false),
        (SvgTag::Path, "d") => validate_path_data(val),
        (
            SvgTag::Path
            | SvgTag::Circle
            | SvgTag::Ellipse
            | SvgTag::Rect
            | SvgTag::Line
            | SvgTag::Polyline
            | SvgTag::Polygon,
            "pathLength",
        ) => {
            let n = parse_finite_number(val)?;
            if n < 0.0 {
                return Err(invalid_svg("pathLength must be non-negative"));
            }
            Ok(())
        }
        (SvgTag::Circle, "cx" | "cy") => validate_length_or_percent(val, true),
        (SvgTag::Circle, "r") => validate_length_or_percent(val, false),
        (SvgTag::Ellipse, "cx" | "cy") => validate_length_or_percent(val, true),
        (SvgTag::Ellipse, "rx" | "ry") => validate_length_or_percent(val, false),
        (SvgTag::Rect, "x" | "y") => validate_length_or_percent(val, true),
        (SvgTag::Rect, "width" | "height" | "rx" | "ry") => validate_length_or_percent(val, false),
        (SvgTag::Line, "x1" | "y1" | "x2" | "y2") => validate_length_or_percent(val, true),
        (SvgTag::Polyline | SvgTag::Polygon, "points") => validate_points(val),
        (SvgTag::LinearGradient, "x1" | "y1" | "x2" | "y2") => {
            validate_length_or_percent(val, true)
        }
        (SvgTag::RadialGradient, "cx" | "cy" | "fx" | "fy") => {
            validate_length_or_percent(val, true)
        }
        (SvgTag::RadialGradient, "r" | "fr") => validate_length_or_percent(val, false),
        (SvgTag::LinearGradient | SvgTag::RadialGradient, "gradientUnits") => {
            validate_enum(name, val, &["userSpaceOnUse", "objectBoundingBox"])
        }
        (SvgTag::LinearGradient | SvgTag::RadialGradient, "gradientTransform") => {
            validate_transform(val)
        }
        (SvgTag::LinearGradient | SvgTag::RadialGradient, "spreadMethod") => {
            validate_enum(name, val, &["pad", "reflect", "repeat"])
        }
        (SvgTag::Stop, "offset" | "stop-opacity") => validate_unit_interval(val),
        (SvgTag::Stop, "stop-color") => validate_color(val),
        _ => Err(invalid_svg(format!(
            "attribute '{name}' is not allowed on <{}>",
            tag.as_str()
        ))),
    }
}

fn reject_forbidden_uri(val: &str) -> Result<(), AssetValidationError> {
    let lower = val.to_ascii_lowercase();
    let compact: String = lower.chars().filter(|c| !c.is_ascii_whitespace()).collect();
    for needle in [
        "http://",
        "https://",
        "data:",
        "javascript:",
        "vbscript:",
        "//",
    ] {
        if lower.contains(needle) || compact.contains(needle) {
            return Err(invalid_svg(format!(
                "forbidden URI pattern '{needle}' in SVG attribute"
            )));
        }
    }
    Ok(())
}

fn is_valid_svg_id(val: &str) -> bool {
    let bytes = val.as_bytes();
    (1..=64).contains(&bytes.len())
        && bytes[0].is_ascii_alphabetic()
        && bytes[1..]
            .iter()
            .all(|&b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

fn parse_local_url_ref(val: &str) -> Result<String, AssetValidationError> {
    let Some(inner) = val.strip_prefix("url(#").and_then(|s| s.strip_suffix(')')) else {
        return Err(invalid_svg(format!(
            "invalid reference '{val}'; expected local url(#id)"
        )));
    };
    if !is_valid_svg_id(inner) {
        return Err(invalid_svg(format!("invalid local reference id '{inner}'")));
    }
    Ok(inner.to_owned())
}

fn validate_paint(val: &str) -> Result<Option<String>, AssetValidationError> {
    if val == "none" {
        return Ok(None);
    }
    if val.starts_with("url(") {
        return Ok(Some(parse_local_url_ref(val)?));
    }
    validate_color(val)?;
    Ok(None)
}

fn validate_color(val: &str) -> Result<(), AssetValidationError> {
    if val.eq_ignore_ascii_case("currentColor") {
        return Ok(());
    }
    if let Some(hex) = val.strip_prefix('#') {
        if (hex.len() == 3 || hex.len() == 6) && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Ok(());
        }
        return Err(invalid_svg(format!("invalid hex color '{val}'")));
    }
    let lower = val.to_ascii_lowercase();
    if let Some(inner) = lower.strip_prefix("rgb(").and_then(|s| s.strip_suffix(')')) {
        return validate_rgb_args(inner, false);
    }
    if let Some(inner) = lower
        .strip_prefix("rgba(")
        .and_then(|s| s.strip_suffix(')'))
    {
        return validate_rgb_args(inner, true);
    }
    if CSS_NAMED_COLORS.binary_search(&lower.as_str()).is_ok() {
        return Ok(());
    }
    Err(invalid_svg(format!("disallowed or invalid color '{val}'")))
}

fn validate_rgb_args(inner: &str, with_alpha: bool) -> Result<(), AssetValidationError> {
    let parts: Vec<&str> = inner.split(',').map(str::trim).collect();
    let expected = if with_alpha { 4 } else { 3 };
    if parts.len() != expected {
        return Err(invalid_svg("invalid rgb/rgba channel count"));
    }
    for channel in &parts[..3] {
        if let Some(pct) = channel.strip_suffix('%') {
            let n = parse_finite_number(pct)?;
            if !(0.0..=100.0).contains(&n) {
                return Err(invalid_svg("rgb percentage channel out of 0..=100 range"));
            }
        } else {
            if channel.is_empty() || !channel.bytes().all(|b| b.is_ascii_digit()) {
                return Err(invalid_svg("rgb integer channel must be 0..=255"));
            }
            let n = channel
                .parse::<u16>()
                .map_err(|_| invalid_svg("rgb integer channel must be 0..=255"))?;
            if n > 255 {
                return Err(invalid_svg("rgb integer channel must be 0..=255"));
            }
        }
    }
    if with_alpha {
        validate_unit_interval(parts[3])?;
    }
    Ok(())
}

fn validate_unit_interval(val: &str) -> Result<(), AssetValidationError> {
    if let Some(pct) = val.strip_suffix('%') {
        let n = parse_finite_number(pct)?;
        if !(0.0..=100.0).contains(&n) {
            return Err(invalid_svg("percentage must be in 0%..=100%"));
        }
        Ok(())
    } else {
        let n = parse_finite_number(val)?;
        if !(0.0..=1.0).contains(&n) {
            return Err(invalid_svg("numeric value must be in 0..=1"));
        }
        Ok(())
    }
}

fn validate_length_or_percent(val: &str, allow_negative: bool) -> Result<(), AssetValidationError> {
    let num_str = val
        .strip_suffix("px")
        .or_else(|| val.strip_suffix('%'))
        .unwrap_or(val);
    let n = parse_finite_number(num_str)?;
    if !allow_negative && n < 0.0 {
        return Err(invalid_svg(format!("length '{val}' must be non-negative")));
    }
    Ok(())
}

fn validate_dasharray(val: &str) -> Result<(), AssetValidationError> {
    if val == "none" {
        return Ok(());
    }
    let bytes = val.as_bytes();
    let mut i = 0usize;
    let mut count = 0usize;
    while i < bytes.len() {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        if count > 0 && bytes[i] == b',' {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i >= bytes.len() || bytes[i] == b',' {
                return Err(invalid_svg("invalid stroke-dasharray comma syntax"));
            }
        } else if count == 0 && bytes[i] == b',' {
            return Err(invalid_svg("leading comma in stroke-dasharray"));
        }
        let start = i;
        while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b',' {
            i += 1;
        }
        let token = &val[start..i];
        validate_length_or_percent(token, false)?;
        count += 1;
        if count > MAX_DASHARRAY_ENTRIES {
            return Err(invalid_svg("stroke-dasharray exceeds maximum entry count"));
        }
    }
    if count == 0 {
        return Err(invalid_svg("empty stroke-dasharray"));
    }
    Ok(())
}

fn validate_paint_order(val: &str) -> Result<(), AssetValidationError> {
    if val == "normal" {
        return Ok(());
    }
    let mut seen = HashSet::new();
    let mut count = 0usize;
    for tok in val.split_ascii_whitespace() {
        if !matches!(tok, "fill" | "stroke" | "markers") || !seen.insert(tok) {
            return Err(invalid_svg("invalid paint-order value"));
        }
        count += 1;
    }
    if count == 0 {
        return Err(invalid_svg("empty paint-order value"));
    }
    Ok(())
}

fn validate_preserve_aspect_ratio(val: &str) -> Result<(), AssetValidationError> {
    let tokens: Vec<&str> = val.split_ascii_whitespace().collect();
    match tokens.as_slice() {
        ["none"] => Ok(()),
        [align] => validate_align(align),
        [align, meet_or_slice] => {
            validate_align(align)?;
            validate_enum("preserveAspectRatio", meet_or_slice, &["meet", "slice"])
        }
        _ => Err(invalid_svg("invalid preserveAspectRatio value")),
    }
}

fn validate_align(val: &str) -> Result<(), AssetValidationError> {
    validate_enum(
        "preserveAspectRatio",
        val,
        &[
            "xMinYMin", "xMidYMin", "xMaxYMin", "xMinYMid", "xMidYMid", "xMaxYMid", "xMinYMax",
            "xMidYMax", "xMaxYMax",
        ],
    )
}

fn validate_enum(name: &str, val: &str, allowed: &[&str]) -> Result<(), AssetValidationError> {
    if allowed.contains(&val) {
        Ok(())
    } else {
        Err(invalid_svg(format!(
            "disallowed value '{val}' for attribute '{name}'"
        )))
    }
}

fn validate_points(val: &str) -> Result<(), AssetValidationError> {
    let nums = parse_number_list(val, MAX_POINTS_NUMBERS)?;
    if nums.len() < 2 || nums.len() % 2 != 0 {
        return Err(invalid_svg(
            "points attribute must contain an even number of >= 2 coordinates",
        ));
    }
    Ok(())
}

fn validate_transform(val: &str) -> Result<(), AssetValidationError> {
    if val.is_empty() {
        return Ok(());
    }
    let mut rest = val;
    let mut count = 0usize;
    while !rest.is_empty() {
        rest = rest.trim_start_matches(|c: char| c.is_ascii_whitespace());
        if rest.is_empty() {
            break;
        }
        if count > 0
            && let Some(after_comma) = rest.strip_prefix(',')
        {
            rest = after_comma.trim_start_matches(|c: char| c.is_ascii_whitespace());
        }
        let Some(open) = rest.find('(') else {
            return Err(invalid_svg("invalid transform syntax: missing '('"));
        };
        let func = rest[..open].trim_end_matches(|c: char| c.is_ascii_whitespace());
        let after_open = &rest[open + 1..];
        let Some(close) = after_open.find(')') else {
            return Err(invalid_svg("invalid transform syntax: missing ')'"));
        };
        let args_str = &after_open[..close];
        let nums = parse_number_list(args_str, 6)?;
        let valid_arity = match func {
            "translate" | "scale" => matches!(nums.len(), 1 | 2),
            "rotate" => matches!(nums.len(), 1 | 3),
            "skewX" | "skewY" => nums.len() == 1,
            "matrix" => nums.len() == 6,
            _ => {
                return Err(invalid_svg(format!(
                    "disallowed transform function '{func}'"
                )));
            }
        };
        if !valid_arity {
            return Err(invalid_svg(format!(
                "invalid argument count for transform function '{func}'"
            )));
        }
        count += 1;
        if count > 32 {
            return Err(invalid_svg("transform list exceeds maximum 32 functions"));
        }
        rest = &after_open[close + 1..];
    }
    Ok(())
}

fn validate_path_data(val: &str) -> Result<(), AssetValidationError> {
    let mut cursor = PathCursor::new(val);
    cursor.skip_ws();
    if cursor.is_eof() {
        return Ok(());
    }

    let first = cursor
        .next_command()
        .ok_or_else(|| invalid_svg("SVG path d must start with 'M' or 'm'"))?;
    if !matches!(first, b'M' | b'm') {
        return Err(invalid_svg("SVG path d must start with 'M' or 'm'"));
    }

    let mut cmd = first;
    let mut first_tuple = true;
    loop {
        match cmd {
            b'Z' | b'z' => {}
            b'H' | b'h' | b'V' | b'v' => {
                parse_path_tuple(&mut cursor, 1, first_tuple)?;
                while cursor.has_number_start() {
                    cursor.consume_optional_comma_ws()?;
                    parse_path_tuple(&mut cursor, 1, false)?;
                }
            }
            b'M' | b'm' | b'L' | b'l' | b'T' | b't' => {
                parse_path_tuple(&mut cursor, 2, first_tuple)?;
                while cursor.has_number_start() {
                    cursor.consume_optional_comma_ws()?;
                    parse_path_tuple(&mut cursor, 2, false)?;
                }
            }
            b'S' | b's' | b'Q' | b'q' => {
                parse_path_tuple(&mut cursor, 4, first_tuple)?;
                while cursor.has_number_start() {
                    cursor.consume_optional_comma_ws()?;
                    parse_path_tuple(&mut cursor, 4, false)?;
                }
            }
            b'C' | b'c' => {
                parse_path_tuple(&mut cursor, 6, first_tuple)?;
                while cursor.has_number_start() {
                    cursor.consume_optional_comma_ws()?;
                    parse_path_tuple(&mut cursor, 6, false)?;
                }
            }
            b'A' | b'a' => {
                parse_arc_tuple(&mut cursor)?;
                while cursor.has_number_start() {
                    cursor.consume_optional_comma_ws()?;
                    parse_arc_tuple(&mut cursor)?;
                }
            }
            _ => return Err(invalid_svg("unknown SVG path command")),
        }
        first_tuple = false;
        cursor.skip_ws();
        if cursor.is_eof() {
            return Ok(());
        }
        cmd = cursor
            .next_command()
            .ok_or_else(|| invalid_svg("unexpected token in SVG path d"))?;
    }
}

fn parse_path_tuple(
    cursor: &mut PathCursor<'_>,
    count: usize,
    _first: bool,
) -> Result<(), AssetValidationError> {
    for i in 0..count {
        if i > 0 {
            cursor.consume_optional_comma_ws()?;
        }
        cursor.parse_number()?;
    }
    Ok(())
}

fn parse_arc_tuple(cursor: &mut PathCursor<'_>) -> Result<(), AssetValidationError> {
    let rx = cursor.parse_number()?;
    cursor.consume_optional_comma_ws()?;
    let ry = cursor.parse_number()?;
    if rx < 0.0 || ry < 0.0 {
        return Err(invalid_svg("SVG arc radii rx/ry must be non-negative"));
    }
    cursor.consume_optional_comma_ws()?;
    cursor.parse_number()?; // x-axis-rotation
    cursor.consume_optional_comma_ws()?;
    cursor.parse_flag()?; // large-arc-flag
    cursor.consume_optional_comma_ws()?;
    cursor.parse_flag()?; // sweep-flag
    cursor.consume_optional_comma_ws()?;
    cursor.parse_number()?; // x
    cursor.consume_optional_comma_ws()?;
    cursor.parse_number()?; // y
    Ok(())
}

struct PathCursor<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> PathCursor<'a> {
    fn new(src: &'a str) -> Self {
        Self {
            bytes: src.as_bytes(),
            pos: 0,
        }
    }

    fn is_eof(&self) -> bool {
        self.pos >= self.bytes.len()
    }

    fn skip_ws(&mut self) {
        while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_whitespace() {
            self.pos += 1;
        }
    }

    fn consume_optional_comma_ws(&mut self) -> Result<(), AssetValidationError> {
        self.skip_ws();
        if self.pos < self.bytes.len() && self.bytes[self.pos] == b',' {
            self.pos += 1;
            self.skip_ws();
            if self.pos < self.bytes.len() && self.bytes[self.pos] == b',' {
                return Err(invalid_svg("unexpected duplicate comma in SVG path d"));
            }
        }
        Ok(())
    }

    fn next_command(&mut self) -> Option<u8> {
        self.skip_ws();
        let &b = self.bytes.get(self.pos)?;
        if matches!(
            b,
            b'M' | b'm'
                | b'L'
                | b'l'
                | b'H'
                | b'h'
                | b'V'
                | b'v'
                | b'C'
                | b'c'
                | b'S'
                | b's'
                | b'Q'
                | b'q'
                | b'T'
                | b't'
                | b'A'
                | b'a'
                | b'Z'
                | b'z'
        ) {
            self.pos += 1;
            self.skip_ws();
            Some(b)
        } else {
            None
        }
    }

    fn has_number_start(&self) -> bool {
        let mut p = self.pos;
        while p < self.bytes.len() && self.bytes[p].is_ascii_whitespace() {
            p += 1;
        }
        if p < self.bytes.len() && self.bytes[p] == b',' {
            p += 1;
            while p < self.bytes.len() && self.bytes[p].is_ascii_whitespace() {
                p += 1;
            }
        }
        matches!(self.bytes.get(p), Some(b'0'..=b'9' | b'+' | b'-' | b'.'))
    }

    fn parse_flag(&mut self) -> Result<u8, AssetValidationError> {
        self.skip_ws();
        match self.bytes.get(self.pos) {
            Some(&b'0') => {
                self.pos += 1;
                Ok(0)
            }
            Some(&b'1') => {
                self.pos += 1;
                Ok(1)
            }
            _ => Err(invalid_svg("expected arc flag '0' or '1' in SVG path d")),
        }
    }

    fn parse_number(&mut self) -> Result<f64, AssetValidationError> {
        self.skip_ws();
        let start = self.pos;
        if self.pos < self.bytes.len() && matches!(self.bytes[self.pos], b'+' | b'-') {
            self.pos += 1;
        }
        let mut has_digits = false;
        while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_digit() {
            has_digits = true;
            self.pos += 1;
        }
        if self.pos < self.bytes.len() && self.bytes[self.pos] == b'.' {
            self.pos += 1;
            let frac_start = self.pos;
            while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_digit() {
                has_digits = true;
                self.pos += 1;
            }
            if self.pos == frac_start {
                return Err(invalid_svg("malformed decimal number in SVG path d"));
            }
        }
        if !has_digits {
            return Err(invalid_svg("expected finite number in SVG path d"));
        }
        if self.pos < self.bytes.len() && matches!(self.bytes[self.pos], b'e' | b'E') {
            let exp_pos = self.pos;
            self.pos += 1;
            if self.pos < self.bytes.len() && matches!(self.bytes[self.pos], b'+' | b'-') {
                self.pos += 1;
            }
            let exp_digits_start = self.pos;
            while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_digit() {
                self.pos += 1;
            }
            if self.pos == exp_digits_start {
                self.pos = exp_pos;
                return Err(invalid_svg("malformed exponent in SVG path d"));
            }
        }
        let slice = std::str::from_utf8(&self.bytes[start..self.pos])
            .map_err(|_| invalid_svg("invalid UTF-8 in number"))?;
        parse_finite_number(slice)
    }
}

fn parse_number_list(val: &str, max_count: usize) -> Result<Vec<f64>, AssetValidationError> {
    let mut cursor = PathCursor::new(val);
    let mut out = Vec::new();
    cursor.skip_ws();
    while !cursor.is_eof() {
        if !out.is_empty() {
            cursor.consume_optional_comma_ws()?;
            if cursor.is_eof() {
                return Err(invalid_svg("trailing comma in SVG number list"));
            }
        }
        if out.len() >= max_count {
            return Err(invalid_svg("SVG number list exceeds allowed length"));
        }
        out.push(cursor.parse_number()?);
        cursor.skip_ws();
    }
    Ok(out)
}

fn parse_finite_number(val: &str) -> Result<f64, AssetValidationError> {
    let bytes = val.as_bytes();
    if bytes.is_empty() || bytes.len() > 32 {
        return Err(invalid_svg(format!("invalid SVG number '{val}'")));
    }
    let mut i = 0;
    if matches!(bytes[i], b'+' | b'-') {
        i += 1;
    }
    let mut has_digits = false;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        has_digits = true;
        i += 1;
    }
    if i < bytes.len() && bytes[i] == b'.' {
        i += 1;
        let frac_start = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            has_digits = true;
            i += 1;
        }
        if i == frac_start {
            return Err(invalid_svg(format!("invalid SVG number '{val}'")));
        }
    }
    if !has_digits {
        return Err(invalid_svg(format!("invalid SVG number '{val}'")));
    }
    if i < bytes.len() && matches!(bytes[i], b'e' | b'E') {
        i += 1;
        if i < bytes.len() && matches!(bytes[i], b'+' | b'-') {
            i += 1;
        }
        let exp_start = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if i == exp_start {
            return Err(invalid_svg(format!("invalid SVG number '{val}'")));
        }
    }
    if i != bytes.len() {
        return Err(invalid_svg(format!("invalid SVG number '{val}'")));
    }
    let n = val
        .parse::<f64>()
        .map_err(|_| invalid_svg(format!("invalid SVG number '{val}'")))?;
    if !n.is_finite() || n.abs() > MAX_NUMBER_ABS {
        return Err(invalid_svg(format!(
            "SVG number '{val}' is non-finite or exceeds bounds"
        )));
    }
    Ok(n)
}

fn serialize_node(nodes: &[SvgNode], idx: usize, out: &mut String) {
    let node = &nodes[idx];
    out.push('<');
    out.push_str(node.tag.as_str());
    for (name, val) in &node.attrs {
        out.push(' ');
        out.push_str(name);
        out.push_str("=\"");
        escape_xml_attr(val, out);
        out.push('"');
    }
    if node.children.is_empty() {
        out.push_str("/>");
    } else {
        out.push('>');
        for &child_idx in &node.children {
            serialize_node(nodes, child_idx, out);
        }
        out.push_str("</");
        out.push_str(node.tag.as_str());
        out.push('>');
    }
}

fn escape_xml_attr(val: &str, out: &mut String) {
    for ch in val.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            other => out.push(other),
        }
    }
}

fn invalid_svg(reason: impl Into<String>) -> AssetValidationError {
    AssetValidationError::InvalidSvg {
        reason: reason.into(),
    }
}

// Sorted alphabetically for binary search (CSS Color 4 named colors + transparent).
pub(super) const CSS_NAMED_COLORS: &[&str] = &[
    "aliceblue",
    "antiquewhite",
    "aqua",
    "aquamarine",
    "azure",
    "beige",
    "bisque",
    "black",
    "blanchedalmond",
    "blue",
    "blueviolet",
    "brown",
    "burlywood",
    "cadetblue",
    "chartreuse",
    "chocolate",
    "coral",
    "cornflowerblue",
    "cornsilk",
    "crimson",
    "cyan",
    "darkblue",
    "darkcyan",
    "darkgoldenrod",
    "darkgray",
    "darkgreen",
    "darkgrey",
    "darkkhaki",
    "darkmagenta",
    "darkolivegreen",
    "darkorange",
    "darkorchid",
    "darkred",
    "darksalmon",
    "darkseagreen",
    "darkslateblue",
    "darkslategray",
    "darkslategrey",
    "darkturquoise",
    "darkviolet",
    "deeppink",
    "deepskyblue",
    "dimgray",
    "dimgrey",
    "dodgerblue",
    "firebrick",
    "floralwhite",
    "forestgreen",
    "fuchsia",
    "gainsboro",
    "ghostwhite",
    "gold",
    "goldenrod",
    "gray",
    "green",
    "greenyellow",
    "grey",
    "honeydew",
    "hotpink",
    "indianred",
    "indigo",
    "ivory",
    "khaki",
    "lavender",
    "lavenderblush",
    "lawngreen",
    "lemonchiffon",
    "lightblue",
    "lightcoral",
    "lightcyan",
    "lightgoldenrodyellow",
    "lightgray",
    "lightgreen",
    "lightgrey",
    "lightpink",
    "lightsalmon",
    "lightseagreen",
    "lightskyblue",
    "lightslategray",
    "lightslategrey",
    "lightsteelblue",
    "lightyellow",
    "lime",
    "limegreen",
    "linen",
    "magenta",
    "maroon",
    "mediumaquamarine",
    "mediumblue",
    "mediumorchid",
    "mediumpurple",
    "mediumseagreen",
    "mediumslateblue",
    "mediumspringgreen",
    "mediumturquoise",
    "mediumvioletred",
    "midnightblue",
    "mintcream",
    "mistyrose",
    "moccasin",
    "navajowhite",
    "navy",
    "oldlace",
    "olive",
    "olivedrab",
    "orange",
    "orangered",
    "orchid",
    "palegoldenrod",
    "palegreen",
    "paleturquoise",
    "palevioletred",
    "papayawhip",
    "peachpuff",
    "peru",
    "pink",
    "plum",
    "powderblue",
    "purple",
    "rebeccapurple",
    "red",
    "rosybrown",
    "royalblue",
    "saddlebrown",
    "salmon",
    "sandybrown",
    "seagreen",
    "seashell",
    "sienna",
    "silver",
    "skyblue",
    "slateblue",
    "slategray",
    "slategrey",
    "snow",
    "springgreen",
    "steelblue",
    "tan",
    "teal",
    "thistle",
    "tomato",
    "transparent",
    "turquoise",
    "violet",
    "wheat",
    "white",
    "whitesmoke",
    "yellow",
    "yellowgreen",
];

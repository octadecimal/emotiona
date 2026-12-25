use std::fmt;

/// The limits apply to actual uncompressed UTF-8 including JSON framing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WireDocument {
    Request,
    Response,
    Export,
    ReplayRequest,
}

impl WireDocument {
    pub const fn max_bytes(self) -> usize {
        match self {
            Self::Request => 65_536,
            Self::Response => 8_388_608,
            Self::Export | Self::ReplayRequest => 16_777_216,
        }
    }

    pub fn check_bytes(self, actual: usize) -> Result<(), ByteLimit> {
        if actual > self.max_bytes() {
            return Err(ByteLimit {
                document: self,
                actual,
            });
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ByteLimit {
    pub document: WireDocument,
    pub actual: usize,
}

impl ByteLimit {
    pub fn code(self) -> &'static str {
        match self.document {
            WireDocument::Request | WireDocument::ReplayRequest => "request_too_large",
            WireDocument::Response | WireDocument::Export => "response_too_large",
        }
    }
}

impl fmt::Display for ByteLimit {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            formatter,
            "The document occupies {} UTF-8 bytes with a limit of {}.",
            self.actual,
            self.document.max_bytes()
        )
    }
}

impl std::error::Error for ByteLimit {}

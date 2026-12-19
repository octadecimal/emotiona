use crate::{invalid, require};
use sha2::{Digest, Sha256};
use std::io::{self, Read, Take, Write};
use tar::Header;

const BLOCK: usize = 512;
/// Longest path that fits the USTAR `name` field. The `prefix` field stays empty.
const MAX_PATH: usize = 100;

pub(crate) fn encoded_size(lengths: impl IntoIterator<Item = usize>) -> usize {
    2 * BLOCK
        + lengths
            .into_iter()
            .map(|length| BLOCK + length.next_multiple_of(BLOCK))
            .sum::<usize>()
}

/// Write `(path, byte limit, body)` entries as a strict USTAR subset.
pub(crate) fn write(mut output: impl Write, entries: &[(&str, u64, &[u8])]) -> io::Result<()> {
    for &(path, limit, bytes) in entries {
        require(
            !bytes.is_empty() && bytes.len() as u64 <= limit && path.len() <= MAX_PATH,
            "archive entry exceeds bounds",
        )?;
        let mut header = Header::new_ustar();
        header.set_path(path)?;
        header.set_size(bytes.len() as u64);
        header.set_entry_type(tar::EntryType::Regular);
        header.set_cksum();
        output.write_all(header.as_bytes())?;
        output.write_all(bytes)?;
        output.write_all(&[0; BLOCK][..(BLOCK - bytes.len() % BLOCK) % BLOCK])?;
    }
    output.write_all(&[0; 2 * BLOCK])
}

/// V1 is a strict USTAR subset. Read headers directly so no TAR extension can
/// rename an entry, add a sparse map, or substitute bytes behind its declared size.
pub(crate) fn entry<'a>(input: &'a mut impl Read, path: &str, limit: u64) -> io::Result<Entry<'a>> {
    require(path.len() <= MAX_PATH, "archive path exceeds bounds")?;
    let mut block = [0; BLOCK];
    input.read_exact(&mut block)?;
    let header = Header::from_byte_slice(&block);
    let ustar = header
        .as_ustar()
        .ok_or_else(|| invalid("expected USTAR header"))?;
    let checksum: u32 = block
        .iter()
        .enumerate()
        .map(|(index, &byte)| {
            u32::from(if (148..156).contains(&index) {
                b' '
            } else {
                byte
            })
        })
        .sum();
    require(header.cksum()? == checksum, "invalid TAR checksum")?;
    require(
        ustar.name.starts_with(path.as_bytes())
            && zeros(&ustar.name[path.len()..])
            && zeros(&ustar.prefix),
        format!("expected unique archive path {path}"),
    )?;
    require(
        ustar.typeflag == *b"0" && zeros(&ustar.linkname) && zeros(&ustar.pad),
        "expected regular USTAR file",
    )?;
    let (terminator, digits) = ustar.size.split_last().expect("fixed size field");
    require(
        *terminator == 0 && digits.iter().all(|digit| matches!(digit, b'0'..=b'7')),
        "expected octal USTAR size",
    )?;
    let size = header.entry_size()?;
    require(
        size != 0 && size <= limit,
        format!("{path} exceeds entry bounds"),
    )?;
    Ok(Entry {
        input: (input as &mut dyn Read).take(size),
        size,
        digest: Sha256::new(),
    })
}

pub(crate) struct Entry<'a> {
    input: Take<&'a mut dyn Read>,
    pub(crate) size: u64,
    digest: Sha256,
}

impl Read for Entry<'_> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let read = self.input.read(buffer)?;
        self.digest.update(&buffer[..read]);
        Ok(read)
    }
}

impl Entry<'_> {
    pub(crate) fn finish(self, expected_digest: Option<&str>) -> io::Result<()> {
        require(self.input.limit() == 0, "truncated archive entry")?;
        if let Some(expected) = expected_digest {
            require(
                format!("{:x}", self.digest.finalize()) == expected,
                "entry digest mismatch",
            )?;
        }
        let padding = (BLOCK - (self.size % BLOCK as u64) as usize) % BLOCK;
        read_zeros(self.input.into_inner(), &mut [0; BLOCK][..padding])
    }
}

pub(crate) fn finish(mut input: impl Read) -> io::Result<()> {
    read_zeros(&mut input, &mut [0; 2 * BLOCK])?;
    require(input.read(&mut [0])? == 0, "trailing archive bytes")
}

fn read_zeros(input: &mut dyn Read, buffer: &mut [u8]) -> io::Result<()> {
    input.read_exact(buffer)?;
    require(zeros(buffer), "nonzero TAR padding or trailer")
}

fn zeros(bytes: &[u8]) -> bool {
    bytes.iter().all(|&byte| byte == 0)
}

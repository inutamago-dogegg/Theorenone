use super::*;
use std::io::{Seek, SeekFrom};

pub(super) struct Cut {
    file: File,
    fmt: Vec<u8>,
    bytes: u32,
    pub end: u64,
}

fn number(b: &[u8]) -> u32 {
    u32::from_le_bytes(b[..4].try_into().unwrap())
}
fn short(b: &[u8]) -> u16 {
    u16::from_le_bytes([b[0], b[1]])
}

impl Cut {
    pub fn plan(root: &Path, row: &Value) -> Option<Self> {
        let key = row["key"].as_str()?;
        if key.len() != 32 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        let path = root.join("assets").join(format!("{key}.wav"));
        if !path.symlink_metadata().ok()?.is_file() {
            return None;
        }
        let mut file = File::open(path).ok()?;
        let mut head = [0; 12];
        file.read_exact(&mut head).ok()?;
        let limit = 8 + u64::from(number(&head[4..]));
        if &head[..4] != b"RIFF" || &head[8..] != b"WAVE" || limit > file.metadata().ok()?.len() {
            return None;
        }
        let (mut fmt, mut data) = (None, None);
        let mut pos = 12;
        while pos < limit {
            file.seek(SeekFrom::Start(pos)).ok()?;
            file.read_exact(&mut head[..8]).ok()?;
            let len = u64::from(number(&head[4..]));
            pos += 8;
            if pos + len > limit {
                return None;
            }
            match &head[..4] {
                b"fmt " if (16..=65554).contains(&len) => {
                    let mut bytes = vec![0; len as usize];
                    file.read_exact(&mut bytes).ok()?;
                    fmt = Some(bytes);
                }
                b"data" => data = Some((pos, len)),
                _ => {}
            }
            pos += len + len % 2;
        }
        let fmt = fmt?;
        let (start, len) = data?;
        let rate = u64::from(number(&fmt[4..]));
        let block = u64::from(short(&fmt[12..]));
        let channels = u64::from(short(&fmt[2..]));
        let bits = short(&fmt[14..]);
        let tag = match short(&fmt) {
            65534 if fmt.len() >= 40 => short(&fmt[24..]),
            n => n,
        };
        if !matches!((tag, bits), (1, 8 | 16 | 24 | 32) | (3, 32 | 64))
            || rate == 0
            || block == 0
            || block != channels * u64::from(bits) / 8
            || block * rate != u64::from(number(&fmt[8..]))
            || !len.is_multiple_of(block)
        {
            return None;
        }
        let a = row["a"].as_u64()?;
        let b = row["b"].as_u64()?.min(a.checked_add(60 * 44100)?);
        if b <= a {
            return None;
        }
        let first = a.checked_mul(rate)? / 44100;
        let last = b
            .checked_mul(rate)?
            .div_ceil(44100)
            .min(len / block)
            .min(first + 60 * rate);
        if last <= first {
            return None;
        }
        file.seek(SeekFrom::Start(start + first * block)).ok()?;
        let bytes = u32::try_from((last - first) * block).ok()?;
        let end = b.min((last * 44100).div_ceil(rate));
        let cut = Self {
            file,
            fmt,
            bytes,
            end,
        };
        (cut.size() <= u32::MAX as u64).then_some(cut)
    }
    pub fn size(&self) -> u64 {
        28 + self.fmt.len().next_multiple_of(2) as u64
            + u64::from(self.bytes)
            + u64::from(self.bytes % 2)
    }
    pub fn write(self, path: &Path) -> io::Result<()> {
        let mut out = File::create_new(path)?;
        out.write_all(b"RIFF")?;
        out.write_all(&(self.size() as u32 - 8).to_le_bytes())?;
        out.write_all(b"WAVEfmt ")?;
        out.write_all(&(self.fmt.len() as u32).to_le_bytes())?;
        out.write_all(&self.fmt)?;
        if self.fmt.len() % 2 == 1 {
            out.write_all(&[0])?
        }
        out.write_all(b"data")?;
        out.write_all(&self.bytes.to_le_bytes())?;
        let count = u64::from(self.bytes);
        if io::copy(&mut self.file.take(count), &mut out)? != count {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        if count % 2 == 1 {
            out.write_all(&[0])?
        }
        out.sync_all()
    }
}

#[cfg(windows)]
pub(super) fn free(path: &Path) -> Option<u64> {
    use windows::{Win32::Storage::FileSystem::GetDiskFreeSpaceExW, core::HSTRING};
    let name = HSTRING::from(path.as_os_str());
    let mut available = 0;
    unsafe { GetDiskFreeSpaceExW(&name, Some(&mut available), None, None) }.ok()?;
    Some(available)
}
#[cfg(unix)]
pub(super) fn free(path: &Path) -> Option<u64> {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let name = CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut out = std::mem::MaybeUninit::uninit();
    if unsafe { libc::statvfs(name.as_ptr(), out.as_mut_ptr()) } != 0 {
        return None;
    }
    let stat = unsafe { out.assume_init() };
    u64::try_from(u128::from(stat.f_bavail) * u128::from(stat.f_frsize)).ok()
}

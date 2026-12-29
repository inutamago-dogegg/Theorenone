//! 絵を開かずに、始めの所から縦横比だけを読む。
use std::io::Read;

/// 幅÷高さ。読めない形は、画面が絵を読んだ時に決める。
pub(super) fn ratio(file: impl Read) -> Option<f64> {
    let mut head = Vec::new();
    // 写真は、向きや見本の情報が前に長く付くことがある。
    file.take(256 * 1024).read_to_end(&mut head).ok()?;
    let (w, h) = size(&head)?;
    (w > 0 && h > 0).then(|| (f64::from(w) / f64::from(h) * 100.).round() / 100.)
}
fn size(b: &[u8]) -> Option<(u32, u32)> {
    let le = |at: usize, n: usize| {
        let part = b.get(at..at + n)?;
        Some(part.iter().rev().fold(0u32, |v, &x| v << 8 | u32::from(x)))
    };
    let be = |at: usize, n: usize| {
        let part = b.get(at..at + n)?;
        Some(part.iter().fold(0u32, |v, &x| v << 8 | u32::from(x)))
    };
    if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some((be(16, 4)?, be(20, 4)?));
    }
    if b.starts_with(b"GIF8") {
        return Some((le(6, 2)?, le(8, 2)?));
    }
    if b.starts_with(b"BM") {
        return Some((le(18, 4)?, (le(22, 4)? as i32).unsigned_abs()));
    }
    if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") {
        return match b.get(12..16)? {
            b"VP8X" => Some((le(24, 3)? + 1, le(27, 3)? + 1)),
            b"VP8L" => {
                let v = le(21, 4)?;
                Some(((v & 0x3fff) + 1, (v >> 14 & 0x3fff) + 1))
            }
            b"VP8 " => Some((le(26, 2)? & 0x3fff, le(28, 2)? & 0x3fff)),
            _ => None,
        };
    }
    if b.starts_with(b"\xff\xd8") {
        let mut at = 2;
        loop {
            while b.get(at) == Some(&0xff) && b.get(at + 1) == Some(&0xff) {
                at += 1
            }
            if b.get(at) != Some(&0xff) {
                return None;
            }
            let kind = *b.get(at + 1)?;
            if matches!(kind, 0xc0..=0xcf) && !matches!(kind, 0xc4 | 0xc8 | 0xcc) {
                return Some((be(at + 7, 2)?, be(at + 5, 2)?));
            }
            at += 2 + be(at + 2, 2)?.max(2) as usize;
        }
    }
    None
}

#[test]
fn sizes_from_the_first_bytes() {
    let png = [
        &b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"[..],
        &[0, 0, 1, 144, 0, 0, 0, 200],
    ]
    .concat();
    let gif = [&b"GIF89a"[..], &[100, 0, 200, 0]].concat();
    let jpeg = [
        &[0xff, 0xd8, 0xff, 0xe1, 0, 6, 1, 2, 3, 4][..],
        &[
            0xff, 0xc4, 0, 3, 0, 0xff, 0xff, 0xc2, 0, 11, 8, 0, 100, 0, 150,
        ],
    ]
    .concat();
    let webp = [&b"RIFF\0\0\0\0WEBPVP8X"[..], &[0; 8], &[99, 0, 0, 49, 0, 0]].concat();
    for (bytes, expected) in [(png, 2.), (gif, 0.5), (jpeg, 1.5), (webp, 2.)] {
        assert_eq!(ratio(&bytes[..]), Some(expected));
        for n in 0..bytes.len() {
            let _ = ratio(&bytes[..n]);
        }
    }
    assert_eq!(ratio(&b"\xff\xd8\xff\xe1\0\0"[..]), None);
}

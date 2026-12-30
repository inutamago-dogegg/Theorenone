//! 集めた候補の小さな絵を番号付きの一覧にして、AIに合う物を選んでもらう。
use super::super::{Candidate, Job, Medium, Step, ask::Seeker, picture};
use crate::assist::{Format, Image};
use image::{DynamicImage, GenericImage, Rgb, RgbImage};
use std::{sync::Mutex, thread, time::Duration};

/// 一枚の一覧は5×5。小さな絵は一辺200。
const SIDE: u32 = 200;
const LINE: u32 = 5;

/// `rows` から合う物を、合う順の番号で渡す。
pub(super) fn choose(seeker: Seeker, words: String, rows: Vec<Candidate>) -> Job<Vec<usize>> {
    Job::start(move |out| {
        let stopped = || out.cancelled();
        let pictures = load(&rows, &stopped);
        let titles: Vec<_> = rows.iter().map(title).collect();
        let mut turn = seeker.choose(&words, &titles, sheets(&pictures));
        while !out.cancelled() {
            match turn.poll() {
                Step::Item(order) => {
                    out.send(order);
                    return;
                }
                Step::Done => return,
                Step::Waiting => thread::sleep(Duration::from_millis(10)),
            }
        }
    })
}
fn title(row: &Candidate) -> String {
    let kind = match super::medium(row) {
        Medium::Song | Medium::Audio => "曲",
        Medium::Video => "動画",
        Medium::Picture => "絵",
        Medium::Comic => "漫画",
        Medium::Page => "ページ",
    };
    let short = |s: &str| s.chars().take(90).collect::<String>();
    let author = row.reference.author.as_deref().unwrap_or_default();
    let by = if author.is_empty() { "" } else { " / " };
    format!("[{kind}] {}{by}{}", short(super::title(row)), short(author))
}
/// 絵だけを読む。取れない物は題だけで選ぶ。
fn load(rows: &[Candidate], stopped: &(dyn Fn() -> bool + Sync)) -> Vec<(usize, DynamicImage)> {
    let next = std::sync::atomic::AtomicUsize::new(0);
    let done = Mutex::new(Vec::new());
    thread::scope(|scope| {
        for _ in 0..16 {
            scope.spawn(|| {
                while let Some((i, row)) = {
                    let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    rows.get(i).map(|row| (i, row))
                } {
                    let cover = row.reference.cover.as_deref().unwrap_or_default();
                    if super::medium(row) != Medium::Picture
                        || !cover.starts_with("https://")
                        || stopped()
                    {
                        continue;
                    }
                    let read = || {
                        picture(cover, Some(&row.link.url), 4 * 1024 * 1024, stopped)
                            .ok()
                            .and_then(|(_, bytes)| small(&bytes, SIDE))
                    };
                    // 見えない絵は選ばれにくいので、一度だけ読み直す。
                    let again = || {
                        thread::sleep(Duration::from_millis(500));
                        (!stopped()).then(read).flatten()
                    };
                    if let Some(small) = read().or_else(again) {
                        done.lock().unwrap().push((i, small))
                    }
                }
            });
        }
    });
    let mut done = done.into_inner().unwrap();
    done.sort_by_key(|p| p.0);
    done
}
fn small(bytes: &[u8], side: u32) -> Option<DynamicImage> {
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    reader.limits(limits);
    Some(reader.decode().ok()?.thumbnail(side, side))
}
fn jpeg(picture: DynamicImage) -> Option<Image> {
    let mut bytes = Vec::new();
    let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, 82);
    picture.to_rgb8().write_with_encoder(encoder).ok()?;
    Some(Image {
        format: Format::Jpeg,
        bytes,
    })
}
/// 一枚を、AIに見せる大きさにする。
pub fn sample(bytes: &[u8]) -> Option<Image> {
    jpeg(small(bytes, 512)?)
}
fn sheets(pictures: &[(usize, DynamicImage)]) -> Vec<Image> {
    pictures
        .chunks((LINE * LINE) as usize)
        .filter_map(|part| {
            let lines = (part.len() as u32).div_ceil(LINE);
            let mut sheet = RgbImage::from_pixel(LINE * SIDE, lines * SIDE, Rgb([34; 3]));
            for (place, (number, picture)) in part.iter().enumerate() {
                let (x, y) = (place as u32 % LINE * SIDE, place as u32 / LINE * SIDE);
                let (dx, dy) = ((SIDE - picture.width()) / 2, (SIDE - picture.height()) / 2);
                sheet.copy_from(&picture.to_rgb8(), x + dx, y + dy).ok()?;
                write(&mut sheet, *number, x, y);
            }
            jpeg(sheet.into())
        })
        .collect()
}
/// 番号を、黄色の地に黒で左上へ書く。
fn write(sheet: &mut RgbImage, number: usize, x: u32, y: u32) {
    // 3×5の数字。上の段から三つずつ。
    const DIGITS: [u16; 10] = [
        0b111_101_101_101_111,
        0b010_110_010_010_111,
        0b111_001_111_100_111,
        0b111_001_111_001_111,
        0b101_101_111_001_001,
        0b111_100_111_001_111,
        0b111_100_111_101_111,
        0b111_001_010_010_010,
        0b111_101_111_101_111,
        0b111_101_111_001_111,
    ];
    const DOT: u32 = 5;
    let digits: Vec<_> = number.to_string().bytes().map(|b| b - b'0').collect();
    let mut fill = |x: u32, y: u32, w: u32, h: u32, color| {
        for py in y..y + h {
            for px in x..x + w {
                sheet.put_pixel(px, py, color)
            }
        }
    };
    let wide = digits.len() as u32 * 4 + 1;
    fill(x, y, wide * DOT, 7 * DOT, Rgb([255, 230, 0]));
    for (i, digit) in digits.iter().enumerate() {
        for bit in 0..15 {
            if DIGITS[usize::from(*digit)] >> (14 - bit) & 1 == 1 {
                let left = x + (i as u32 * 4 + 1 + bit % 3) * DOT;
                fill(left, y + (1 + bit / 3) * DOT, DOT, DOT, Rgb([0; 3]));
            }
        }
    }
}

#[test]
fn numbered_sheets() {
    let picture = DynamicImage::ImageRgb8(RgbImage::from_pixel(200, 100, Rgb([200, 0, 0])));
    let list: Vec<_> = (0..27).map(|i| (i * 3, picture.clone())).collect();
    let made = sheets(&list);
    assert_eq!(made.len(), 2);
    let sizes: Vec<_> = made
        .iter()
        .map(|s| {
            let i = image::load_from_memory(&s.bytes).unwrap();
            (i.width(), i.height())
        })
        .collect();
    assert_eq!(sizes, [(1000, 1000), (1000, 200)]);
    let first = image::load_from_memory(&made[0].bytes).unwrap().to_rgb8();
    let near = |x, y, want: [i32; 3]| {
        let got = first.get_pixel(x, y).0;
        (0..3).all(|i| (i32::from(got[i]) - want[i]).abs() < 60)
    };
    // 番号の地、絵、上下の空き。
    assert!(near(2, 2, [255, 230, 0]) && near(100, 100, [200, 0, 0]) && near(150, 20, [34; 3]));
    assert!(sample(b"x").is_none());
    let mut row = super::tests::hit(1, "");
    row.reference.medium = Some(Medium::Song);
    row.reference.title = Some("遠い岬".into());
    row.reference.author = Some("空井 岳".into());
    assert_eq!(title(&row), "[曲] 遠い岬 / 空井 岳");
}

// MF is optional on Windows N. Resolve mfplat exports only on the worker.
// SAFETY: signatures mirror windows 0.62.2. COM objects stay in this MTA and
// are dropped before shutdown and DLL unload. Only locked buffer bytes are copied.
use libloading::os::windows::{LOAD_LIBRARY_SEARCH_SYSTEM32, Library};
use std::{mem::ManuallyDrop, ptr};
use windows::{
    Win32::{Foundation::E_FAIL, Media::MediaFoundation::*, System::Com::*},
    core::{Error, GUID, HRESULT, Result},
};

const KBPS: u32 = 192;
const FRAME: usize = 1152;
type Stop = unsafe extern "system" fn() -> HRESULT;
struct Session(Stop);
impl Drop for Session {
    fn drop(&mut self) {
        unsafe {
            let _ = (self.0)();
        }
    }
}
struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

fn with_mf<T: Send>(task: impl FnOnce(&Library) -> Result<T> + Send) -> Result<T> {
    std::thread::scope(|scope| {
        std::thread::Builder::new()
            .spawn_scoped(scope, move || unsafe {
                CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
                let _com = Apartment;
                let lib = Library::load_with_flags("mfplat.dll", LOAD_LIBRARY_SEARCH_SYSTEM32)
                    .map_err(|_| Error::from_hresult(E_FAIL))?;
                let stop = *lib
                    .get::<Stop>("MFShutdown")
                    .map_err(|_| Error::from_hresult(E_FAIL))?;
                lib.get::<unsafe extern "system" fn(u32, u32) -> HRESULT>("MFStartup")
                    .map_err(|_| Error::from_hresult(E_FAIL))?(
                    MF_VERSION, MFSTARTUP_FULL
                )
                .ok()?;
                let _session = Session(stop);
                task(&lib)
            })
            .map_err(|_| Error::from_hresult(E_FAIL))?
            .join()
            .map_err(|_| Error::from_hresult(E_FAIL))?
    })
}

fn media(lib: &Library, rate: u32) -> Result<IMFMediaType> {
    unsafe {
        let mut ty = None;
        lib.get::<unsafe extern "system" fn(*mut Option<IMFMediaType>) -> HRESULT>(
            "MFCreateMediaType",
        )
        .map_err(|_| Error::from_hresult(E_FAIL))?(&mut ty)
        .ok()?;
        let ty = ty.ok_or(E_FAIL)?;
        ty.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
        ty.SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_PCM)?;
        ty.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, 2)?;
        ty.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, rate)?;
        ty.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16)?;
        ty.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, 4)?;
        ty.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, rate * 4)?;
        Ok(ty)
    }
}

type Enumerate = unsafe extern "system" fn(
    GUID,
    u32,
    *const MFT_REGISTER_TYPE_INFO,
    *const MFT_REGISTER_TYPE_INFO,
    *mut *mut Option<IMFActivate>,
    *mut u32,
) -> HRESULT;
fn candidates(lib: &Library) -> Result<Vec<IMFActivate>> {
    unsafe {
        let mut items = ptr::null_mut();
        let mut count = 0;
        let kind = |subtype| MFT_REGISTER_TYPE_INFO {
            guidMajorType: MFMediaType_Audio,
            guidSubtype: subtype,
        };
        lib.get::<Enumerate>("MFTEnumEx")
            .map_err(|_| Error::from_hresult(E_FAIL))?(
            MFT_CATEGORY_AUDIO_ENCODER,
            MFT_ENUM_FLAG_SYNCMFT.0 as u32,
            &kind(MFAudioFormat_PCM),
            &kind(MFAudioFormat_MP3),
            &mut items,
            &mut count,
        )
        .ok()?;
        // Move every returned reference out before freeing the COM array.
        let list: Vec<_> = (0..count)
            .filter_map(|i| items.add(i as usize).read())
            .collect();
        CoTaskMemFree(Some(items.cast()));
        Ok(list)
    }
}

fn encoder(lib: &Library, rate: u32, kbps: u32) -> Result<IMFTransform> {
    unsafe {
        let list = candidates(lib)?;
        let input = media(lib, rate)?;
        for activation in list {
            let Ok(mft) = activation.ActivateObject::<IMFTransform>() else {
                continue;
            };
            // Encoders may not support detaching. The reference is ours either way.
            let _ = activation.DetachObject();
            // Some transforms need the input first, others expose outputs first.
            let ready = mft.SetInputType(0, &input, 0).is_ok();
            for index in 0..1024 {
                let Ok(out) = mft.GetOutputAvailableType(0, index) else {
                    break;
                };
                if out.GetGUID(&MF_MT_SUBTYPE) == Ok(MFAudioFormat_MP3)
                    && out.GetUINT32(&MF_MT_AUDIO_NUM_CHANNELS) == Ok(2)
                    && out.GetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND) == Ok(rate)
                    && out.GetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND) == Ok(kbps * 125)
                    && mft.SetOutputType(0, &out, 0).is_ok()
                    && (ready || mft.SetInputType(0, &input, 0).is_ok())
                {
                    return Ok(mft);
                }
            }
        }
        Err(E_FAIL.into())
    }
}

fn sample(lib: &Library, size: u32, data: &[u8]) -> Result<IMFSample> {
    unsafe {
        let mut s = None;
        let mut b = None;
        lib.get::<unsafe extern "system" fn(*mut Option<IMFSample>) -> HRESULT>("MFCreateSample")
            .map_err(|_| Error::from_hresult(E_FAIL))?(&mut s)
        .ok()?;
        lib.get::<unsafe extern "system" fn(u32, *mut Option<IMFMediaBuffer>) -> HRESULT>(
            "MFCreateMemoryBuffer",
        )
        .map_err(|_| Error::from_hresult(E_FAIL))?(size, &mut b)
        .ok()?;
        let s = s.ok_or(E_FAIL)?;
        let b = b.ok_or(E_FAIL)?;
        if !data.is_empty() {
            assert!(data.len() <= size as usize);
            let mut p = ptr::null_mut();
            b.Lock(&mut p, None, None)?;
            ptr::copy_nonoverlapping(data.as_ptr(), p, data.len());
            b.Unlock()?;
            b.SetCurrentLength(data.len() as u32)?;
        }
        s.AddBuffer(&b)?;
        Ok(s)
    }
}
fn append(s: &IMFSample, bytes: &mut Vec<u8>) -> Result<()> {
    unsafe {
        let b = s.ConvertToContiguousBuffer()?;
        let mut p = ptr::null_mut();
        let mut n = 0;
        b.Lock(&mut p, None, Some(&mut n))?;
        if n != 0 {
            bytes.extend_from_slice(std::slice::from_raw_parts(p, n as usize));
        }
        b.Unlock()?;
        Ok(())
    }
}

fn encode(lib: &Library, mft: &IMFTransform, pcm: &[u8], rate: u32) -> Result<Vec<u8>> {
    unsafe {
        let info = mft.GetOutputStreamInfo(0)?;
        let mut bytes = Vec::new();
        let mut collect = || -> Result<()> {
            loop {
                let output = if info.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES.0 as u32 == 0 {
                    Some(sample(lib, info.cbSize.max(8192), &[])?)
                } else {
                    None
                };
                let mut buf = MFT_OUTPUT_DATA_BUFFER {
                    pSample: ManuallyDrop::new(output),
                    ..Default::default()
                };
                let result = mft.ProcessOutput(0, std::slice::from_mut(&mut buf), &mut 0);
                let s = ManuallyDrop::take(&mut buf.pSample);
                ManuallyDrop::drop(&mut buf.pEvents);
                if let Err(e) = result {
                    return if e.code() == MF_E_TRANSFORM_NEED_MORE_INPUT {
                        Ok(())
                    } else {
                        Err(e)
                    };
                }
                let before = bytes.len();
                append(&s.ok_or(E_FAIL)?, &mut bytes)?;
                if bytes.len() == before {
                    return Ok(());
                }
            }
        };
        mft.ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)?;
        mft.ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)?;
        let time = |frames: usize| frames as i64 * 10_000_000 / i64::from(rate);
        let mut pos = 0;
        // The encoder returns one frame per input, and an empty sample when it is drained.
        // Complete the last frame and add silence, so that the delay cannot push out the end.
        let split = pcm.len() / (FRAME * 4) * (FRAME * 4);
        let mut tail = pcm[split..].to_vec();
        tail.resize(tail.len().next_multiple_of(FRAME * 4) + FRAME * 8, 0);
        for chunk in pcm[..split].chunks(FRAME * 4).chain(tail.chunks(FRAME * 4)) {
            let s = sample(lib, chunk.len() as u32, chunk)?;
            s.SetSampleTime(time(pos))?;
            s.SetSampleDuration(time(pos + chunk.len() / 4) - time(pos))?;
            pos += chunk.len() / 4;
            mft.ProcessInput(0, &s, 0)?;
            collect()?;
        }
        mft.ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0)?;
        mft.ProcessMessage(MFT_MESSAGE_COMMAND_DRAIN, 0)?;
        collect()?;
        mft.ProcessMessage(MFT_MESSAGE_NOTIFY_END_STREAMING, 0)?;
        let frames = length(&bytes, rate, KBPS).ok_or(E_FAIL)?;
        if !(pcm.len() / 4..=pcm.len() / 4 + FRAME * 6).contains(&frames) {
            return Err(E_FAIL.into());
        }
        Ok(bytes)
    }
}

fn length(mut data: &[u8], rate: u32, kbps: u32) -> Option<usize> {
    let mut frames = 0;
    while !data.is_empty() {
        let h = data.get(..4)?;
        let bitrates = [
            0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
        ];
        if h[0] != 255
            || h[1] & 0xfe != 0xfa
            || h[3] >> 6 == 3
            || bitrates[(h[2] >> 4) as usize] != kbps
            || [44100, 48000, 32000, 0][((h[2] >> 2) & 3) as usize] != rate
        {
            return None;
        }
        let size = 144000 * kbps / rate + u32::from((h[2] >> 1) & 1);
        data = data.get(size as usize..)?;
        frames += FRAME;
    }
    Some(frames)
}

pub fn run(rate: u32, wav: Option<&[u8]>) -> std::result::Result<Vec<u8>, String> {
    let invalid = "16ビットのステレオWAVを指定してください";
    let (rate, pcm) = if let Some(wav) = wav {
        let reader = hound::WavReader::new(wav).map_err(|_| invalid)?;
        let spec = reader.spec();
        let n = reader.len() as usize;
        if spec.bits_per_sample != 16
            || spec.channels != 2
            || spec.sample_format != hound::SampleFormat::Int
            || n == 0
            || !n.is_multiple_of(2)
            || (wav.get(12..16) == Some(b"fmt ") && wav.get(32..34) != Some(&[4, 0]))
        {
            return Err(invalid.into());
        }
        (
            spec.sample_rate,
            Some(reader.into_inner().get(..n * 2).ok_or(invalid)?),
        )
    } else {
        (rate, None)
    };
    if !matches!(rate, 44100 | 48000) {
        return Err("MP3 は44.1 kHzか48 kHzを指定してください".into());
    }
    with_mf(|lib| {
        let mft = encoder(lib, rate, KBPS)?;
        match pcm {
            Some(data) => encode(lib, &mft, data, rate),
            None => Ok(Vec::new()),
        }
    })
    .map_err(|error| {
        #[cfg(test)]
        eprintln!("Media Foundation: {error:?}");
        let _ = error;
        format!(
            "WindowsでMP3を書き出せません。WAVを選ぶか、FFmpegを用意してください。{}",
            crate::encode::HELP
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use windows::{
        Win32::UI::Shell::SHCreateMemStream,
        core::{Interface, w},
    };

    fn decode(lib: &Library, bytes: &[u8], rate: u32) -> Result<Vec<u8>> {
        unsafe {
            type Raw = *mut std::ffi::c_void;
            type Stream = unsafe extern "system" fn(Raw, *mut Option<IMFByteStream>) -> HRESULT;
            type Reader =
                unsafe extern "system" fn(Raw, Raw, *mut Option<IMFSourceReader>) -> HRESULT;
            let dll =
                Library::load_with_flags("mfreadwrite.dll", LOAD_LIBRARY_SEARCH_SYSTEM32).unwrap();
            let mem = SHCreateMemStream(Some(bytes)).ok_or(E_FAIL)?;
            let mut stream = None;
            lib.get::<Stream>("MFCreateMFByteStreamOnStream").unwrap()(mem.as_raw(), &mut stream)
                .ok()?;
            let stream = stream.ok_or(E_FAIL)?;
            stream
                .cast::<IMFAttributes>()?
                .SetString(&MF_BYTESTREAM_CONTENT_TYPE, w!("audio/mpeg"))?;
            let mut reader = None;
            dll.get::<Reader>("MFCreateSourceReaderFromByteStream")
                .unwrap()(stream.as_raw(), ptr::null_mut(), &mut reader)
            .ok()?;
            let reader = reader.ok_or(E_FAIL)?;
            let id = MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32;
            reader.SetCurrentMediaType(id, None, &media(lib, rate)?)?;
            let mut pcm = Vec::new();
            loop {
                let mut flags = 0;
                let mut s = None;
                reader.ReadSample(id, 0, None, Some(&mut flags), None, Some(&mut s))?;
                assert_eq!(flags & MF_SOURCE_READERF_ERROR.0 as u32, 0);
                if let Some(s) = s {
                    append(&s, &mut pcm)?;
                }
                if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                    break;
                }
            }
            Ok(pcm)
        }
    }

    fn wav(rate: u32, n: usize, silent: bool) -> Vec<u8> {
        let mut data = Vec::new();
        let spec = hound::WavSpec {
            channels: 2,
            sample_rate: rate,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut w = hound::WavWriter::new(std::io::Cursor::new(&mut data), spec).unwrap();
        for i in 0..n {
            for pos in [n / 8, n - 1 - n / 8] {
                w.write_sample(if !silent && i == pos { 30000_i16 } else { 0 })
                    .unwrap();
            }
        }
        w.finalize().unwrap();
        data
    }

    #[test]
    fn mp3_availability() {
        for rate in [88200, 96000] {
            assert!(
                run(0, Some(&wav(rate, 1, true)))
                    .unwrap_err()
                    .contains("48 kHz")
            );
        }
        let available = with_mf(|lib| candidates(lib).map(|list| !list.is_empty()));
        if available != Ok(true) {
            writeln!(
                std::io::stderr(),
                "流していない: WindowsのMP3変換器がないか、一覧を取得できません ({available:?})"
            )
            .unwrap();
        }
        if let Some(path) = std::env::var_os("GITHUB_OUTPUT") {
            writeln!(
                std::fs::OpenOptions::new().append(true).open(path).unwrap(),
                "mp3={}",
                available == Ok(true)
            )
            .unwrap();
        }
    }

    #[test]
    #[ignore = "WindowsのMP3変換器が必要。mp3_round_trip -- --ignored --nocapture で実行"]
    fn mp3_round_trip() {
        for rate in [44100, 48000] {
            run(rate, None).unwrap();
            for (n, silent) in [
                (1, false),
                (rate as usize / 100, false),
                (rate as usize + 37, false),
                (4608, true),
            ] {
                let mp3 = run(0, Some(&wav(rate, n, silent))).unwrap();
                let encoded = length(&mp3, rate, 192).unwrap();
                let pcm = with_mf(|lib| decode(lib, &mp3, rate)).unwrap();
                let total = pcm.len() / 4;
                println!(
                    "{rate} Hz input={n} encoded={encoded} decoded={total} delta={}",
                    total as i64 - n as i64
                );
                assert!((n..=n + 6 * FRAME).contains(&total));
                let peak = |ch: usize| {
                    pcm.as_chunks::<4>()
                        .0
                        .iter()
                        .enumerate()
                        .map(|(i, f)| (i, i16::from_le_bytes([f[ch], f[ch + 1]]).unsigned_abs()))
                        .max_by_key(|p| p.1)
                        .unwrap()
                };
                let (l, a) = peak(0);
                let (r, b) = peak(2);
                if silent {
                    assert!(a < 16 && b < 16);
                    continue;
                }
                assert!(a > 100 && b > 100);
                let head = l as i64 - (n / 8) as i64;
                let tail = (total - 1 - r) as i64 - (n / 8) as i64;
                let delay = r as i64 - (n - 1 - n / 8) as i64;
                println!("head={head} tail={tail} left_delay={head} right_delay={delay} samples");
                assert!((-16..=4608).contains(&head) && (-16..=4608).contains(&delay));
                assert!((head - delay).abs() <= 16);
                if n > 1 {
                    assert!(l < r)
                }
            }
        }
    }

    #[test]
    #[ignore = "20分の音声、約230 MBの入力を使用"]
    fn mp3_twenty_minutes() {
        let n = 48000 * 1200;
        let data = wav(48000, n, false);
        let start = std::time::Instant::now();
        let out = run(0, Some(&data)).unwrap();
        println!("20 minutes: {:?}, {} bytes", start.elapsed(), out.len());
        assert!(length(&out, 48000, 192).unwrap() >= n);
    }
}

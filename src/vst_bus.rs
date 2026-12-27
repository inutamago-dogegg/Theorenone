//! Isolated VST3 audio bus worker. Never load a module in the HTTP server.
#![allow(unsafe_op_in_unsafe_fn)]
use serde_json::{Value, json};
use std::{
    ffi::c_void,
    io::{Cursor, Seek, SeekFrom},
    ptr::null_mut,
    sync::Mutex,
};
use vst3::{Steinberg::Vst::*, Steinberg::*, *};
struct Stream(Mutex<Cursor<Vec<u8>>>);
impl Class for Stream {
    type Interfaces = (IBStream,);
}
impl IBStreamTrait for Stream {
    unsafe fn read(&self, p: *mut c_void, n: i32, count: *mut i32) -> i32 {
        if n < 0 || p.is_null() {
            return kInvalidArgument;
        }
        let mut reader = self.0.lock().unwrap();
        let buf = reader
            .get_ref()
            .get(reader.position() as usize..)
            .unwrap_or_default();
        let len = buf.len().min(n as usize);
        if len > 0 {
            std::ptr::copy_nonoverlapping(buf.as_ptr(), p.cast(), len);
        }
        reader.seek(SeekFrom::Current(len as i64)).unwrap();
        if !count.is_null() {
            *count = len as i32
        }
        if len > 0 { kResultOk } else { kResultFalse }
    }
    unsafe fn write(&self, _: *mut c_void, _: i32, _: *mut i32) -> i32 {
        kNotImplemented
    }
    unsafe fn seek(&self, n: i64, mode: i32, out: *mut i64) -> i32 {
        let from = match mode {
            0 if n >= 0 => SeekFrom::Start(n as u64),
            1 => SeekFrom::Current(n),
            2 => SeekFrom::End(n),
            _ => return kInvalidArgument,
        };
        let Ok(pos) = self.0.lock().unwrap().seek(from) else {
            return kInvalidArgument;
        };
        if !out.is_null() {
            *out = pos as i64
        }
        kResultOk
    }
    unsafe fn tell(&self, out: *mut i64) -> i32 {
        self.seek(0, 1, out)
    }
}
struct Host;
impl Class for Host {
    type Interfaces = (IHostApplication,);
}
impl IHostApplicationTrait for Host {
    unsafe fn getName(&self, p: *mut String128) -> i32 {
        if p.is_null() {
            return kInvalidArgument;
        }
        *p = [0; 128];
        for (a, b) in (*p).iter_mut().zip("Theorenone".encode_utf16()) {
            *a = b
        }
        kResultOk
    }
    unsafe fn createInstance(&self, _: *mut TUID, _: *mut TUID, out: *mut *mut c_void) -> i32 {
        if !out.is_null() {
            *out = null_mut()
        }
        kNoInterface
    }
}
#[derive(serde::Deserialize)]
struct Job {
    #[serde(default)]
    changes: Vec<(u32, String, f64)>,
    #[serde(default)]
    frames: u32,
    #[serde(default)]
    event_bus: i32,
    #[serde(default)]
    events: Vec<(u32, i16, i16, u8, f32)>,
    module: String,
    cid: String,
    state: String,
    source: String,
    key: String,
    out: String,
    #[serde(default)]
    returns: Vec<(usize, String)>,
    input: usize,
    output: usize,
    level: f32,
}
fn require(ok: bool, msg: &str) -> Result<(), String> {
    if ok { Ok(()) } else { Err(msg.into()) }
}

struct Events(Vec<Event>);
impl Class for Events {
    type Interfaces = (IEventList,);
}
impl IEventListTrait for Events {
    unsafe fn getEventCount(&self) -> i32 {
        self.0.len() as i32
    }
    unsafe fn getEvent(&self, index: i32, out: *mut Event) -> i32 {
        if out.is_null() {
            return kInvalidArgument;
        }
        if let Some(e) = self.0.get(index as usize) {
            *out = *e;
            kResultOk
        } else {
            kResultFalse
        }
    }
    unsafe fn addEvent(&self, _: *mut Event) -> i32 {
        kNotImplemented
    }
}
fn block_events(j: &Job, at: u32, cursor: &mut usize) -> ComPtr<IEventList> {
    let mut events = vec![];
    while let Some(&(time, channel, pitch, vel, tuning)) = j.events.get(*cursor) {
        if time >= at + 512 {
            break;
        }
        let mut e: Event = unsafe { std::mem::zeroed() };
        e.busIndex = j.event_bus;
        e.sampleOffset = time.saturating_sub(at) as i32;
        if vel == 0 {
            e.r#type = 1;
            e.__field0.noteOff = NoteOffEvent {
                channel,
                pitch,
                velocity: 0.,
                noteId: -1,
                tuning,
            };
        } else {
            e.__field0.noteOn = NoteOnEvent {
                channel,
                pitch,
                velocity: vel as f32 / 127.,
                noteId: -1,
                tuning,
                length: 0,
            };
        }
        events.push(e);
        *cursor += 1;
    }
    ComWrapper::new(Events(events))
        .to_com_ptr::<IEventList>()
        .unwrap()
}
struct Buses {
    samples: Vec<Vec<[f32; 512]>>,
    _pointers: Vec<Vec<*mut f32>>,
    buffers: Vec<AudioBusBuffers>,
    names: Vec<Value>,
}
impl Buses {
    unsafe fn new(c: &ComPtr<IComponent>, dir: i32, selected: usize) -> Result<Self, String> {
        let count = c.getBusCount(0, dir);
        require((0..=64).contains(&count), "Invalid bus count")?;
        let mut samples = vec![];
        let mut names = vec![];
        for i in 0..count {
            let mut info: BusInfo = std::mem::zeroed();
            require(
                c.getBusInfo(0, dir, i, &mut info) == 0 && (1..=64).contains(&info.channelCount),
                "Invalid audio bus",
            )?;
            let name = String::from_utf16_lossy(
                &info.name[..info.name.iter().position(|&s| s == 0).unwrap_or(128)],
            );
            names.push(json!({"name":name,"channels":info.channelCount}));
            samples.push(vec![[0.0; 512]; info.channelCount as usize]);
            let active = selected == i as usize || (dir == 0 && i == 0);
            let result = c.activateBus(0, dir, i, active as u8);
            require(
                !active || result == 0 || info.flags & 1 != 0,
                "Cannot activate VST3 bus",
            )?;
        }
        let mut pointers = samples
            .iter_mut()
            .map(|v| v.iter_mut().map(|b| b.as_mut_ptr()).collect::<Vec<_>>())
            .collect::<Vec<_>>();
        let buffers = pointers
            .iter_mut()
            .map(|v| AudioBusBuffers {
                numChannels: v.len() as i32,
                silenceFlags: 0,
                __field0: AudioBusBuffers__type0 {
                    channelBuffers32: v.as_mut_ptr(),
                },
            })
            .collect();
        Ok(Self {
            samples,
            _pointers: pointers,
            buffers,
            names,
        })
    }
    fn fill(&mut self, id: usize, reader: &mut impl Iterator<Item = i16>, gain: f32) {
        let channels = &mut self.samples[id];
        for i in 0..512 {
            let mut next = || reader.next().unwrap_or_default() as f32 * gain / 32768.;
            let (l, r) = (next(), next());
            if channels.len() == 1 {
                channels[0][i] = (l + r) * 0.5
            } else {
                channels[0][i] = l;
                channels[1][i] = r
            }
        }
    }
}

struct Queue(u32, Vec<(i32, f64)>);
impl Class for Queue {
    type Interfaces = (IParamValueQueue,);
}
impl IParamValueQueueTrait for Queue {
    unsafe fn getParameterId(&self) -> u32 {
        self.0
    }
    unsafe fn getPointCount(&self) -> i32 {
        self.1.len() as i32
    }
    unsafe fn getPoint(&self, i: i32, offset: *mut i32, value: *mut f64) -> i32 {
        if let Some(&(t, v)) = self.1.get(i as usize) {
            *offset = t;
            *value = v;
            kResultOk
        } else {
            kResultFalse
        }
    }
    unsafe fn addPoint(&self, _: i32, _: f64, _: *mut i32) -> i32 {
        kNotImplemented
    }
}
struct Changes(Vec<ComPtr<IParamValueQueue>>);
impl Class for Changes {
    type Interfaces = (IParameterChanges,);
}
impl IParameterChangesTrait for Changes {
    unsafe fn getParameterCount(&self) -> i32 {
        self.0.len() as i32
    }
    unsafe fn getParameterData(&self, i: i32) -> *mut IParamValueQueue {
        self.0.get(i as usize).map_or(null_mut(), |v| v.as_ptr())
    }
    unsafe fn addParameterData(&self, _: *const u32, _: *mut i32) -> *mut IParamValueQueue {
        null_mut()
    }
}
type Automation = std::collections::BTreeMap<u32, std::collections::BTreeMap<u32, Vec<(i32, f64)>>>;
unsafe fn automation(controller: &ComPtr<IEditController>, j: &Job) -> Result<Automation, String> {
    let mut ids = std::collections::HashMap::new();
    for i in 0..controller.getParameterCount() {
        let mut info: ParameterInfo = std::mem::zeroed();
        if controller.getParameterInfo(i, &mut info) == 0 {
            let title = String::from_utf16_lossy(
                &info.title[..info.title.iter().position(|v| *v == 0).unwrap_or(128)],
            );
            ids.entry(title)
                .and_modify(|v| *v = None)
                .or_insert(Some(info.id));
        }
    }
    let mut blocks = Automation::new();
    for (time, key, v) in &j.changes {
        let id = ids
            .get(key)
            .copied()
            .flatten()
            .ok_or_else(|| format!("VST3 parameter missing or ambiguous: {key}"))?;
        blocks
            .entry(time / 512)
            .or_default()
            .entry(id)
            .or_default()
            .push(((time % 512) as i32, *v));
    }
    Ok(blocks)
}
unsafe fn process(
    c: &ComPtr<IComponent>,
    j: &Job,
    mut blocks: Automation,
) -> Result<Value, String> {
    let cpu = c
        .cast::<IAudioProcessor>()
        .ok_or("音声処理を開始できません。VST3を確認してください")?;
    let state = ComWrapper::new(Stream(Mutex::new(Cursor::new(
        std::fs::read(&j.state).map_err(|e| e.to_string())?,
    ))))
    .to_com_ptr::<IBStream>()
    .unwrap();
    require(c.setState(state.as_ptr()) == 0, "VST3 state rejected")?;
    let mut inputs = Buses::new(c, 0, j.input)?;
    let mut outputs = Buses::new(c, 1, j.output)?;
    require(j.returns.len() <= 63, "Too many returns")?;
    for (index, _) in &j.returns {
        require(
            *index < outputs.samples.len()
                && *index != j.output
                && c.activateBus(0, 1, *index as i32, 1) == 0,
            "Unavailable return bus",
        )?;
    }
    let mut result = json!({"inputs":inputs.names,"outputs":outputs.names,"classId":j.cid});

    let event_count = c.getBusCount(1, 0);
    result["eventInputs"] = json!(event_count);
    if j.frames > 0 {
        require(
            j.frames <= 44100 * 900 && (0..event_count).contains(&j.event_bus),
            "MIDI入力端子を確認してください",
        )?;
        c.activateBus(1, 0, j.event_bus, 1);
    }
    if j.source.is_empty() && j.frames == 0 {
        return Ok(result);
    }
    require(
        (j.frames > 0 || j.input < inputs.samples.len()) && j.output < outputs.samples.len(),
        "指定した VST3 入出力がありません",
    )?;
    let mut setup = ProcessSetup {
        processMode: 0,
        symbolicSampleSize: 0,
        maxSamplesPerBlock: 512,
        sampleRate: 44100.,
    };
    require(
        cpu.setupProcessing(&mut setup) == 0 && c.setActive(1) == 0,
        "VST3 setup failed",
    )?;
    cpu.setProcessing(1);
    let latency = cpu.getLatencySamples();
    require(latency <= 441000, "Excessive VST3 latency")?;
    let read = |path: &str| -> Result<_, String> {
        let r = hound::WavReader::open(path).map_err(|e| e.to_string())?;
        let spec = r.spec();
        require(
            spec.channels == 2 && spec.sample_rate == 44100 && spec.bits_per_sample == 16,
            "Invalid audio format",
        )?;
        Ok(r)
    };

    let mut src = if j.frames > 0 {
        None
    } else {
        Some(read(&j.source)?)
    };
    let frames = src.as_ref().map_or(j.frames, |r| r.duration());
    let mut cursor = 0;
    let mut key = if j.input > 0 {
        Some(read(&j.key)?)
    } else {
        None
    };
    let mut writers = std::iter::once((j.output, &j.out))
        .chain(j.returns.iter().map(|(index, path)| (*index, path)))
        .map(|(index, path)| {
            hound::WavWriter::create(
                path,
                hound::WavSpec {
                    channels: 2,
                    sample_rate: 44100,
                    bits_per_sample: 16,
                    sample_format: hound::SampleFormat::Int,
                },
            )
            .map(|writer| (index, writer))
            .map_err(|e| e.to_string())
        })
        .collect::<Result<Vec<_>, _>>()?;
    for start in (0..frames + latency).step_by(512) {
        if let Some(r) = &mut src {
            inputs.fill(0, &mut r.samples::<i16>().map(Result::unwrap), 1.);
        }
        let params = ComWrapper::new(Changes(
            blocks
                .remove(&(start / 512))
                .unwrap_or_default()
                .into_iter()
                .map(|(id, points)| {
                    ComWrapper::new(Queue(id, points))
                        .to_com_ptr::<IParamValueQueue>()
                        .unwrap()
                })
                .collect(),
        ))
        .to_com_ptr::<IParameterChanges>()
        .unwrap();
        let events = block_events(j, start, &mut cursor);
        if let Some(r) = &mut key {
            inputs.fill(
                j.input,
                &mut r.samples::<i16>().map(Result::unwrap),
                j.level,
            )
        }
        for b in inputs.buffers.iter_mut().chain(&mut outputs.buffers) {
            b.silenceFlags = 0
        }
        let mut data = ProcessData {
            inputParameterChanges: params.as_ptr(),
            inputEvents: events.as_ptr(),
            numSamples: 512,
            numInputs: inputs.buffers.len() as _,
            numOutputs: outputs.buffers.len() as _,
            inputs: inputs.buffers.as_mut_ptr(),
            outputs: outputs.buffers.as_mut_ptr(),
            ..std::mem::zeroed()
        };
        require(cpu.process(&mut data) == 0, "VST3 processing failed")?;
        for (bus, writer) in &mut writers {
            let channels = &outputs.samples[*bus];
            for i in 0..512 {
                if !(latency..frames + latency).contains(&(start + i)) {
                    continue;
                }
                for ch in 0..2 {
                    let index = ch % channels.len();
                    let sample = if outputs.buffers[*bus].silenceFlags & (1 << index) != 0 {
                        0.
                    } else {
                        channels[index][i as usize]
                    };
                    writer
                        .write_sample((sample.clamp(-1., 1.) * 32767.) as i16)
                        .map_err(|e| e.to_string())?;
                }
            }
        }
    }
    for (_, writer) in writers {
        writer.finalize().map_err(|e| e.to_string())?;
    }
    cpu.setProcessing(0);
    c.setActive(0);
    result["frames"] = json!(frames);
    result["latency"] = json!(latency);
    Ok(result)
}
unsafe fn run(j: Job) -> Result<Value, String> {
    let module = libloading::Library::new(&j.module).map_err(|e| e.to_string())?;
    if let Ok(init) = module.get::<unsafe extern "system" fn() -> bool>(b"InitDll") {
        require(init(), "InitDll failed")?;
    }
    let get = module
        .get::<unsafe extern "system" fn() -> *mut IPluginFactory>(b"GetPluginFactory")
        .map_err(|e| e.to_string())?;
    let factory = ComPtr::from_raw(get()).ok_or("VST3を読み込めません。プラグインのインストールを確認してください")?;
    let mut raw = null_mut();
    for i in 0..factory.countClasses() {
        let mut info: PClassInfo = std::mem::zeroed();
        if factory.getClassInfo(i, &mut info) != 0 {
            continue;
        }
        let bytes = info.cid.map(|x| x as u8);
        let hex = |v: [u8; 16]| v.iter().map(|b| format!("{b:02X}")).collect::<String>();
        let mut swapped = bytes;
        swapped[..4].reverse();
        swapped[4..6].reverse();
        swapped[6..8].reverse();
        if j.cid == hex(bytes) || j.cid == hex(swapped) {
            factory.createInstance(info.cid.as_ptr(), IComponent_iid.as_ptr(), &mut raw);
            break;
        }
    }
    let component = ComPtr::<IComponent>::from_raw(raw.cast()).ok_or("このVST3を使えません。プラグインを選び直してください")?;
    let host = ComWrapper::new(Host)
        .to_com_ptr::<IHostApplication>()
        .unwrap();
    require(
        component.initialize(host.as_ptr().cast()) == 0,
        "VST3 init failed",
    )?;

    let result = if j.changes.is_empty() {
        process(&component, &j, Automation::new())
    } else if let Some(ctrl) = component.cast::<IEditController>() {
        process(&component, &j, automation(&ctrl, &j)?)
    } else {
        let mut id = [0; 16];
        require(
            component.getControllerClassId(&mut id) == 0,
            "VST3 controller unavailable",
        )?;
        let mut raw = null_mut();
        factory.createInstance(id.as_ptr(), IEditController_iid.as_ptr(), &mut raw);
        let ctrl =
            ComPtr::<IEditController>::from_raw(raw.cast()).ok_or("VST3の操作を準備できません。プラグインを確認してください")?;
        require(
            ctrl.initialize(host.as_ptr().cast()) == 0,
            "Cannot initialize controller",
        )?;

        let pair = component
            .cast::<IConnectionPoint>()
            .zip(ctrl.cast::<IConnectionPoint>());
        if let Some((a, b)) = &pair {
            a.connect(b.as_ptr());
            b.connect(a.as_ptr());
        }
        let changes = automation(&ctrl, &j).and_then(|blocks| process(&component, &j, blocks));
        if let Some((a, b)) = pair {
            b.disconnect(a.as_ptr());
            a.disconnect(b.as_ptr());
        }

        ctrl.terminate();
        changes
    };
    component.terminate();
    drop(component);
    drop(factory);
    if let Ok(exit) = module.get::<unsafe extern "system" fn() -> bool>(b"ExitDll") {
        exit();
    }
    result
}
pub fn worker() {
    let job: Job = serde_json::from_reader(std::io::stdin()).unwrap();
    let result = unsafe { run(job) }.unwrap_or_else(|e| json!({"error":e}));
    println!("{result}");
}

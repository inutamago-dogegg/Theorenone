use super::*;
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

const ARGS: [&str; 2] = ["tool", ORIGIN];
const PAGE: &str = "https://example.invalid/garden";

struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        let n = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("theo-browser-{}-{n}", std::process::id()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
    fn shelf(&self) -> Shelf {
        Shelf::open(self.0.join("shelf"), "a").unwrap()
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}

fn frame(bytes: &[u8]) -> Vec<u8> {
    let mut input = (bytes.len() as u32).to_ne_bytes().to_vec();
    input.extend_from_slice(bytes);
    input
}
fn exchange(temp: &Temp, input: &[u8]) -> Value {
    let mut output = Vec::new();
    serve(&ARGS, (&temp.shelf(), &temp.0), input, &mut output).unwrap();
    assert_eq!(output, frame(&output[4..]));
    read(output.as_slice()).unwrap()
}
fn send(temp: &Temp, data: Value) -> Value {
    exchange(temp, &frame(&serde_json::to_vec(&data).unwrap()))
}
fn item(temp: &Temp) -> Value {
    let shelf = temp.shelf();
    let list = shelf.list().unwrap();
    assert_eq!(list.items.len(), 1);
    assert!(!list.items[0].removed);
    shelf.info(&list.items[0].id).unwrap()
}

#[test]
fn rejects_bad_input() {
    let temp = Temp::new();
    let mut output = Vec::new();
    assert!(!called(&["tool"]));
    assert!(
        serve(
            &["tool", "chrome-extension://other/"],
            (&temp.shelf(), &temp.0),
            io::empty(),
            &mut output
        )
        .is_err()
    );
    assert!(output.is_empty() && !temp.0.join("last-called").exists());
    for input in [
        vec![1, 2],
        4u32.to_ne_bytes().to_vec(),
        ((MAX_MESSAGE + 1) as u32).to_ne_bytes().to_vec(),
        frame(b"no"),
        frame(&[255]),
    ] {
        let reply = exchange(&temp, &input);
        assert_eq!(reply["ok"], false);
        assert!(reply["reason"].is_string());
    }
    for data in [
        json!({"title":"題"}),
        json!({"url":"file:///a"}),
        json!({"url":PAGE,"at":-1}),
        json!({"url":PAGE,"at":"NaN"}),
    ] {
        assert_eq!(send(&temp, data)["ok"], false)
    }
    assert!(!temp.0.join("shelf").exists());
}

#[test]
fn page_moment_repeat_restore() {
    let temp = Temp::new();
    let data = json!({"url":PAGE,"title":"庭".repeat(600),"author":"人","site":"園","at":2.5});
    assert_eq!(
        send(&temp, data.clone()),
        json!({"ok":true,"already":false,"picture":false})
    );
    assert_eq!(send(&temp, data.clone())["already"], true);
    let v = item(&temp);
    assert_eq!(v["title"], "庭".repeat(512));
    assert_eq!(v["author"], "人");
    assert_eq!(v["site"], "園");
    assert_eq!(v["moments"][0]["at"], 2.5);
    assert_eq!(v["moments"].as_array().unwrap().len(), 1);
    temp.shelf().hide(v["id"].as_str().unwrap()).unwrap();
    assert_eq!(send(&temp, data)["already"], true);
    assert_eq!(item(&temp)["id"], v["id"]);
    assert_eq!(fs::read(temp.0.join("last-called")).unwrap(), b"1");
}

#[test]
fn page_without_title() {
    let temp = Temp::new();
    assert_eq!(send(&temp, json!({"url":PAGE}))["ok"], true);
    assert_eq!(item(&temp)["url"], PAGE);
}

#[test]
fn bytes_or_picture_link() {
    let temp = Temp::new();
    let png = include_bytes!("extension/16.png");
    let reply = send(
        &temp,
        json!({"url":PAGE,"image":"https://example.invalid/a","bytes":BASE64_STANDARD.encode(png)}),
    );
    assert_eq!(reply["picture"], true);
    let v = item(&temp);
    assert_eq!(v["ext"], "png");
    assert_eq!(v["url"], PAGE);
    let temp = Temp::new();
    let cover = "https://127.0.0.1/a";
    let reply = send(
        &temp,
        json!({"url":PAGE,"image":cover,"bytes":BASE64_STANDARD.encode(b"fake")}),
    );
    assert_eq!(reply, json!({"ok":true,"already":false,"picture":false}));
    let v = item(&temp);
    assert_eq!(v["ext"], "txt");
    assert_eq!(v["medium"], "picture");
    assert_eq!(v["cover"], cover);
}

#[test]
fn fetch_one_picture() {
    use std::{
        io::{BufRead, BufReader},
        net::TcpListener,
        time::Duration,
    };
    let temp = Temp::new();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut client = net::Net::new(Duration::from_secs(3));
    client.local = Some(listener.local_addr().unwrap().port());
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let headers = BufReader::new(&stream)
            .lines()
            .map_while(Result::ok)
            .take_while(|s| !s.is_empty())
            .collect::<Vec<_>>();
        assert!(
            headers
                .iter()
                .any(|s| s.eq_ignore_ascii_case(&format!("Referer: {PAGE}")))
        );
        let png = include_bytes!("extension/16.png");
        write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\n\r\n",
            png.len()
        )
        .unwrap();
        stream.write_all(png).unwrap();
    });
    let data = json!({"url":PAGE,"image":"https://example.invalid/image","bytes":"!"});
    let result = save(&temp.shelf(), &data, |url, page| {
        client.image(url, Some(page), MAX_IMAGE, &|| false).ok()
    })
    .unwrap();
    assert_eq!(result["picture"], true);
    server.join().unwrap();
    assert_eq!(item(&temp)["ext"], "png");
}

#[test]
fn key_and_permissions() {
    let m: Value = serde_json::from_str(include_str!("extension/manifest.json")).unwrap();
    let key = BASE64_STANDARD.decode(m["key"].as_str().unwrap()).unwrap();
    let id: String = Sha256::digest(key)[..16]
        .iter()
        .flat_map(|&b| [b >> 4, b & 15])
        .map(|n| char::from(b'a' + n))
        .collect();
    assert_eq!(ORIGIN, format!("chrome-extension://{id}/"));
    assert_eq!(m["manifest_version"], 3);
    assert_eq!(
        m["permissions"],
        json!(["activeTab", "scripting", "contextMenus", "nativeMessaging"])
    );
    for key in [
        "host_permissions",
        "optional_permissions",
        "optional_host_permissions",
        "content_scripts",
    ] {
        assert!(m.get(key).is_none());
    }
}

#[cfg(windows)]
struct TestRoot(PathBuf);
#[cfg(windows)]
impl Drop for TestRoot {
    fn drop(&mut self) {
        registry::cleanup(&self.0)
    }
}

#[test]
fn registration_ownership() {
    let temp = Temp::new();
    #[cfg(windows)]
    let root = {
        let n = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = TestRoot(PathBuf::from(format!(r"Software\TheocoreTest\{n}")));
        registry::set(&root.0.join(r"Microsoft\Edge"), Path::new("test")).unwrap();
        root
    };
    #[cfg(not(windows))]
    let root = {
        let root = Temp::new();
        #[cfg(target_os = "macos")]
        let edge = "Microsoft Edge";
        #[cfg(not(target_os = "macos"))]
        let edge = "microsoft-edge";
        fs::create_dir(root.0.join(edge)).unwrap();
        root
    };
    let mut place = Place::new(&root.0);
    place.name = "test.references".into();
    let first = temp.0.join("one.exe");
    let second = temp.0.join("two.exe");
    let dir = temp.0.join("extension");
    // 入れていない人には、起動しただけでは何も書かない。
    assert!(!refresh(&first, &dir, &place).unwrap() && !dir.exists());
    install(&first, &dir, &place).unwrap();
    assert!(!refresh(&first, &dir, &place).unwrap());
    let states = state(&first, &dir, &place).unwrap();
    assert_eq!(states.iter().filter(|s| s.registered).count(), 1);
    assert!(states[1].installed && states[1].ours && states[1].current);
    assert!(
        fs::read_to_string(dir.join("worker.js"))
            .unwrap()
            .contains("test.references")
    );
    fs::write(dir.join("manifest.json"), b"{}").unwrap();
    assert!(!state(&first, &dir, &place).unwrap()[1].current);
    fs::write(dir.join("message.js"), b"old").unwrap();
    assert!(!state(&first, &dir, &place).unwrap()[1].current);
    // 版を替えて exe の場所が変わっても、起動しただけで続きから使える。
    assert!(refresh(&second, &dir, &place).unwrap());
    let states = state(&second, &dir, &place).unwrap();
    assert!(states[1].ours && states[1].current);
    assert_eq!(states.iter().filter(|s| s.registered).count(), 1);
    // 別のツールが後から登録したら、奪い返さない。
    let other = temp.0.join("other");
    install(&first, &other, &place).unwrap();
    assert!(!refresh(&second, &dir, &place).unwrap());
    assert!(state(&first, &other, &place).unwrap()[1].ours);
    install(&second, &dir, &place).unwrap();
    remove(&first, &place).unwrap();
    assert!(!state(&first, &dir, &place).unwrap()[1].ours);
    assert!(state(&second, &dir, &place).unwrap()[1].ours);
    serve(
        &ARGS,
        (&temp.shelf(), &dir),
        frame(b"{}").as_slice(),
        io::sink(),
    )
    .unwrap();
    assert!(
        state(&second, &dir, &place).unwrap()[1]
            .last_called
            .is_some()
    );
    #[cfg(windows)]
    let file = dir.join("test.references.host.json");
    #[cfg(not(windows))]
    let file = root
        .0
        .join(if cfg!(target_os = "macos") {
            "Microsoft Edge"
        } else {
            "microsoft-edge"
        })
        .join("NativeMessagingHosts/test.references.json");
    let original = fs::read(&file).unwrap();
    let mut unknown: Value = serde_json::from_slice(&original).unwrap();
    assert_eq!(unknown["allowed_origins"], json!([ORIGIN]));
    unknown["extra"] = json!(1);
    fs::write(&file, serde_json::to_vec(&unknown).unwrap()).unwrap();
    remove(&second, &place).unwrap();
    assert!(state(&second, &dir, &place).unwrap()[1].registered);
    fs::write(&file, original).unwrap();
    remove(&second, &place).unwrap();
    assert!(!state(&second, &dir, &place).unwrap()[1].registered);
    // 動いている中身が前の版なら、書き出し済みの時だけ読み直させる。
    let ask = |version: &str| {
        let mut out = Vec::new();
        let input = frame(&serde_json::to_vec(&json!({"version":version})).unwrap());
        serve(&ARGS, (&temp.shelf(), &dir), input.as_slice(), &mut out).unwrap();
        read(out.as_slice()).unwrap()["reload"] == true
    };
    assert!(ask("old") && !ask(&registration::version()));
    fs::write(dir.join("worker.js"), b"old").unwrap();
    assert!(!ask("old"));
    // 外した後は、起動しても登録し直さない。
    assert!(!refresh(&first, &dir, &place).unwrap());
    assert!(!state(&first, &dir, &place).unwrap()[1].registered);
}

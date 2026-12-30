//! 家庭内の番地へつながない読み取り。
use super::page::Failure;
use std::{
    io::{ErrorKind, Read},
    net::{IpAddr, Ipv4Addr},
    sync::{Arc, OnceLock},
    time::{Duration, Instant},
};
use ureq::{
    Agent, Error,
    config::Config,
    http::Uri,
    tls::TlsConfig,
    unversioned::{
        resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver},
        transport::{DefaultConnector, NextTimeout},
    },
};
use url::Url;

static NAME: OnceLock<String> = OnceLock::new();
/// Wikimediaへ名乗るツールの名前と連絡先。`名前/版 (URL)` の形で、起動の時に一度だけ渡す。
/// ほかの所へは送らない。渡さなければ、名乗らずに少ない回数で探す。
pub fn introduce(name: &str) {
    let _ = NAME.set(name.to_owned());
}
#[cfg(feature = "assist")]
pub(super) fn introduced() -> bool {
    NAME.get().is_some()
}
fn agent<'a>(url: &Url, name: Option<&'a str>) -> &'a str {
    let wikimedia = url.scheme() == "https"
        && url
            .host_str()
            .is_some_and(|h| h == "wikimedia.org" || h.ends_with(".wikimedia.org"));
    name.filter(|_| wikimedia)
        .unwrap_or("Mozilla/5.0 (compatible; LinkPreview/1.0)")
}

pub(super) fn public(ip: IpAddr) -> bool {
    let v4 = match ip {
        IpAddr::V4(a) => a,
        IpAddr::V6(a) => {
            let [x, y, z, w, u, v, m, n] = a.segments();
            match (x, y, z, w, u, v) {
                (0, 0, 0, 0, 0, 0 | 0xffff) | (0x64, 0xff9b, 0, 0, 0, 0) => {
                    Ipv4Addr::from((u32::from(m) << 16) | u32::from(n))
                }
                (0x2002, ..) => Ipv4Addr::from((u32::from(y) << 16) | u32::from(z)),
                (0x2001, 0xdb8, ..) => return false,
                _ => return !matches!(x, 0xfc00..=0xfdff | 0xfe80..=0xffff),
            }
        }
    };
    !matches!(
        v4.octets(),
        [0 | 10 | 127 | 224..=255, ..]
            | [100, 64..=127, ..]
            | [169, 254, ..]
            | [172, 16..=31, ..]
            | [192, 0, 0 | 2, _]
            | [192, 168, ..]
            | [198, 18 | 19, ..]
            | [198, 51, 100, _]
            | [203, 0, 113, _]
    )
}

#[derive(Debug)]
struct Checked {
    #[cfg(test)]
    local: Option<u16>,
}
impl Resolver for Checked {
    fn resolve(
        &self,
        uri: &Uri,
        config: &Config,
        timeout: NextTimeout,
    ) -> Result<ResolvedSocketAddrs, Error> {
        let resolve = || DefaultResolver::default().resolve(uri, config, timeout);
        #[cfg(not(test))]
        let resolved = resolve()?;
        #[cfg(test)]
        let resolved = if let Some(port) = self.local {
            // 先に架空のDNSの結果を検査し、通った接続だけを試験サーバーへ向ける。
            let host = uri.host().unwrap_or_default().trim_matches(['[', ']']);
            let mut addrs = self.empty();
            if matches!(host, "private.test" | "mixed.test") {
                addrs.push(([10, 0, 0, 1], port).into());
            }
            if host != "private.test" {
                let ip = host
                    .parse::<IpAddr>()
                    .unwrap_or(IpAddr::V4(Ipv4Addr::new(8, 8, 8, 8)));
                addrs.push((ip, port).into());
            }
            addrs
        } else {
            resolve()?
        };
        let mut safe = self.empty();
        for addr in resolved.iter() {
            #[cfg(test)]
            if let Some(port) = self.local {
                if public(addr.ip()) || addr.ip() == Ipv4Addr::LOCALHOST {
                    safe.push((Ipv4Addr::LOCALHOST, port).into());
                }
                continue;
            }
            if public(addr.ip()) {
                safe.push(*addr)
            }
        }
        if safe.is_empty() {
            return Err(Error::Io(ErrorKind::PermissionDenied.into()));
        }
        Ok(safe)
    }
}

fn failure(e: Error) -> Failure {
    match e {
        Error::Timeout(_) => Failure::Timeout,
        Error::Io(e) if e.kind() == ErrorKind::PermissionDenied => Failure::Private,
        Error::Io(e) if e.kind() == ErrorKind::TimedOut => Failure::Timeout,
        Error::HostNotFound | Error::Io(_) => Failure::Offline,
        _ => Failure::Other,
    }
}
pub(super) struct Reply {
    pub status: u16,
    pub url: Url,
    pub kind: String,
    pub bytes: Vec<u8>,
}
#[derive(Clone, Copy)]
pub(super) struct Net {
    end: Instant,
    /// 上限を超えた返事を、断らずに読めた所まで使う。
    pub cut: bool,
    #[cfg(test)]
    pub local: Option<u16>,
}
impl Net {
    pub fn new(time: Duration) -> Self {
        Self {
            end: Instant::now() + time,
            cut: false,
            #[cfg(test)]
            local: None,
        }
    }
    /// 同じ終わりの時刻の中で、もっと早く諦める。
    pub fn within(mut self, time: Duration) -> Self {
        self.end = self.end.min(Instant::now() + time);
        self
    }
    fn remaining(&self, cancelled: &dyn Fn() -> bool) -> Result<Duration, Failure> {
        if cancelled() {
            return Err(Failure::Cancelled);
        }
        self.end
            .checked_duration_since(Instant::now())
            .ok_or(Failure::Timeout)
    }
    pub fn read(
        &self,
        url: Url,
        post: Option<&str>,
        referer: Option<&str>,
        limit: usize,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<Reply, Failure> {
        let reply = self.request(url, post, referer, limit, cancelled)?;
        if reply.status == 401 {
            return Err(Failure::Refused);
        }
        Ok(reply)
    }
    pub fn request(
        &self,
        mut url: Url,
        mut post: Option<&str>,
        referer: Option<&str>,
        limit: usize,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<Reply, Failure> {
        // 耐量子の鍵交換を持つ aws-lc は、組み立てにCの道具が要る。
        #[allow(deprecated)]
        let tls = TlsConfig::builder()
            .unversioned_rustls_crypto_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .build();
        for hop in 0..=5 {
            if !matches!(url.scheme(), "http" | "https")
                || !url.has_host()
                || !url.username().is_empty()
                || url.password().is_some()
            {
                return Err(Failure::Invalid);
            }
            let config = Agent::config_builder()
                .proxy(None)
                .max_redirects(0)
                .http_status_as_error(false)
                .timeout_global(Some(self.remaining(cancelled)?))
                .tls_config(tls.clone())
                .user_agent(agent(&url, NAME.get().map(String::as_str)))
                .build();
            let agent = Agent::with_parts(
                config,
                DefaultConnector::default(),
                Checked {
                    #[cfg(test)]
                    local: self.local,
                },
            );
            let target = &url[..url::Position::AfterQuery];
            #[cfg(test)]
            let target = if self.local.is_some() {
                target.replacen("https://", "http://", 1)
            } else {
                target.to_owned()
            };
            #[cfg(test)]
            let target = target.as_str();
            let mut res = if let Some(body) = post {
                agent
                    .post(target)
                    .header("Content-Type", "application/json")
                    .send(body)
            } else {
                let mut get = agent.get(target);
                if let Some(r) = referer {
                    get = get.header("Referer", r)
                }
                get.call()
            }
            .map_err(failure)?;
            self.remaining(cancelled)?;
            let header = |key: &str| {
                res.headers()
                    .get(key)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or_default()
                    .to_owned()
            };
            let status = res.status().as_u16();
            match status {
                200..=299 => (),
                status @ (301 | 302 | 303 | 307 | 308) if hop < 5 => {
                    let location = header("location");
                    if location.is_empty() {
                        return Err(Failure::Other);
                    }
                    let next = url.join(&location).map_err(|_| Failure::Invalid)?;
                    if url.scheme() == "https" && next.scheme() == "http" {
                        return Err(Failure::Refused);
                    }
                    if status <= 303 {
                        post = None
                    }
                    url = next;
                    continue;
                }
                404 | 410 => return Err(Failure::Gone),
                401 => {
                    return Ok(Reply {
                        status,
                        url,
                        kind: String::new(),
                        bytes: Vec::new(),
                    });
                }
                403 | 407 | 429 | 451 => return Err(Failure::Refused),
                408 | 504 => return Err(Failure::Timeout),
                413 => return Err(Failure::TooLarge),
                _ => return Err(Failure::Other),
            }
            let kind = header("content-type");
            let mut reader = res.body_mut().as_reader();
            let mut bytes = Vec::new();
            let mut buf = [0; 16384];
            loop {
                self.remaining(cancelled)?;
                let n = reader.read(&mut buf).map_err(|e| failure(e.into()))?;
                self.remaining(cancelled)?;
                if n == 0 {
                    return Ok(Reply {
                        status,
                        url,
                        kind,
                        bytes,
                    });
                }
                if n > limit - bytes.len() {
                    if !self.cut {
                        return Err(Failure::TooLarge);
                    }
                    bytes.extend_from_slice(&buf[..limit - bytes.len()]);
                    return Ok(Reply {
                        status,
                        url,
                        kind,
                        bytes,
                    });
                }
                bytes.extend_from_slice(&buf[..n]);
            }
        }
        Err(Failure::Other)
    }

    pub fn image(
        &self,
        url: &str,
        referer: Option<&str>,
        limit: usize,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<(&'static str, Vec<u8>), Failure> {
        let limit = if limit == 0 { 32 * 1024 * 1024 } else { limit };
        let reply = self.read(
            Url::parse(url).map_err(|_| Failure::Invalid)?,
            None,
            referer,
            limit,
            cancelled,
        )?;
        let b = reply.bytes;
        let ext = match reply
            .kind
            .split(';')
            .next()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase()
            .as_str()
        {
            "image/png" if b.starts_with(b"\x89PNG\r\n\x1a\n") => "png",
            "image/jpeg" | "image/jpg" if b.starts_with(b"\xff\xd8\xff") => "jpg",
            "image/gif" if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") => "gif",
            "image/webp" if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") => "webp",
            "image/avif" if matches!(b.get(4..12), Some(b"ftypavif" | b"ftypavis")) => "avif",
            "image/bmp" if b.starts_with(b"BM") => "bmp",
            _ => return Err(Failure::Invalid),
        };
        Ok((ext, b))
    }
}
/// 絵を一枚読み、拡張子と中身を返す。上限が0なら32 MiBまで。
pub fn picture(
    url: &str,
    referer: Option<&str>,
    limit: usize,
    cancelled: &dyn Fn() -> bool,
) -> Result<(&'static str, Vec<u8>), Failure> {
    Net::new(Duration::from_secs(6)).image(url, referer, limit, cancelled)
}

#[test]
fn only_wikimedia_is_told_the_name() {
    let name = "Tool/1.0 (https://example.com/tool)";
    let told = |url: &str| agent(&Url::parse(url).unwrap(), Some(name)) == name;
    assert!(told("https://commons.wikimedia.org/w/api.php"));
    assert!(told("https://upload.wikimedia.org/a.jpg"));
    for other in [
        "http://commons.wikimedia.org/",
        "https://commons.wikimedia.org.example.com/",
        "https://notwikimedia.org/",
        "https://api.openverse.org/v1/images/",
    ] {
        assert!(!told(other));
    }
    let url = Url::parse("https://commons.wikimedia.org/").unwrap();
    assert!(agent(&url, None).starts_with("Mozilla/"));
}

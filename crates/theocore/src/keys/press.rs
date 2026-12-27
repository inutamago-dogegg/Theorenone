use serde::{Deserialize, Serialize};
use std::{fmt, str::FromStr};

/// キーを受け取る環境。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
pub enum Platform {
    Windows,
    Linux,
    Mac,
}
impl Platform {
    /// 実行中の環境を返す。
    pub fn current() -> Self {
        if cfg!(windows) {
            Self::Windows
        } else if cfg!(target_os = "macos") {
            Self::Mac
        } else {
            Self::Linux
        }
    }
}

/// 修飾キーを含む一打。保存時は正規化した文字列。
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Chord(#[serde(deserialize_with = "read_chord")] String);

fn read_chord<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    String::deserialize(d)?
        .parse::<Chord>()
        .map(|c| c.0)
        .map_err(|_| serde::de::Error::custom("Chord"))
}

/// キーの書き方が違う。
#[derive(Debug, PartialEq, Eq)]
pub struct InvalidChord;

const NAMES: &str =
    "Space Enter Tab Escape Delete Backspace Insert Home End PageUp PageDown Up Down Left Right";
fn function(s: &str) -> bool {
    s.strip_prefix('F')
        .is_some_and(|n| !n.starts_with(['0', '+']) && matches!(n.parse::<u8>(), Ok(1..=24)))
}
fn single(s: &str) -> bool {
    s.chars().count() == 1
}
fn symbol(s: &str) -> bool {
    single(s)
        && !s
            .chars()
            .any(|c| c.is_ascii_alphanumeric() || c.is_control() || c.is_whitespace())
}

impl FromStr for Chord {
    type Err = InvalidChord;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let mut mods = [false; 3];
        let mut key = s;
        while key != "+"
            && let Some((m, rest)) = key.split_once('+')
        {
            let i = ["Mod", "Alt", "Shift"]
                .iter()
                .position(|x| m.eq_ignore_ascii_case(x))
                .ok_or(InvalidChord)?;
            if mods[i] {
                return Err(InvalidChord);
            }
            mods[i] = true;
            key = rest;
        }
        let upper = key.to_ascii_uppercase();
        let name = if function(&upper)
            || (single(key) && key.as_bytes()[0].is_ascii_alphanumeric())
            || (!mods[2] && symbol(key))
        {
            upper.as_str()
        } else {
            NAMES
                .split_whitespace()
                .find(|n| key.eq_ignore_ascii_case(n))
                .ok_or(InvalidChord)?
        };
        let mut out = String::new();
        for (on, m) in mods.into_iter().zip(["Mod+", "Alt+", "Shift+"]) {
            if on {
                out.push_str(m)
            }
        }
        out.push_str(name);
        Ok(Self(out))
    }
}
impl fmt::Display for Chord {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl Chord {
    /// 画面に出す表記。
    pub fn label(&self, p: Platform) -> String {
        if p != Platform::Mac {
            return self.0.replace("Mod+", "Ctrl+");
        }
        let mut label = String::new();
        for (m, g) in [("Alt+", "⌥"), ("Shift+", "⇧"), ("Mod+", "⌘")] {
            if self.0.contains(m) {
                label.push_str(g)
            }
        }
        let key = self
            .0
            .trim_start_matches("Mod+")
            .trim_start_matches("Alt+")
            .trim_start_matches("Shift+");
        label.push_str(match key {
            "Backspace" => "⌫",
            "Delete" => "⌦",
            _ => key,
        });
        label
    }
    pub(super) fn allowed(&self, focus: super::Focus, p: Platform, delegate: bool) -> bool {
        let s = self.0.as_str();
        match focus {
            super::Focus::Open => return true,
            super::Focus::Control => return !matches!(s, "Backspace" | "Shift+Backspace"),
            super::Focus::Text if s == "Shift+F10" => return false,
            super::Focus::Text => {}
        }
        if delegate
            && matches!(
                s,
                "Mod+A" | "Mod+C" | "Mod+V" | "Mod+X" | "Mod+Z" | "Mod+Y" | "Mod+Shift+Z"
            )
        {
            return false;
        }
        s.starts_with("Mod+")
            || (p != Platform::Mac && s.starts_with("Alt+"))
            || function(s.rsplit('+').next().unwrap())
    }
    pub(super) fn reserved(&self, p: Platform) -> Option<Reserved> {
        match self.0.as_str() {
            "Alt+F4" | "Alt+Tab" | "Mod+Alt+Delete" if p != Platform::Mac => Some(Reserved::System),
            "Mod+Q" | "Mod+H" | "Mod+M" | "Mod+Tab" | "Mod+Space" if p == Platform::Mac => {
                Some(Reserved::Command)
            }
            _ => None,
        }
    }
}

/// OSが受け取る組み合わせ。
#[derive(Debug, PartialEq, Eq)]
pub enum Reserved {
    System,
    Command,
}

fn position(code: &str) -> Option<&str> {
    code.strip_prefix("Key")
        .filter(|k| k.len() == 1 && k.as_bytes()[0].is_ascii_uppercase())
        .or_else(|| {
            code.strip_prefix("Digit")
                .filter(|k| k.len() == 1 && k.as_bytes()[0].is_ascii_digit())
        })
}

/// 位置で書いた前の形を読む。配列で変わる記号は移さない。
pub fn legacy(s: &str) -> Option<Chord> {
    let (mods, key) = s
        .rsplit_once('+')
        .map_or(("", s), |(m, k)| (&s[..=m.len()], k));
    let name = match key {
        "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" => &key[5..],
        k if function(k) || NAMES.split_whitespace().any(|n| n == k) => k,
        k => position(k)?,
    };
    format!("{}{name}", mods.replace("Ctrl+", "Mod+"))
        .parse()
        .ok()
}

/// 画面が受け取った一打。
#[derive(Default, Deserialize)]
#[serde(default)]
pub struct Press {
    pub key: String,
    pub code: String,
    pub ctrl: bool,
    pub meta: bool,
    pub alt: bool,
    pub shift: bool,
    pub composing: bool,
}
impl Press {
    /// 入力中の文字や扱えない修飾キーは渡さない。
    pub fn chord(&self, p: Platform) -> Option<Chord> {
        let mac = p == Platform::Mac;
        let k = self.key.as_str();
        let code = self.code.as_str();
        let letter = k.len() == 1 && k.as_bytes()[0].is_ascii_alphabetic();
        let digit = k.len() == 1 && k.as_bytes()[0].is_ascii_digit();
        if self.composing
            || (if mac { self.ctrl } else { self.meta })
            || matches!(k, "Control" | "Meta" | "Alt" | "Shift" | "AltGraph" | "OS")
        {
            return None;
        }
        let same_digit = digit
            && (code.strip_prefix("Digit") == Some(k) || code.strip_prefix("Numpad") == Some(k));
        if self.ctrl && self.alt && single(k) && !letter && !same_digit {
            return None;
        }
        let option = mac && self.alt && code.starts_with("Key");
        let name = if letter && !option {
            k
        } else if let Some(pos) = position(code) {
            pos
        } else if k == " " {
            "Space"
        } else if matches!(k, "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown") {
            &k[5..]
        } else if single(k) || function(k) || NAMES.split_whitespace().any(|n| n == k) {
            k
        } else {
            return None;
        };
        let mut s = String::new();
        if self.ctrl || self.meta {
            s.push_str("Mod+")
        }
        if self.alt {
            s.push_str("Alt+")
        }
        if self.shift && !symbol(name) {
            s.push_str("Shift+")
        }
        s.push_str(name);
        s.parse().ok()
    }
}

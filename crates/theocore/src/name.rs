pub(super) fn invalid(name: &str) -> Option<char> {
    name.chars()
        .find(|c| c.is_control() || r#"\/:*?"<>|"#.contains(*c))
}

pub(super) fn reserved(name: &str) -> bool {
    let first = name
        .split('.')
        .next()
        .unwrap()
        .trim_end()
        .to_ascii_uppercase();
    matches!(
        first.as_str(),
        "NUL" | "CON" | "PRN" | "AUX" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|p| {
        first
            .strip_prefix(p)
            .is_some_and(|v| matches!(v, "¹" | "²" | "³") || matches!(v.parse::<u8>(), Ok(1..=9)))
    })
}

use super::Backend;
use std::{
    env, fs,
    io::{Read, Write},
    process::Stdio,
    thread,
    time::{Duration, Instant},
};
use theocore::assist::{Conversation, Event, Failure, Link, Provider, Request, State};

pub(super) fn enabled() -> bool {
    env::var_os("THEORENONE_TEST_DIR").is_some()
        || env::var("THEORENONE_TEST_CODEX").as_deref() == Ok("1")
            && env::args().any(|s| s == "--headless")
}

#[cfg(test)]
pub(super) static CREATED: std::sync::Mutex<Vec<u128>> = std::sync::Mutex::new(vec![]);

pub(super) struct Fake;
impl Backend for Fake {}
impl Provider for Fake {
    fn run(&self, request: &Request, link: &Link) -> Result<(), Failure> {
        assert!(
            !request.research
                && request.conversation == Conversation::Once
                && request.schema.is_none()
                && request.keep.is_none()
                && request.images.is_empty()
        );
        let work = env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&work).map_err(|_| Failure::Storage)?;
        let result = (|| {
            let mut child = crate::worker_command("node")
                .arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fake-codex.cjs"))
                .current_dir(&work)
                .env_remove("THEORENONE_SESSION")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()
                .map_err(|_| Failure::Interrupted)?;
            #[cfg(test)]
            CREATED.lock().unwrap().push(super::tests::now());
            let mut input = child.stdin.take().unwrap();
            let mut output = child.stdout.take().unwrap();
            let bytes = request.prompt.clone();
            let io = thread::spawn(move || {
                input.write_all(bytes.as_bytes())?;
                drop(input);
                let mut text = String::new();
                output.read_to_string(&mut text).map(|_| text)
            });
            let start = Instant::now();
            link.send(Event::State(State::Accepted));
            let mut stage = State::Accepted;
            let status = loop {
                if link.cancelled() || start.elapsed() >= Duration::from_secs(8) {
                    break Err(Failure::Timeout);
                }
                match child.try_wait() {
                    Ok(Some(status)) => break Ok(status),
                    Err(_) => break Err(Failure::Interrupted),
                    Ok(None) => (),
                }
                let next = if start.elapsed().as_millis() < 480 {
                    State::Thinking
                } else {
                    State::Writing
                };
                if stage != next {
                    stage = next;
                    link.send(Event::State(stage.clone()));
                }
                thread::sleep(Duration::from_millis(15));
            };
            if status.is_err() {
                let _ = child.kill();
            }
            let _ = child.wait();
            let reply = io.join().unwrap().map_err(|_| Failure::Interrupted)?;
            match status?.code() {
                Some(0) => {
                    link.send(Event::Reply(reply));
                    Ok(())
                }
                Some(10) => Err(Failure::Login),
                Some(11) => Err(Failure::Limit(None)),
                Some(12) => Err(Failure::Offline),
                _ => Err(Failure::Interrupted),
            }
        })();
        let _ = fs::remove_dir(&work);
        result
    }
}

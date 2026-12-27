use super::*;
use crate::store::{
    Files, Store,
    failures::support::{self, Folder, L, data},
};

struct Saved {
    store: Store,
    rival: Option<Store>,
}
impl Tool for Saved {
    type Draft = Files;
    fn operations() -> Vec<Operation> {
        vec![Operation {
            name: "edit".into(),
            description: "追記".into(),
            input: json!({}),
            kind: Kind::Change,
            undoable: true,
            destructive: false,
            timeout: None,
        }]
    }
    fn open(path: &Path) -> Result<Self> {
        Ok(Self {
            store: support::open(path)?,
            rival: None,
        })
    }
    fn policy(&self, _: &Request) -> Result<Mode> {
        Ok(Mode::Auto)
    }
    fn status(&mut self, id: &str, time: Option<u64>) -> Result<RequestStatus> {
        self.store.request_status(id, time).map_err(Into::into)
    }
    fn previous(&mut self, id: &str, body: &str) -> Result<Option<Confirmation>> {
        self.store.previous_request(id, body).map_err(Into::into)
    }
    fn read(&self, _: &Call) -> Result<Value> {
        Err(Error::Unsupported)
    }
    fn check(&self, base: &str) -> Result<()> {
        let current = self.store.stamp();
        if base != current {
            return Err(Error::Stale {
                current,
                changed: None,
            });
        }
        Ok(())
    }
    fn draft(&self) -> Result<Files> {
        Ok(self.store.raw().clone())
    }
    fn stage(&self, d: &mut Files, c: &Call) -> Result<()> {
        d.get_mut("project.json")
            .unwrap()
            .push_str(c.input.as_str().unwrap());
        Ok(())
    }
    fn preview(&self, d: &Files, _: Mode) -> Result<Value> {
        Ok(json!(d["project.json"]))
    }
    fn commit(&mut self, d: Files, _: Mode, r: Record) -> Result<Confirmation> {
        let seen = self.store.stamp();
        if let Some(mut rival) = self.rival.take() {
            rival.commit_request(
                &seen,
                &r.id,
                &r.body,
                r.time,
                data(true),
                json!("先着").to_string(),
            )?;
        }
        self.store
            .commit_request(&seen, &r.id, &r.body, r.time, d, r.result)
            .map_err(Into::into)
    }
}
fn setup() -> (Folder, Saved) {
    let folder = Folder::new();
    let store = Store::create(&folder, L, data(false)).unwrap();
    (folder, Saved { store, rival: None })
}
fn change(tool: &Saved, text: &str) -> Request {
    Request::Change {
        base: tool.store.stamp(),
        request: "id".into(),
        mode: None,
        time: None,
        calls: vec![Call {
            name: "edit".into(),
            input: json!(text),
        }],
    }
}
#[test]
fn replay_before_check() {
    let (_folder, mut t) = setup();
    let r = change(&t, "追加");
    let mut other = change(&t, "別");
    let result = execute(&mut t, &r).unwrap();
    assert_eq!(result, json!({"stamp":t.store.stamp(),"result":"前追加"}));
    assert_eq!(execute(&mut t, &r).unwrap(), result);
    assert!(matches!(execute(&mut t, &other), Err(Error::Reused)));
    if let Request::Change { request, .. } = &mut other {
        *request = "new".into();
    }
    assert!(matches!(
        execute(&mut t, &other),
        Err(Error::Stale { changed: None, .. })
    ));
}
#[test]
fn concurrent_commit() {
    for same in [false, true] {
        let (folder, mut t) = setup();
        let r = change(&t, "追加");
        let mut rival = support::open(&folder).unwrap();
        if same {
            t.rival = Some(rival);
            let result = execute(&mut t, &r).unwrap();
            assert_eq!(
                result,
                json!({"stamp":support::open(&folder).unwrap().stamp(),"result":"先着"})
            );
        } else {
            rival.save(data(true)).unwrap();
            assert!(matches!(
                execute(&mut t, &r),
                Err(Error::Stale {
                    changed: Some(_),
                    ..
                })
            ));
        }
        assert_eq!(support::open(&folder).unwrap().raw(), &data(true));
    }
}
#[test]
fn large_result() {
    let (folder, mut t) = setup();
    let text = "x".repeat(9 * 1024);
    let r = change(&t, &text);
    let first = execute(&mut t, &r).unwrap();
    assert_eq!(first["result"], format!("前{text}"));
    let mut reopened = Saved::open(&folder).unwrap();
    let replay = execute(&mut reopened, &r).unwrap();
    assert_eq!(
        replay,
        json!({"stamp":first["stamp"],"result":{"omitted":true}})
    );
    let status = Request::Status {
        request: "id".into(),
        time: None,
    };
    assert_eq!(
        execute(&mut reopened, &status).unwrap(),
        json!({"status":"applied","stamp":first["stamp"],"result":{"omitted":true}})
    );
    assert_eq!(reopened.store.raw()["project.json"], format!("前{text}"));
}

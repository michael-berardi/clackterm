// SPDX-License-Identifier: Apache-2.0
// Connects the sessions of ../src to Bezel's window. Everything else is in the package.

use std::sync::{Arc, Mutex};
use clackterm_app::{Event, Hub};

extern "C" {
    #[axiom]
    #[link_name("bezel_emit_bytes")]
    fn emit_bytes(label: *const u8, name: &str, data: &Vec<u8>, len: usize) -> i32;
}

static HUB: Mutex<Option<Arc<Hub>>> = Mutex::new(None);

#[no_mangle]
pub extern "C" fn bezel_clack_start() -> i64 {
    let hub = Hub::start(Box::new(|event: Event| match event {
        Event::Frame(frame) => {
            unsafe { emit_bytes(std::ptr::null(), "terminal-frame", &frame, frame.len()); }
        }
        Event::Message(name, json) => {
            crate::desktop::emit(name, json);
        }
    }));
    *HUB.lock().unwrap() = Some(hub);
    0
}

#[no_mangle]
pub extern "C" fn bezel_clack_ipc(cmd: String, payload: String) -> String {
    let hub = HUB.lock().unwrap().clone();
    let name = match cmd.strip_prefix("native.") {
        Some(name) => name.to_string(),
        None => { return ""; }
    };
    match hub {
        Some(hub) => match clackterm_app::handle(&hub, &name, &payload) {
            Ok(json) => json,
            Err(why) => format!("!{}", why),
        },
        None => "!the app is ending".to_string(),
    }
}

#[no_mangle]
pub extern "C" fn bezel_clack_stop() {
    let hub = HUB.lock().unwrap().take();
    if let Some(hub) = hub { hub.shutdown(); }
}

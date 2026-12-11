//! Autofill through the bridge against a real core (`ai-docs/AUTOFILL.md`): what waits for the person, what the window is
//! offered, and what leaves.

use super::tests::{answer_of, front_of, fx, parsed, submit, Fx, PW};
use super::*;

const SECRET: &str = "Tr0ub4dor&3-horse";

fn filling() -> Fx {
    let f = fx();
    f.core.device_set_browser_fill(true).unwrap();
    f
}

fn ask_line(id: &str, origin: &str) -> String {
    json!({"v": 1, "id": id, "op": "fill", "origin": origin, "timeoutMs": 20000}).to_string()
}

fn login(f: &Fx, title: &str, fields: Value, reprompt: bool) -> String {
    let draft = serde_json::from_value(json!({
        "type": "login", "title": title, "reprompt": reprompt, "fields": fields,
    }))
    .unwrap();
    f.core.item_create(draft).unwrap().id
}

fn example(f: &Fx) -> String {
    login(
        f,
        "Example",
        json!({"username": "ana@example.com", "password": SECRET, "url": "https://example.com/login"}),
        false,
    )
}

fn use_it(item_id: &str, slot: u32, password: Option<&str>) -> Action {
    Action::Fill {
        item_id: item_id.into(),
        slot,
        password: password.map(str::to_string),
    }
}

/// Answered at once, without the window.
fn refused_at_once(f: &Fx, id: &str) -> Value {
    let a = parsed(
        &f.bridge
            .submit_line(&ask_line(id, "https://example.com"), &|| true),
    );
    assert!(f.bridge.front().front.is_none(), "nothing was queued");
    a
}

#[test]
fn filling_is_off_until_its_own_switch_is_on() {
    let f = fx(); // the browsers' switch is on, for passkeys
    example(&f);
    let a = refused_at_once(&f, "off-fill-1");
    assert_eq!(
        (a["code"].as_str(), a["reason"].as_str()),
        (Some("fallback"), Some("fill_off"))
    );
    assert!(!f.bridge.status().fill);

    f.bridge.set_fill(true).unwrap();
    assert!(f.bridge.status().fill);

    f.core.device_set_browser_bridge(false).unwrap();
    assert_eq!(refused_at_once(&f, "off-fill-2")["reason"], "disabled");
    assert!(!f.bridge.status().fill);
    assert_eq!(f.bridge.set_fill(true).unwrap_err().code, "invalid_input");
}

#[test]
fn switching_off_ends_a_waiting_fill_and_does_not_come_back_by_itself() {
    let f = filling();
    let h = submit(&f.bridge, ask_line("ends-0001", "https://example.com"));
    front_of(&f.bridge);
    f.bridge.set_fill(false).unwrap();
    assert_eq!(answer_of(h)["reason"], "fill_off");

    f.bridge.set_fill(true).unwrap();
    f.bridge.set_enabled(false).unwrap();
    assert!(!f.core.browser_fill(), "browsers off turns filling off too");
}

#[test]
fn the_password_leaves_only_when_the_person_picks_the_login_in_the_window() {
    let f = filling();
    let id = example(&f);
    let h = submit(&f.bridge, ask_line("fill-0001", "https://example.com"));
    let v = front_of(&f.bridge);
    assert_eq!((v.kind, v.origin.as_str()), ("fill", "https://example.com"));

    let o = f.bridge.options(&v.id).unwrap();
    assert_eq!(o["matches"].as_array().unwrap().len(), 1, "{o}");
    assert_eq!(o["matches"][0]["itemId"], id.as_str());
    assert_eq!(o["matches"][0]["slot"], 1);
    assert_eq!(o["matches"][0]["exact"], true);
    assert_eq!(o["matches"][0]["username"], "ana@example.com");
    assert!(
        !o.to_string().contains(SECRET),
        "the list never holds the password"
    );

    f.bridge.answer(&v.id, use_it(&id, 1, None)).unwrap();
    let a = answer_of(h);
    assert_eq!(a["ok"], true, "{a}");
    assert_eq!(a["username"], "ana@example.com");
    assert_eq!(a["password"], SECRET);
    assert!(f.bridge.front().front.is_none());
}

#[test]
fn a_website_with_no_login_waits_for_the_person_too_so_nothing_can_be_probed() {
    let f = filling();
    example(&f);
    let h = submit(&f.bridge, ask_line("none-0001", "https://nobody.test"));
    let v = front_of(&f.bridge);
    assert_eq!(f.bridge.options(&v.id).unwrap()["matches"], json!([]));
    f.bridge.answer(&v.id, Action::Cancel).unwrap();
    let a = answer_of(h);
    assert_eq!(a["code"], "cancelled", "{a}");
}

#[test]
fn a_login_of_another_website_cannot_be_sent_even_if_the_window_asks() {
    let f = filling();
    let id = example(&f);
    let h = submit(
        &f.bridge,
        ask_line("evil-0001", "https://example.com.evil.net"),
    );
    let v = front_of(&f.bridge);
    assert_eq!(f.bridge.options(&v.id).unwrap()["matches"], json!([]));
    let e = f.bridge.answer(&v.id, use_it(&id, 1, None)).unwrap_err();
    assert_eq!(e.code, "invalid_input", "{}", e.message);
    // typing the master password does not open the door either
    let e = f
        .bridge
        .answer(&v.id, use_it(&id, 1, Some(PW)))
        .unwrap_err();
    assert_eq!(e.code, "invalid_input", "{}", e.message);
    assert!(
        f.bridge.front().front.is_some(),
        "the request keeps waiting"
    );
    f.bridge.answer(&v.id, Action::Cancel).unwrap();
    assert!(!answer_of(h).to_string().contains(SECRET));
}

#[test]
fn several_sign_ins_and_the_same_site_are_listed_the_pages_own_first() {
    let f = filling();
    let two = login(
        &f,
        "Zed",
        json!({"username": "one", "password": "p1", "username#2": "two", "password#2": "p2",
               "url": "https://app.example.com"}),
        false,
    );
    let other = login(
        &f,
        "Alpha",
        json!({"username": "apex", "password": "p3", "url": "example.com"}),
        false,
    );
    // neither of these is offered: no sign-in, and put away
    login(&f, "Empty", json!({"url": "app.example.com"}), false);
    let archived = login(
        &f,
        "Old",
        json!({"username": "old", "password": "p4", "url": "app.example.com"}),
        false,
    );
    f.core.item_archive(&archived).unwrap();
    let gone = login(
        &f,
        "Gone",
        json!({"username": "gone", "password": "p5", "url": "app.example.com"}),
        false,
    );
    f.core.item_trash(&gone).unwrap();

    let list = f.core.fill_matches("https://app.example.com").unwrap();
    let seen: Vec<(&str, u32, bool, &str)> = list
        .iter()
        .map(|m| (m.item_id.as_str(), m.slot, m.exact, m.saved_for.as_str()))
        .collect();
    assert_eq!(
        seen,
        vec![
            (two.as_str(), 1, true, "app.example.com"),
            (two.as_str(), 2, true, "app.example.com"),
            (other.as_str(), 1, false, "example.com"),
        ]
    );
    let second = f
        .core
        .fill_values("https://app.example.com", &two, 2, None)
        .unwrap();
    assert_eq!(second.username.as_ref().unwrap().as_str(), "two");
    assert_eq!(second.password.as_ref().unwrap().as_str(), "p2");
    assert!(!format!("{second:?}").contains("p2"), "never printed");

    for (id, slot) in [(&two, 3), (&archived, 1), (&gone, 1)] {
        assert!(f
            .core
            .fill_values("https://app.example.com", id, slot, None)
            .is_err());
    }
}

#[test]
fn a_login_that_asks_for_the_master_password_asks_before_it_fills() {
    let f = filling();
    let id = login(
        &f,
        "Bank",
        json!({"username": "ana", "password": SECRET, "url": "bank.example"}),
        true,
    );
    let h = submit(&f.bridge, ask_line("bank-0001", "https://bank.example"));
    let v = front_of(&f.bridge);
    assert_eq!(
        f.bridge.options(&v.id).unwrap()["matches"][0]["reprompt"],
        true
    );
    let e = f.bridge.answer(&v.id, use_it(&id, 1, None)).unwrap_err();
    assert_eq!(e.code, "password_required");
    let e = f
        .bridge
        .answer(&v.id, use_it(&id, 1, Some("not the password")))
        .unwrap_err();
    assert_eq!(e.code, "wrong_password");
    f.bridge.answer(&v.id, use_it(&id, 1, Some(PW))).unwrap();
    assert_eq!(answer_of(h)["password"], SECRET);
}

#[test]
fn a_vault_opened_with_the_pin_asks_for_the_master_password_for_every_fill() {
    let f = filling();
    let id = example(&f);
    f.core.account_pin_set(PW.into(), "2468".into()).unwrap();
    assert!(f.core.lock_for_now());

    let h = submit(&f.bridge, ask_line("pin-00001", "https://example.com"));
    let v = front_of(&f.bridge);
    assert!(f.bridge.front().locked, "parked behind the PIN is locked");
    assert_eq!(f.bridge.options(&v.id).unwrap_err().code, "locked");
    assert_eq!(
        f.bridge
            .answer(&v.id, use_it(&id, 1, None))
            .unwrap_err()
            .code,
        "locked"
    );

    f.core.unlock_with_pin("2468".into()).unwrap();
    let e = f.bridge.answer(&v.id, use_it(&id, 1, None)).unwrap_err();
    assert_eq!(e.code, "password_required");
    f.bridge.answer(&v.id, use_it(&id, 1, Some(PW))).unwrap();
    assert_eq!(answer_of(h)["password"], SECRET);
}

#[test]
fn a_fill_cannot_be_answered_as_a_passkey_and_the_other_way_round() {
    let f = filling();
    let id = example(&f);
    let h = submit(&f.bridge, ask_line("mix-00001", "https://example.com"));
    let v = front_of(&f.bridge);
    for wrong in [
        Action::Use {
            item_id: id.clone(),
            key: "password".into(),
            password: None,
        },
        Action::Create {
            target: json!({"existing": id}),
            password: None,
        },
    ] {
        assert_eq!(
            f.bridge.answer(&v.id, wrong).unwrap_err().code,
            "invalid_input"
        );
    }
    f.bridge.answer(&v.id, Action::Cancel).unwrap();
    answer_of(h);

    let h = submit(
        &f.bridge,
        json!({"v": 1, "id": "mix-00002", "op": "create", "origin": "https://example.com", "timeoutMs": 20000,
               "request": json!({"rp": {"id": "example.com", "name": "x"}, "user": {"id": "dXNlcg", "name": "x", "displayName": "x"},
                                 "challenge": "Y2hhbGxlbmdl", "pubKeyCredParams": [{"type": "public-key", "alg": -7}]}).to_string()})
        .to_string(),
    );
    let v = front_of(&f.bridge);
    assert_eq!(
        f.bridge
            .answer(&v.id, use_it(&id, 1, None))
            .unwrap_err()
            .code,
        "invalid_input"
    );
    f.bridge.answer(&v.id, Action::Cancel).unwrap();
    answer_of(h);
}

#[test]
fn with_the_app_lock_closed_a_fill_is_refused_without_a_prompt() {
    let f = filling();
    example(&f);
    f.core
        .gate_configure(
            serde_json::from_value(json!({"enabled": true, "mode": "pin", "credential": "24680", "masterPassword": PW}))
                .unwrap(),
        )
        .unwrap();
    f.core.gate_close();
    let a = refused_at_once(&f, "gate-0001");
    assert_eq!(a["reason"], "app_locked");
    assert!(!a.to_string().contains("example"), "{a}");
}

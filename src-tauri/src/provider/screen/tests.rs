use super::*;

const PASSWORD: u32 = CLASS_TEXT | TEXT_PASSWORD;
const EMAIL: u32 = CLASS_TEXT | TEXT_EMAIL;

fn web(domain: &str) -> Web {
    Web {
        scheme: Some("https".into()),
        domain: domain.into(),
    }
}

fn plain(name: &str) -> Field {
    Field {
        input_type: CLASS_TEXT,
        names: vec![name.into()],
        ..Field::default()
    }
}

fn secret() -> Field {
    Field {
        input_type: PASSWORD,
        ..Field::default()
    }
}

fn auto(token: &str, html: &str) -> Field {
    Field {
        autocomplete: Some(token.into()),
        html_type: Some(html.into()),
        ..Field::default()
    }
}

fn on(mut field: Field, domain: &str) -> Field {
    field.web = vec![web(domain)];
    field
}

fn tapped(mut field: Field) -> Field {
    field.focused = true;
    field
}

fn both(username: usize, password: usize) -> Option<Boxes> {
    Some(Boxes {
        username: Some(username),
        password: Some(password),
    })
}

#[test]
fn an_ordinary_sign_in_form_is_found_from_either_box() {
    let form = [tapped(plain("login")), secret()];
    assert_eq!(boxes(&form), both(0, 1));
    let form = [plain("who"), tapped(secret())];
    assert_eq!(boxes(&form), both(0, 1));
    // the box that says it is the name wins over one that merely stands closer
    let email = Field {
        input_type: EMAIL,
        ..Field::default()
    };
    let form = [email, plain("code"), tapped(secret())];
    assert_eq!(boxes(&form), both(0, 2));
}

#[test]
fn the_first_step_of_a_two_step_sign_in_gets_the_name_only() {
    let email = Field {
        input_type: EMAIL,
        ..Field::default()
    };
    assert_eq!(
        boxes(&[tapped(email)]),
        Some(Boxes {
            username: Some(0),
            password: None
        })
    );
    assert_eq!(boxes(&[tapped(plain("city"))]), None);
}

#[test]
fn a_sign_up_form_and_a_code_box_are_left_alone() {
    let sign_up = [plain("email"), tapped(secret()), secret()];
    assert_eq!(boxes(&sign_up), None);
    let marked_new = [plain("email"), tapped(auto("new-password", "password"))];
    assert_eq!(boxes(&marked_new), None);
    let code = [tapped(auto("one-time-code", "text"))];
    assert_eq!(boxes(&code), None);
    // a change form: only the box marked as the current password
    let change = [
        plain("email"),
        tapped(auto("current-password", "password")),
        auto("new-password", "password"),
    ];
    assert_eq!(boxes(&change), both(0, 1));
}

#[test]
fn a_tap_on_something_else_offers_nothing() {
    let form = [plain("email"), secret(), tapped(plain("search the shop"))];
    assert_eq!(boxes(&form), None);
    let form = [plain("email"), secret(), tapped(plain("newsletter email"))];
    assert_eq!(boxes(&form), None);
    assert_eq!(boxes(&[plain("email"), secret()]), None, "nothing tapped");
}

#[test]
fn boxes_of_another_address_are_never_touched() {
    // a hidden frame beside the real form: Firefox puts both in one tree
    let form = [
        on(plain("login"), "evil.net"),
        on(secret(), "evil.net"),
        tapped(on(plain("login"), "login.example.com")),
        on(secret(), "login.example.com"),
    ];
    assert_eq!(boxes(&form), both(2, 3));
    // and the other way round: tapping inside the frame never reaches the page's boxes
    let form = [
        on(plain("login"), "example.com"),
        tapped(on(secret(), "evil.net")),
        on(secret(), "example.com"),
    ];
    assert_eq!(
        boxes(&form),
        Some(Boxes {
            username: None,
            password: Some(1)
        })
    );
}

fn chrome() -> Screen {
    let (package, cert) = browser_certs()
        .iter()
        .find(|(p, _)| p == "com.android.chrome")
        .expect("Chrome is on the list");
    Screen {
        package: package.clone(),
        cert_sha256: Some(b64::encode(cert)),
        fields: vec![],
    }
}

fn in_chrome(chain: Vec<Web>) -> Option<Target> {
    let mut screen = chrome();
    let mut field = tapped(secret());
    field.web = chain;
    screen.fields = vec![field];
    target(&screen)
}

fn page(host: &str) -> Option<Target> {
    Some(Target::Web {
        origin: format!("https://{host}"),
        host: host.into(),
    })
}

#[test]
fn a_trusted_browser_names_the_website() {
    assert_eq!(
        in_chrome(vec![web("Login.Example.com")]),
        page("login.example.com")
    );
    // Chrome and Brave leave the scheme out only on encrypted pages
    let silent = Web {
        scheme: None,
        domain: "example.com".into(),
    };
    assert_eq!(in_chrome(vec![silent]), page("example.com"));
    // a frame of the same site as its page
    assert_eq!(
        in_chrome(vec![web("example.com"), web("auth.example.com")]),
        page("auth.example.com")
    );
}

#[test]
fn a_browser_gets_nothing_for_what_is_unclear() {
    let http = Web {
        scheme: Some("http".into()),
        domain: "example.com".into(),
    };
    assert_eq!(in_chrome(vec![http.clone()]), None, "not encrypted");
    assert_eq!(in_chrome(vec![http, web("example.com")]), None);
    assert_eq!(in_chrome(vec![]), None, "the address bar and the like");
    assert_eq!(
        in_chrome(vec![web("example.com"), web("evil.net")]),
        None,
        "another site's frame"
    );
    assert_eq!(
        in_chrome(vec![web("a.github.io"), web("b.github.io")]),
        None
    );
    assert_eq!(
        in_chrome(vec![web("example.com"), web("null")]),
        None,
        "a sandboxed frame"
    );
    for odd in ["exa mple.com", "example.com@evil.net", "example.com."] {
        assert_eq!(in_chrome(vec![web(odd)]), None, "{odd}");
    }
}

#[test]
fn an_app_cannot_pass_itself_off_as_a_browser_or_a_website() {
    // Chrome's name with another certificate is not Chrome
    let fake = [7u8; 32];
    assert!(!is_browser("com.android.chrome", &fake));
    let mut screen = chrome();
    screen.cert_sha256 = Some(b64::encode(&fake));
    screen.fields = vec![tapped(on(secret(), "bank.example"))];
    assert_eq!(
        target(&screen),
        Some(Target::App {
            package: "com.android.chrome".into(),
            cert_sha256: fake
        }),
        "the web address it claims is ignored"
    );
    // without a readable certificate nothing is offered at all
    screen.cert_sha256 = None;
    assert_eq!(target(&screen), None);
    screen.cert_sha256 = Some("short".into());
    assert_eq!(target(&screen), None);
    screen.cert_sha256 = Some(b64::encode(&fake));
    screen.package = "not a package".into();
    assert_eq!(target(&screen), None);
}

#[test]
fn only_release_builds_of_the_listed_browsers_are_trusted() {
    let list = browser_certs();
    for name in [
        "com.android.chrome",
        "org.mozilla.firefox",
        "com.brave.browser",
    ] {
        assert!(list.iter().any(|(p, _)| p == name), "{name}");
    }
    // the debug certificate the list gives for Chrome
    let debug = origin::fingerprint_bytes(
        "19:75:B2:F1:71:77:BC:89:A5:DF:F3:1F:9E:64:A6:CA:E2:81:A5:3D:C1:D1:D5:9B:1D:14:7F:E1:C8:2A:FA:00",
    )
    .unwrap();
    assert!(!is_browser("com.android.chrome", &debug));
}

#[test]
fn the_website_to_ask_about_an_app() {
    assert_eq!(
        family_domain("com.example.android").as_deref(),
        Some("example.com")
    );
    assert_eq!(
        family_domain("uk.co.bbc.news").as_deref(),
        Some("bbc.co.uk")
    );
    assert_eq!(
        family_domain("com.example.my_app").as_deref(),
        Some("example.com")
    );
    assert_eq!(family_domain("single"), None);
}

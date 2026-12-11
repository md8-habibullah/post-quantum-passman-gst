//! The password report: which saved passwords are easy to guess, and which are used on more than one login.
//!
//! Everything happens here, on the device and offline. The answer holds names and reasons, never a password. Which
//! logins are looked at is the vault's decision (`storage/vault_report.rs`), and whether the master password is needed
//! is the session's (`storage/session_report.rs`).

use crate::autofill::{saved_host, site_of};
use crate::storage::model::urls_of;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use zeroize::Zeroizing;
use zxcvbn::{feedback::Warning, zxcvbn, Score};

/// A password with fewer characters than this is weak whatever it is made of.
pub const MIN_CHARS: usize = 8;

/// A word of the account counts as "its own name" from this many characters.
const MIN_WORD: usize = 4;

/// One sign-in, as the report names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportLogin {
    pub item_id: String,
    /// Which of the login's sign-ins (1 is the first).
    pub slot: u32,
    pub title: String,
    pub username: Option<String>,
}

/// A sign-in whose password is to be looked at. The password is wiped when this is dropped.
pub struct Candidate {
    pub login: ReportLogin,
    pub password: Zeroizing<String>,
    /// What someone who knows the account would try first (see [`own_words`]).
    pub words: Vec<String>,
}

/// Why a password is weak. In the order the report lists them, worst first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Weakness {
    /// On the lists of passwords people use most, or very close to one.
    Common,
    Short,
    /// Built from the login's own title, username or website.
    Personal,
    Guessable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeakLogin {
    #[serde(flatten)]
    pub login: ReportLogin,
    pub reason: Weakness,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordReport {
    /// How many passwords were looked at.
    pub checked: u32,
    /// How many logins were left out because they ask for the master password.
    pub skipped: u32,
    pub weak: Vec<WeakLogin>,
    /// Each group is the sign-ins that share one password, on at least two different logins.
    pub reused: Vec<Vec<ReportLogin>>,
}

/// The words of a login's title, username and websites.
pub fn own_words(title: &str, username: Option<&str>, addresses: &str) -> Vec<String> {
    let mut out = BTreeSet::new();
    let mut add = |text: &str| {
        let word = text.trim().to_lowercase();
        if !word.is_empty() {
            out.insert(word);
        }
    };
    add(title);
    title
        .split(|c: char| !c.is_alphanumeric())
        .for_each(&mut add);
    if let Some(name) = username {
        add(name);
        name.split(['@', '.', '_', '-', '+']).for_each(&mut add);
    }
    for host in urls_of(addresses).filter_map(saved_host) {
        let site = site_of(&host).unwrap_or(&host);
        add(site.split('.').next().unwrap_or(site));
    }
    // endings say nothing about the account
    out.retain(|w| !matches!(w.as_str(), "com" | "org" | "net" | "www"));
    out.into_iter().collect()
}

/// `None` when the password is good enough.
pub fn weakness(password: &str, words: &[String]) -> Option<Weakness> {
    let inputs: Vec<&str> = words.iter().map(String::as_str).collect();
    let found = zxcvbn(password, &inputs);
    let short = password.chars().count() < MIN_CHARS;
    // the library's own line: "any score less than 3 should be considered too weak"
    if !short && found.score() >= Score::Three {
        return None;
    }
    if matches!(
        found.feedback().and_then(|f| f.warning()),
        Some(
            Warning::ThisIsATop10Password
                | Warning::ThisIsATop100Password
                | Warning::ThisIsACommonPassword
                | Warning::ThisIsSimilarToACommonlyUsedPassword
        )
    ) {
        return Some(Weakness::Common);
    }
    if short {
        return Some(Weakness::Short);
    }
    let lower = Zeroizing::new(password.to_lowercase());
    let own = words
        .iter()
        .any(|w| w.chars().count() >= MIN_WORD && lower.contains(w.as_str()));
    Some(if own {
        Weakness::Personal
    } else {
        Weakness::Guessable
    })
}

fn by_name(login: &ReportLogin) -> (String, String, u32) {
    (
        login.title.to_lowercase(),
        login.item_id.clone(),
        login.slot,
    )
}

/// Look at every candidate. Slow for a large vault, so it is run without the session's lock.
pub fn build(candidates: Vec<Candidate>, skipped: u32) -> PasswordReport {
    let checked = u32::try_from(candidates.len()).unwrap_or(u32::MAX);
    let mut weak = Vec::new();
    // compared by digest, so that no second copy of a password is made
    let mut same: BTreeMap<[u8; 32], Vec<ReportLogin>> = BTreeMap::new();
    for c in candidates {
        if let Some(reason) = weakness(&c.password, &c.words) {
            weak.push(WeakLogin {
                login: c.login.clone(),
                reason,
            });
        }
        let digest: [u8; 32] = Sha256::digest(c.password.as_bytes()).into();
        same.entry(digest).or_default().push(c.login);
    }
    weak.sort_by_cached_key(|w| (w.reason, by_name(&w.login)));
    let mut reused: Vec<Vec<ReportLogin>> = same
        .into_values()
        // two sign-ins of one login sharing a password is one account's business, not a repeat
        .filter(|group| group.iter().any(|l| l.item_id != group[0].item_id))
        .collect();
    for group in &mut reused {
        group.sort_by_cached_key(by_name);
    }
    reused.sort_by_cached_key(|g| (std::cmp::Reverse(g.len()), by_name(&g[0])));
    PasswordReport {
        checked,
        skipped,
        weak,
        reused,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn candidate(id: &str, slot: u32, password: &str) -> Candidate {
        Candidate {
            login: ReportLogin {
                item_id: id.into(),
                slot,
                title: id.into(),
                username: None,
            },
            password: Zeroizing::new(password.into()),
            words: Vec::new(),
        }
    }

    #[test]
    fn the_passwords_everyone_uses_are_called_common() {
        for pw in [
            "password",
            "password1",
            "123456",
            "qwerty123",
            "P@ssw0rd",
            "iloveyou",
        ] {
            assert_eq!(weakness(pw, &[]), Some(Weakness::Common), "{pw}");
        }
    }

    #[test]
    fn short_is_weak_even_when_it_looks_random() {
        assert_eq!(weakness("x7#Qv9!", &[]), Some(Weakness::Short));
        assert_eq!(weakness("", &[]), Some(Weakness::Short));
    }

    #[test]
    fn a_password_made_of_the_accounts_own_words_is_weak() {
        let words = own_words(
            "Northwind Bank",
            Some("marlowe.dean@example.com"),
            "https://login.northwindbank.co.uk/in",
        );
        for expected in ["northwind", "northwindbank", "marlowe", "dean", "example"] {
            assert!(words.iter().any(|w| w == expected), "{expected} {words:?}");
        }
        assert!(!words.iter().any(|w| w == "com"), "{words:?}");
        assert_eq!(weakness("northwindbank1", &words), Some(Weakness::Personal));
        assert_eq!(weakness("Marlowe2024", &words), Some(Weakness::Personal));
    }

    #[test]
    fn patterns_are_guessable() {
        for pw in ["abcdefghijk", "aaaaaaaaaaaa", "19/08/1991"] {
            assert!(weakness(pw, &[]).is_some(), "{pw}");
        }
    }

    #[test]
    fn what_the_generator_makes_is_not_flagged() {
        // 20 and 12 random characters; four and five words of the app's word list
        for pw in [
            "kX9#mQ2vTz!8pLd4wR6s",
            "t7%Fh2^qLm9&",
            "gumdrop-sizzling-overhand-paprika",
            "Unwoven.Stingray.Cornmeal.Dollop.Radiator",
        ] {
            assert_eq!(
                weakness(pw, &own_words("GitHub", Some("ana"), "github.com")),
                None,
                "{pw}"
            );
        }
    }

    #[test]
    fn a_very_long_password_is_judged_without_trouble() {
        assert_eq!(weakness(&"correct-horse-9!Zq".repeat(500), &[]), None);
    }

    #[test]
    fn repeats_are_counted_across_logins_only() {
        let report = build(
            vec![
                candidate("bank", 1, "kX9#mQ2vTz!8pLd4"),
                candidate("forum", 1, "kX9#mQ2vTz!8pLd4"),
                candidate("forum", 2, "kX9#mQ2vTz!8pLd4"),
                candidate("work", 1, "only-once-Zq7!vv"),
                candidate("work", 2, "only-once-Zq7!vv"),
                candidate("a", 1, "password"),
                candidate("b", 1, "password"),
            ],
            2,
        );
        assert_eq!((report.checked, report.skipped), (7, 2));
        let groups: Vec<Vec<(&str, u32)>> = report
            .reused
            .iter()
            .map(|g| g.iter().map(|l| (l.item_id.as_str(), l.slot)).collect())
            .collect();
        assert_eq!(
            groups,
            vec![
                vec![("bank", 1), ("forum", 1), ("forum", 2)],
                vec![("a", 1), ("b", 1)],
            ]
        );
        let weak: Vec<&str> = report
            .weak
            .iter()
            .map(|w| w.login.item_id.as_str())
            .collect();
        assert_eq!(weak, ["a", "b"]);
    }

    #[test]
    fn the_answer_holds_no_password() {
        let report = build(
            vec![
                candidate("a", 1, "password-of-record"),
                candidate("b", 1, "password-of-record"),
                candidate("c", 1, "123456"),
            ],
            0,
        );
        let json = serde_json::to_string(&report).unwrap();
        assert!(
            !json.contains("password-of-record") && !json.contains("123456"),
            "{json}"
        );
        assert!(
            json.contains("\"itemId\"") && json.contains("\"reason\":\"common\""),
            "{json}"
        );
    }
}

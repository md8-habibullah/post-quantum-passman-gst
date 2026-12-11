//! A backup that shows old data (`super::super::index`, `STORAGE_AND_SYNC.md` §6a): the sealed, numbered list of items,
//! what is noticed, what is uploaded again, and what must not raise a false alarm.

use super::*;
use crate::storage::backup::index::{Items, Opened};

fn old(fx: &Fx) -> Option<usize> {
    fx.app.status().unwrap().remote_old
}

fn list(fx: &Fx, bucket: &str) -> (u64, Items) {
    let bytes = fx.bucket(bucket).raw(keys::INDEX).expect("a list");
    fx.app
        .test_session()
        .test_vault(|v| match v.index_open(&bytes) {
            Opened::List { number, items } => (number, items),
            _ => panic!("the list does not open"),
        })
}

/// Everything the bucket holds now.
fn picture(fx: &Fx) -> Vec<(String, Vec<u8>)> {
    let b = fx.bucket("bkt");
    b.keys()
        .into_iter()
        .map(|k| {
            let bytes = b.raw(&k).unwrap();
            (k, bytes)
        })
        .collect()
}

/// What a storage service that goes back in time does.
fn put_back(fx: &Fx, then: &[(String, Vec<u8>)]) {
    let b = fx.bucket("bkt");
    for key in b.keys() {
        if !then.iter().any(|(k, _)| *k == key) {
            b.remove(&key);
        }
    }
    for (key, bytes) in then {
        if b.raw(key).as_ref() != Some(bytes) {
            b.plant(key, bytes);
        }
    }
}

fn add(fx: &Fx, title: &str) -> String {
    fx.app.item_create(login(title, "pw")).unwrap().id
}

#[test]
fn a_backup_keeps_a_sealed_numbered_list_of_its_items() {
    let fx = Fx::with_target(manual());
    let x = add(&fx, "Bank");
    fx.bucket("bkt").clear_log();
    let views = fx.run();
    assert_eq!(views[0].health.queued, 0, "{views:?}");

    let puts: Vec<String> = fx
        .bucket("bkt")
        .log()
        .into_iter()
        .filter(|(op, _, _)| *op == Op::Put)
        .map(|(_, key, _)| key)
        .collect();
    assert_eq!(
        puts.last().map(String::as_str),
        Some(keys::INDEX),
        "the list is written after what it speaks about: {puts:?}"
    );
    let raw = fx.bucket("bkt").raw(keys::INDEX).unwrap();
    assert!(
        !String::from_utf8_lossy(&raw).contains(&x),
        "the list is sealed"
    );
    let (first, items) = list(&fx, "bkt");
    assert_eq!(items.get(&x), Some(&1));

    edit_password(&fx.app, &x, "pw2");
    fx.run();
    let (second, items) = list(&fx, "bkt");
    assert!(second > first, "the number only goes up");
    assert_eq!(items.get(&x), Some(&2));
    assert_eq!(old(&fx), None);

    fx.app.item_trash(&x).unwrap();
    fx.app.item_purge(&x, PW.into(), "CONFIRM").unwrap();
    fx.run();
    assert!(
        list(&fx, "bkt").1.is_empty(),
        "a permanent delete takes the entry off"
    );
    fx.run();
    assert_eq!(old(&fx), None);
}

#[test]
fn a_backup_put_back_as_a_whole_is_noticed_and_uploaded_again() {
    let fx = Fx::with_target(manual());
    let x = add(&fx, "Bank");
    fx.run();
    let then = picture(&fx);
    edit_password(&fx.app, &x, "pw2");
    let y = add(&fx, "Mail");
    fx.run();

    put_back(&fx, &then);
    let views = fx.run();
    assert_eq!(old(&fx), Some(2), "X is older, Y is gone");
    assert_eq!(views[0].health.queued, 0, "{views:?}");
    assert_eq!(
        fx.bucket("bkt").raw(&keys::item(&x)).unwrap(),
        item_blob(&fx, &x),
        "uploaded again"
    );
    assert!(bucket_has(&fx.bucket("bkt"), &keys::item(&y)));
    assert_eq!(
        fx.app.item_get(&x).unwrap().version,
        2,
        "nothing local changed"
    );
    assert_eq!(list(&fx, "bkt").1.get(&x), Some(&2));

    fx.run();
    assert_eq!(old(&fx), None, "the backup is whole again");
}

#[test]
fn an_emptied_backup_gets_everything_needed_to_restore_it_again() {
    let fx = Fx::with_target(manual());
    let x = add(&fx, "Bank");
    fx.run();
    put_back(&fx, &[]);

    fx.run();
    assert_eq!(old(&fx), Some(1));
    for key in [keys::BUNDLE, &keys::item(&x), keys::INDEX] {
        assert!(bucket_has(&fx.bucket("bkt"), key), "{key} is back");
    }
    fx.app
        .profile_restore_from_backup("Again", inp("Restore source", "bkt"))
        .unwrap();
    fx.app.unlock(PW.into()).unwrap();
    assert!(fx.app.item_get(&x).is_ok());
}

#[test]
fn an_item_hidden_from_a_device_that_never_had_it_is_noticed_until_its_owner_sends_it_again() {
    let fx = Fx::new(manual());
    two_devices(&fx); // B is open
    fx.switch_to("A");
    fx.run();
    let z = add(&fx, "Only on A");
    fx.run();
    fx.bucket("bkt").remove(&keys::item(&z));

    fx.switch_to("B");
    fx.run();
    assert_eq!(old(&fx), Some(1));
    assert_eq!(code(fx.app.item_get(&z)), "not_found");
    fx.run();
    assert_eq!(old(&fx), Some(1), "still missing, still said");
    assert_eq!(
        list(&fx, "bkt").1.get(&z),
        Some(&1),
        "B keeps the entry it cannot serve"
    );

    fx.switch_to("A");
    fx.run();
    assert_eq!(old(&fx), Some(1), "A notices too");
    assert!(
        bucket_has(&fx.bucket("bkt"), &keys::item(&z)),
        "and sends it"
    );

    fx.switch_to("B");
    fx.run();
    assert_eq!(old(&fx), None);
    assert!(fx.app.item_get(&z).is_ok());
}

#[test]
fn an_old_copy_of_an_item_behind_a_newer_list_is_noticed() {
    let fx = Fx::new(manual());
    let x = two_devices(&fx); // the bucket holds v2
    let v2 = fx.bucket("bkt").raw(&keys::item(&x)).unwrap();
    edit_password(&fx.app, &x, "b3");
    fx.run();
    // A gets the new list but the old item
    fx.bucket("bkt").plant(&keys::item(&x), &v2);

    fx.switch_to("A");
    fx.run();
    assert_eq!(old(&fx), Some(1));
}

#[test]
fn another_devices_work_is_not_mistaken_for_old_data() {
    let fx = Fx::new(manual());
    let x = two_devices(&fx);
    let y = add(&fx, "From B");
    fx.run();

    fx.switch_to("A");
    let z = add(&fx, "From A, before it heard from B");
    edit_password(&fx.app, &x, "a2");
    fx.run();
    assert_eq!(old(&fx), None);

    fx.switch_to("B");
    fx.run();
    assert_eq!(old(&fx), None);
    fx.app.item_trash(&y).unwrap();
    fx.app.item_purge(&y, PW.into(), "CONFIRM").unwrap();
    edit_password(&fx.app, &z, "b-edits-z");
    fx.run();
    assert_eq!(old(&fx), None);

    fx.switch_to("A"); // still holds Y
    edit_password(&fx.app, &x, "a3");
    fx.run();
    assert_eq!(old(&fx), None);
    fx.run();
    assert_eq!(old(&fx), None);
    let (_, items) = list(&fx, "bkt");
    assert!(!items.contains_key(&y), "the delete holds");
    assert!(items.contains_key(&x) && items.contains_key(&z));
}

#[test]
fn a_backup_from_before_lists_gets_one_without_a_warning() {
    let fx = Fx::new(manual());
    fx.app.profile_create("A", PW.into()).unwrap();
    let mut t = inp("Primary", "bkt");
    t.master = true;
    fx.app.backup_add(t).unwrap();
    add(&fx, "Bank");
    fx.run();
    fx.bucket("bkt").remove(keys::INDEX);

    fx.app
        .profile_restore_from_backup("B", inp("Restore source", "bkt"))
        .unwrap();
    fx.app.unlock(PW.into()).unwrap();
    fx.run();
    assert_eq!(old(&fx), None);
    assert_eq!(list(&fx, "bkt").1.len(), 1, "made at the first sync");
}

#[test]
fn a_new_device_cannot_tell_that_a_whole_backup_was_put_back() {
    let fx = Fx::new(manual());
    fx.app.profile_create("A", PW.into()).unwrap();
    let mut t = inp("Primary", "bkt");
    t.master = true;
    fx.app.backup_add(t).unwrap();
    let x = add(&fx, "Bank");
    fx.run();
    let then = picture(&fx);
    edit_password(&fx.app, &x, "pw2");
    fx.run();
    put_back(&fx, &then);

    fx.app
        .profile_restore_from_backup("B", inp("Restore source", "bkt"))
        .unwrap();
    fx.app.unlock(PW.into()).unwrap();
    fx.run();
    assert_eq!(old(&fx), None, "the documented limit");
}

#[test]
fn that_is_expected_takes_the_backup_as_it_is() {
    let fx = Fx::new(manual());
    two_devices(&fx);
    fx.switch_to("A");
    fx.run();
    let z = add(&fx, "Only on A");
    fx.run();
    fx.bucket("bkt").remove(&keys::item(&z));
    fx.switch_to("B");
    fx.run();
    assert_eq!(old(&fx), Some(1));

    let views = fx.app.backup_accept_current().unwrap();
    assert_eq!(views[0].health.queued, 0, "{views:?}");
    assert_eq!(old(&fx), None);
    assert!(!list(&fx, "bkt").1.contains_key(&z));
    fx.run();
    assert_eq!(old(&fx), None);
}

#[test]
fn a_list_that_does_not_authenticate_is_counted_and_replaced() {
    let fx = Fx::with_target(manual());
    let x = add(&fx, "Bank");
    fx.run();
    let mut bytes = fx.bucket("bkt").raw(keys::INDEX).unwrap();
    let last = bytes.len() - 1;
    bytes[last] ^= 1;
    fx.bucket("bkt").plant(keys::INDEX, &bytes);

    fx.run();
    assert_eq!(fx.app.status().unwrap().remote_damaged, 1);
    assert_eq!(old(&fx), None);
    assert_eq!(list(&fx, "bkt").1.get(&x), Some(&1));
    fx.run();
    assert_eq!(fx.app.status().unwrap().remote_damaged, 0);
}

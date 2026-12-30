use super::*;
use std::io::Cursor;
use zip::{write::SimpleFileOptions, ZipWriter};

const SKIN: &str = r#"{"id":"Mini_1-a","name":"麻薯","defaultPose":"idle","poses":{"idle":{"kind":"static","image":"sprites/a.png"}}}"#;

fn zip(prefix: &str, entries: &[(&str, &str)]) -> Cursor<Vec<u8>> {
    let mut w = ZipWriter::new(Cursor::new(Vec::new()));
    let opts = SimpleFileOptions::default();
    if !prefix.is_empty() {
        w.add_directory(prefix, opts).unwrap();
    }
    for &(name, data) in entries {
        let path = format!("{prefix}{name}");
        if data == "link" {
            w.add_symlink(path, "../outside", opts).unwrap();
        } else {
            w.start_file(path, opts).unwrap();
            w.write_all(data.as_bytes()).unwrap();
        }
    }
    w.finish().unwrap()
}

fn sample(prefix: &str, extra: &[(&str, &str)]) -> Result<Package> {
    let mut files = vec![("skin.json", SKIN), ("sprites/a.png", "image")];
    files.extend_from_slice(extra);
    Package::read(zip(prefix, &files), COUNT, TOTAL)
}

#[test]
fn rejects_traversal_absolute_drives_links_and_windows_aliases() {
    for name in [
        "../a.png",
        "x/../a.png",
        "/a.png",
        "C:/a.png",
        "C:a.png",
        r"..\a.png",
        r"\\server\share\a.png",
        "dir//a.png",
        "a.exe:b.png",
        "nul.png",
        "a./a.png",
        "SPRITES/A.PNG",
        "Life.json",
    ] {
        assert!(sample("", &[(name, "{}")]).is_err(), "{name}");
    }
    assert!(sample("", &[("alias.png", "link")]).is_err());
}

#[test]
fn extension_allowlist() {
    for ext in [
        "exe", "DLL", "bat", "Ps1", "js", "html", "svg", "cmd", "lnk", "vbs", "zip", "msi",
    ] {
        assert!(
            sample("", &[(&format!("image.png.{ext}"), "x")]).is_err(),
            "{ext}"
        );
    }
    assert!(sample(
        "",
        &[
            ("readme.txt", "hi"),
            ("anims/a.webm", "v"),
            ("sheet.webp", "s")
        ]
    )
    .is_ok());
}

#[test]
fn enforces_entry_and_stream_limits() {
    let files = [("skin.json", SKIN), ("sprites/a.png", "image")];
    let n = SKIN.len() as u64 + 5;
    assert!(Package::read(zip("", &files), 2, n).is_ok());
    assert!(Package::read(zip("", &files), 1, n).is_err());
    assert!(Package::read(zip("", &files), 2, n - 1).is_err());
    assert!(bounded(&b"oversize"[..], 2, TOTAL).is_err());
}

#[test]
fn strict_manifests_and_flat_or_single_root() {
    for prefix in ["wrong/", "nested/Mini_1-a/"] {
        assert!(sample(prefix, &[]).is_err());
    }
    for raw in [
        "{}".to_owned(),
        SKIN.replace("Mini_1-a", "../a"),
        SKIN.replace("Mini_1-a", "bad.id"),
        SKIN.replace("Mini_1-a", ""),
        SKIN.replace("Mini_1-a", "CON"),
        SKIN.replace("sprites/a.png", "missing.png"),
        SKIN.replace("\"poses\":{", "\"poses\":{\"broken\":{},"),
    ] {
        assert!(Package::read(
            zip("", &[("skin.json", &raw), ("sprites/a.png", "image")]),
            COUNT,
            TOTAL
        )
        .is_err());
    }
    assert!(sample("", &[("life.json", "{}")]).is_err());
    assert!(sample("", &[("dialogues.json", "[")]).is_err());
    assert!(sample("", &[("other/skin.json", SKIN)]).is_err());
    let skin = parse_manifest(serde_json::from_str(SKIN).unwrap(), true).unwrap();
    let life = serde_json::to_string(&Life::compatible(&skin)).unwrap();
    let p = sample(
        "Mini_1-a/",
        &[("life.json", &life), ("dialogues.json", "{}")],
    )
    .unwrap();
    let message = p.description(true);
    for s in ["麻薯", "Mini_1-a", "动作 1", "灵魂：有", "台词：有", "覆盖"] {
        assert!(message.contains(s));
    }
}

#[test]
fn installs_overwrites_and_rolls_back_without_residue() {
    let base = std::env::temp_dir().join(format!("mochi-import-{}", uuid::Uuid::new_v4()));
    let p = sample("Mini_1-a/", &[]).unwrap();
    let target = base.join(&p.id);
    assert!(!p.exists(&base).unwrap());
    assert!(!base.exists());
    assert!(p.install(&base, false, |_| Err("cancel".into())).is_err());
    assert_eq!(fs::read_dir(&base).unwrap().count(), 0);
    p.install(&base, false, |pack| {
        assert_eq!(pack.root, target.canonicalize().unwrap());
        assert!(pack.root.join("sprites/a.png").is_file());
        Ok(())
    })
    .unwrap();
    assert!(p.exists(&base).unwrap());
    let old = target.join("old.txt");
    fs::write(&old, "keep").unwrap();
    assert!(p.install(&base, false, |_| Ok(())).is_err());
    assert_eq!(
        p.install(&base, true, |_| Err("activation".into()))
            .unwrap_err(),
        "activation"
    );
    assert_eq!(fs::read_to_string(&old).unwrap(), "keep");
    assert_eq!(fs::read_dir(&base).unwrap().count(), 1);
    let flat = sample("", &[("new.txt", "added")]).unwrap();
    flat.install(&base, true, |_| Ok(())).unwrap();
    assert!(!old.exists());
    assert!(target.join("new.txt").is_file());
    assert_eq!(fs::read_dir(&base).unwrap().count(), 1);
    fs::remove_dir_all(base).unwrap();
}

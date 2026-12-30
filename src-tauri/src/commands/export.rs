use std::{
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
};
use tauri::Manager;

fn stem(name: &str) -> Result<&str, String> {
    let name = name.strip_suffix(".json").unwrap_or(name);
    let device = name
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    if name.is_empty()
        || name.len() > 160
        || name.starts_with('.')
        || name.ends_with('.')
        || name.contains("..")
        || !name
            .chars()
            .all(|c| c.is_alphanumeric() || "._-".contains(c))
        || matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (device.starts_with("COM") || device.starts_with("LPT"))
            && device.chars().count() == 4
            && device.ends_with(char::is_numeric)
    {
        return Err("导出文件名无效".into());
    }
    Ok(name)
}

fn save(dir: &Path, name: &str, data: &str) -> Result<PathBuf, String> {
    let name = stem(name)?;
    for n in 0..10000 {
        let file = if n == 0 {
            format!("{name}.json")
        } else {
            format!("{name} ({n}).json")
        };
        let path = dir.join(file);
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(mut out) => {
                if let Err(e) = out.write_all(data.as_bytes()).and_then(|_| out.sync_all()) {
                    drop(out);
                    let _ = fs::remove_file(&path);
                    return Err(format!("写入 {} 失败：{e}", path.display()));
                }
                return Ok(path);
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("创建 {} 失败：{e}", path.display())),
        }
    }
    Err("同名导出文件过多".into())
}

#[tauri::command]
pub async fn export_json_file(
    app: tauri::AppHandle,
    name: String,
    data: String,
) -> Result<String, String> {
    serde_json::from_str::<serde_json::Value>(&data).map_err(|e| format!("JSON 无效：{e}"))?;
    let dir = match app.path().download_dir() {
        Ok(path) if path.is_dir() => path,
        _ => {
            let path = app
                .path()
                .home_dir()
                .map_err(|e| e.to_string())?
                .join(".mochidesk")
                .join("exports");
            fs::create_dir_all(&path).map_err(|e| format!("创建 {} 失败：{e}", path.display()))?;
            path
        }
    };
    Ok(save(&dir, &name, &data)?.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_json_names_and_exclusive_creation() {
        for invalid in [
            "",
            "../a",
            r"..\b",
            "c:file",
            "CON.theme",
            "lpt1",
            "a/b",
            ".json",
        ] {
            assert!(stem(invalid).is_err());
        }
        let dir = std::env::temp_dir().join(format!("mochi-export-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let first = save(&dir, "猫.life", "{}").unwrap();
        let second = save(&dir, "猫.life.json", "[]").unwrap();
        assert_eq!(second, dir.join("猫.life (1).json"));
        assert_eq!(fs::read_to_string(&first).unwrap(), "{}");
        fs::remove_file(first).unwrap();
        fs::remove_file(second).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}

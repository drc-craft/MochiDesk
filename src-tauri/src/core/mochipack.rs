//! Only the validated in-memory snapshot is ever published. Never use ZIP paths
//! directly for extraction or restore archive permissions/links.
use super::{
    life_manifest::Life,
    skin_loader::{parse_manifest, read_pack, Pack},
};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{self, Read, Seek, Write},
    path::Path,
};
use zip::ZipArchive;

const COUNT: usize = 2048;
const TOTAL: u64 = 256 << 20;
const JSON: u64 = 4 << 20;
type Result<T> = std::result::Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn component(s: &str) -> bool {
    let stem = s.split('.').next().unwrap().trim_end().to_ascii_uppercase();
    !s.is_empty()
        && !s.ends_with([' ', '.'])
        && !s.contains(['\\', ':', '?', '*', '"', '<', '>', '|'])
        && !s.chars().any(char::is_control)
        && !matches!(
            stem.as_str(),
            "NUL" | "CON" | "PRN" | "AUX" | "CONIN$" | "CONOUT$"
        )
        && !["LPT", "COM"].iter().any(|p| {
            stem.strip_prefix(p)
                .is_some_and(|n| n.chars().count() == 1 && "0123456789¹²³".contains(n))
        })
}

fn allowed(path: &str) -> bool {
    matches!(
        path.rsplit_once('.')
            .map(|(_, e)| e.to_ascii_lowercase())
            .as_deref(),
        Some(
            "json"
                | "webm"
                | "mp4"
                | "png"
                | "jpg"
                | "jpeg"
                | "webp"
                | "bmp"
                | "gif"
                | "ico"
                | "cur"
                | "txt"
                | "md"
        )
    )
}

fn bounded(input: impl Read, size: u64, left: u64) -> Result<Vec<u8>> {
    if size > left {
        return Err("角色包解压大小超限".into());
    }
    let mut buf = Vec::new();
    input.take(size + 1).read_to_end(&mut buf).map_err(err)?;
    if buf.len() as u64 != size {
        return Err("文件解压大小不符".into());
    }
    Ok(buf)
}

pub struct Package {
    pub id: String,
    pub name: String,
    poses: usize,
    files: HashMap<String, Vec<u8>>,
}

impl Package {
    pub fn open(path: &Path) -> Result<Self> {
        if !path
            .extension()
            .is_some_and(|v| v.eq_ignore_ascii_case("mochipack"))
        {
            return Err("请选择 .mochipack 角色包".into());
        }
        let file = File::open(path).map_err(err)?;
        let meta = file.metadata().map_err(err)?;
        if !meta.is_file() || meta.len() > TOTAL + (8 << 20) {
            return Err("角色包文件无效或过大".into());
        }
        Self::read(file, COUNT, TOTAL)
    }

    fn read(input: impl Read + Seek, count: usize, mut left: u64) -> Result<Self> {
        let mut zip = ZipArchive::new(input).map_err(err)?;
        if zip.len() > count {
            return Err("角色包文件数量超限".into());
        }
        let mut names = HashSet::new();
        let mut files = HashMap::new();
        let mut dirs = Vec::new();
        for i in 0..zip.len() {
            let f = zip.by_index(i).map_err(err)?;
            let name = f.name().strip_suffix('/').unwrap_or(f.name()).to_owned();
            if f.is_symlink()
                || !name.split('/').all(component)
                || !names.insert(name.to_lowercase())
            {
                return Err("角色包含链接、重复或不安全的路径".into());
            }
            if f.is_dir() {
                if f.size() != 0 {
                    return Err("角色包目录异常".into());
                }
                dirs.push(name);
                continue;
            }
            if !allowed(&name) {
                return Err("角色包含不支持的文件类型".into());
            }
            let size = f.size();
            let limit = if name.to_ascii_lowercase().ends_with(".json") {
                left.min(JSON)
            } else {
                left
            };
            let data = bounded(f, size, limit)?;
            left -= size;
            files.insert(name, data);
        }
        let mut roots = files.keys().filter_map(|n| {
            n.strip_suffix("skin.json")
                .filter(|p| p.is_empty() || p.ends_with('/'))
        });
        let prefix = roots.next().ok_or("缺少 skin.json")?.to_owned();
        if roots.next().is_some()
            || prefix.matches('/').count() > 1
            || dirs.iter().any(|d| {
                !prefix.is_empty() && d != prefix.trim_end_matches('/') && !d.starts_with(&prefix)
            })
        {
            return Err("角色包须为单一根目录".into());
        }
        let files = files
            .into_iter()
            .map(|(n, data)| {
                let key = n.strip_prefix(&prefix).ok_or("存在角色目录外的文件")?;
                if ["life.json", "dialogues.json"]
                    .iter()
                    .any(|k| key.eq_ignore_ascii_case(k) && key != *k)
                {
                    return Err("清单文件名须为小写");
                }
                Ok((key.to_owned(), data))
            })
            .collect::<std::result::Result<HashMap<_, _>, &str>>()?;
        let json =
            |key: &str| serde_json::from_slice(&files[key]).map_err(|e| format!("{key}: {e}"));
        let skin = parse_manifest(json("skin.json")?, true).ok_or("skin.json 或默认动作无效")?;
        if !component(&skin.id) || (!prefix.is_empty() && prefix != format!("{}/", skin.id)) {
            return Err("角色 ID 无效或与目录不符".into());
        }
        for pose in skin.poses.values() {
            let (src, ext) = pose.source();
            for (path, ext) in [(src, ext), (pose.mask(), "png")] {
                if !files.contains_key(path) || Path::new(path).extension().is_none_or(|e| e != ext)
                {
                    return Err("动作资源或掩码缺失或格式不符".into());
                }
            }
        }
        if files.contains_key("life.json") {
            Life::parse(json("life.json")?, &skin).map_err(|e| format!("life.json: {e}"))?;
        }
        if files.contains_key("dialogues.json") && !json("dialogues.json")?.is_object() {
            return Err("dialogues.json 应为对象".into());
        }
        if skin.name.chars().count() > 100 || skin.name.chars().any(char::is_control) {
            return Err("角色名过长或含控制字符".into());
        }
        Ok(Self {
            id: skin.id,
            name: skin.name,
            poses: skin.poses.len(),
            files,
        })
    }

    pub fn description(&self, overwrite: bool) -> String {
        let has = |key: &str| {
            if self.files.contains_key(key) {
                "有"
            } else {
                "无"
            }
        };
        let note = if overwrite {
            "将覆盖用户目录中同 ID 的整个角色包，原文件将被替换。"
        } else {
            "将安装到用户角色目录。"
        };
        format!(
            "{}（ID: {}）\n动作 {} 个　灵魂：{}　台词：{}\n\n{}\n确认安装并立即切换角色吗？",
            self.name,
            self.id,
            self.poses,
            has("life.json"),
            has("dialogues.json"),
            note
        )
    }

    pub fn exists(&self, base: &Path) -> Result<bool> {
        if !directory(base.parent().ok_or("用户目录无效")?)? || !directory(base)? {
            return Ok(false);
        }
        directory(&base.join(&self.id))
    }

    pub fn install(
        &self,
        base: &Path,
        overwrite: bool,
        activate: impl FnOnce(Pack) -> Result<()>,
    ) -> Result<()> {
        if self.exists(base)? != overwrite {
            return Err("目标已变化，请重新确认".into());
        }
        fs::create_dir_all(base).map_err(err)?;
        let base = base.canonicalize().map_err(err)?;
        let work = base.join(format!(".install-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&work).map_err(err)?;
        let target = base.join(&self.id);
        let staged = work.join(&self.id);
        let backup = work.join(".previous");
        let result = (|| {
            fs::create_dir(&staged).map_err(err)?;
            for (name, data) in &self.files {
                let path = staged.join(name);
                fs::create_dir_all(path.parent().unwrap()).map_err(err)?;
                File::create_new(path)
                    .and_then(|mut f| f.write_all(data))
                    .map_err(err)?;
            }
            let mut pack = read_pack(&work, &self.id)
                .filter(|p| p.manifest.poses.len() == self.poses)
                .ok_or("安装前资源校验失败")?;
            if self.exists(&base)? != overwrite {
                return Err("目标已变化，请重新确认".into());
            }
            if overwrite {
                fs::rename(&target, &backup).map_err(err)?;
            }
            fs::rename(&staged, &target).map_err(err)?;
            pack.root = target.clone();
            if let Err(e) = activate(pack) {
                fs::rename(&target, &staged).map_err(err)?;
                return Err(e);
            }
            Ok(())
        })();
        // Never clean up the only copy of the original if Windows blocks recovery.
        if result.is_err() && backup.try_exists().map_err(err)? {
            fs::rename(&backup, &target)
                .map_err(|e| format!("恢复失败，原文件保存在 {}：{e}", backup.display()))?;
        }
        if let Err(e) = fs::remove_dir_all(&work) {
            // Activation is already committed. A locked backup must not turn
            // a successful switch into a failed install or skip persistence.
            let warning = format!("无法清理 {}：{e}", work.display());
            if let Err(reason) = result {
                return Err(format!("{reason}，{warning}"));
            }
            eprintln!("{warning}");
        }
        result
    }
}

fn directory(path: &Path) -> Result<bool> {
    let meta = match fs::symlink_metadata(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        other => other.map_err(err)?,
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err("禁止安装到重解析点".into());
        }
    }
    if !meta.is_dir() || meta.is_symlink() {
        return Err("目标不是普通目录".into());
    }
    Ok(true)
}

#[cfg(test)]
mod tests;

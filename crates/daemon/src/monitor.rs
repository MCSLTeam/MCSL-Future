//! Real host system monitoring powered by `sysinfo` with bounded ring-buffer history.

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use sysinfo::{Disks, System};

#[derive(Debug, Clone)]
struct DiskSample {
    device: String,
    mount_point: String,
    fs_type: String,
    total_bytes: u64,
    available_bytes: u64,
}

fn is_pseudo_fs(fs_type: &str) -> bool {
    matches!(
        fs_type.to_ascii_lowercase().as_str(),
        "tmpfs"
            | "devtmpfs"
            | "overlay"
            | "squashfs"
            | "proc"
            | "sysfs"
            | "cgroup"
            | "cgroup2"
            | "fusectl"
            | "debugfs"
            | "securityfs"
            | "pstore"
            | "ramfs"
            | "autofs"
            | "devpts"
    )
}

fn is_boot_mount(mount_point: &str) -> bool {
    mount_point == "/boot" || mount_point == "/boot/efi" || mount_point.starts_with("/boot/")
}

/// Aggregate real physical disk capacity while deduplicating bind-mounted block devices
/// (e.g. `/dev/sda1` mounted at both `/` and `/var/tmp`) and ignoring pseudo/boot mounts.
fn aggregate_disk_space(disks: &[DiskSample]) -> (u64, u64) {
    let mut unique: HashMap<&str, &DiskSample> = HashMap::new();
    for d in disks {
        if d.total_bytes == 0 || is_pseudo_fs(&d.fs_type) || is_boot_mount(&d.mount_point) {
            continue;
        }
        let key = if d.device.is_empty() {
            d.mount_point.as_str()
        } else {
            d.device.as_str()
        };
        match unique.get(key) {
            None => {
                unique.insert(key, d);
            }
            Some(existing) if d.mount_point == "/" && existing.mount_point != "/" => {
                unique.insert(key, d);
            }
            Some(_) => {}
        }
    }

    if !unique.is_empty() {
        return unique.values().fold((0u64, 0u64), |acc, d| {
            (
                acc.0.saturating_add(d.total_bytes),
                acc.1.saturating_add(d.available_bytes),
            )
        });
    }

    // Container fallback: if every mount was filtered out (e.g. root is overlayfs),
    // report the root filesystem so the UI never displays 0 / 0.
    if let Some(root) = disks.iter().find(|d| d.mount_point == "/") {
        return (root.total_bytes, root.available_bytes);
    }
    (0, 0)
}

pub const DEFAULT_MONITOR_HISTORY_CAPACITY: usize = 120;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemSnapshot {
    pub timestamp: i64,
    pub uptime_ms: i64,
    pub os: String,
    pub arch: String,
    pub cpu_usage_pct: f32,
    pub memory_used_bytes: u64,
    pub memory_total_bytes: u64,
    pub disk_used_bytes: u64,
    pub disk_total_bytes: u64,
    pub process_count: usize,
    pub instance_count: usize,
}

struct MonitorInner {
    system: System,
    disks: Disks,
    history: VecDeque<SystemSnapshot>,
    capacity: usize,
}

/// Thread-safe system telemetry collector retaining recent historical samples.
pub struct SystemMonitor {
    inner: Mutex<MonitorInner>,
}

impl Default for SystemMonitor {
    fn default() -> Self {
        Self::new(DEFAULT_MONITOR_HISTORY_CAPACITY)
    }
}

impl SystemMonitor {
    pub fn new(capacity: usize) -> Self {
        let mut system = System::new_all();
        system.refresh_all();
        let disks = Disks::new_with_refreshed_list();
        Self {
            inner: Mutex::new(MonitorInner {
                system,
                disks,
                history: VecDeque::new(),
                capacity: capacity.max(1),
            }),
        }
    }

    /// Collect a fresh real host snapshot and append it to the bounded history buffer.
    pub fn sample(&self, timestamp: i64, uptime_ms: i64, instance_count: usize) -> SystemSnapshot {
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.system.refresh_cpu_usage();
        guard.system.refresh_memory();
        guard.disks.refresh(true);

        let cpu_usage_pct = guard.system.global_cpu_usage();
        let memory_used_bytes = guard.system.used_memory();
        let memory_total_bytes = guard.system.total_memory();
        let disk_samples: Vec<DiskSample> = guard
            .disks
            .list()
            .iter()
            .map(|d| DiskSample {
                device: d.name().to_string_lossy().into_owned(),
                mount_point: d.mount_point().to_string_lossy().into_owned(),
                fs_type: d.file_system().to_string_lossy().into_owned(),
                total_bytes: d.total_space(),
                available_bytes: d.available_space(),
            })
            .collect();
        let (disk_total_bytes, disk_available_bytes) = aggregate_disk_space(&disk_samples);
        let disk_used_bytes = disk_total_bytes.saturating_sub(disk_available_bytes);
        let process_count = guard.system.processes().len();

        let snap = SystemSnapshot {
            timestamp,
            uptime_ms,
            os: std::env::consts::OS.to_owned(),
            arch: std::env::consts::ARCH.to_owned(),
            cpu_usage_pct,
            memory_used_bytes,
            memory_total_bytes,
            disk_used_bytes,
            disk_total_bytes,
            process_count,
            instance_count,
        };

        if guard.history.len() == guard.capacity {
            guard.history.pop_front();
        }
        guard.history.push_back(snap.clone());
        snap
    }

    /// Query up to `limit` most recent historical samples (optionally since `since_ms`).
    pub fn query(&self, since_ms: Option<i64>, limit: usize) -> Vec<SystemSnapshot> {
        let guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let cap = limit.max(1);
        let mut out: Vec<_> = guard
            .history
            .iter()
            .filter(|s| since_ms.is_none_or(|t| s.timestamp >= t))
            .cloned()
            .collect();
        if out.len() > cap {
            out = out.split_off(out.len() - cap);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collects_real_memory_and_bounded_history() {
        let monitor = SystemMonitor::new(2);
        let s1 = monitor.sample(1_000, 100, 1);
        assert!(s1.memory_total_bytes > 0);
        let _s2 = monitor.sample(2_000, 1_100, 2);
        let _s3 = monitor.sample(3_000, 2_100, 3);
        let hist = monitor.query(None, 10);
        assert_eq!(hist.len(), 2);
        assert_eq!(hist[0].timestamp, 2_000);
        assert_eq!(hist[1].timestamp, 3_000);
    }

    #[test]
    fn deduplicates_bind_mounted_devices_and_excludes_virtual_fs() {
        let samples = vec![
            DiskSample {
                device: "/dev/sda1".into(),
                mount_point: "/var/tmp".into(),
                fs_type: "ext4".into(),
                total_bytes: 100,
                available_bytes: 20,
            },
            DiskSample {
                device: "/dev/sda1".into(),
                mount_point: "/".into(),
                fs_type: "ext4".into(),
                total_bytes: 100,
                available_bytes: 20,
            },
            DiskSample {
                device: "/dev/sda15".into(),
                mount_point: "/boot/efi".into(),
                fs_type: "vfat".into(),
                total_bytes: 10,
                available_bytes: 9,
            },
            DiskSample {
                device: "tmpfs".into(),
                mount_point: "/dev/shm".into(),
                fs_type: "tmpfs".into(),
                total_bytes: 50,
                available_bytes: 50,
            },
        ];
        assert_eq!(aggregate_disk_space(&samples), (100, 20));

        // Container overlay fallback
        let overlay_only = vec![DiskSample {
            device: "overlay".into(),
            mount_point: "/".into(),
            fs_type: "overlay".into(),
            total_bytes: 80,
            available_bytes: 30,
        }];
        assert_eq!(aggregate_disk_space(&overlay_only), (80, 30));
    }
}
